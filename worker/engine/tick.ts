import type { Env } from '../env';
import type { Task } from '../../shared/types';
import { ensureSchema, getProject, logEvent, now, parseJson, updateProject } from '../db';
import { redact } from '../redact';
import { getSettings } from '../settings';
import { NoFreeModel } from '../router/run';
import { AGENTS } from '../agents/definitions';
import { STEPS, type StepResult } from './steps';

const LEASE = 14 * 60_000;
const READY = `FROM tasks t JOIN projects p ON p.id = t.project_id WHERE p.status = 'active' AND t.status IN ('queued','waiting')
  AND NOT EXISTS (SELECT 1 FROM json_each(t.depends_on) d JOIN tasks x ON x.id = d.value WHERE x.status <> 'done')`;

/** Bearbeitet höchstens eine Aufgabe. Rückgabe: Millisekunden bis zum nächsten Takt, null = nichts zu tun. */
export async function tick(env: Env): Promise<number | null> {
  await ensureSchema(env);
  // Unterbrochene Aufgaben (Neustart, Absturz) wieder aufnehmen.
  const lost = await env.DB.prepare("UPDATE tasks SET status = 'queued', error = 'Unterbrochen, wird fortgesetzt' WHERE status = 'running' AND lease_until < ? RETURNING id, project_id, title").bind(now()).all<Task>();
  for (const t of lost.results) await logEvent(env, 'warn', `Unterbrochene Aufgabe wird fortgesetzt: ${t.title}`, { project: t.project_id, task: t.id });

  const task = await env.DB.prepare(`SELECT t.* ${READY} AND t.not_before <= ? ORDER BY t.priority DESC, t.created_at, t.seq LIMIT 1`).bind(now()).first<Task>();
  if (task) await runTask(env, task);
  const next = await env.DB.prepare(`SELECT MIN(t.not_before) AS at ${READY}`).first<{ at: number | null }>();
  if (next?.at === null || next?.at === undefined) return null;
  return Math.max(0, next.at - now());
}

async function runTask(env: Env, task: Task) {
  const claimed = await env.DB.prepare("UPDATE tasks SET status = 'running', lease_until = ?, started_at = COALESCE(started_at, ?), attempts = attempts + 1, error = NULL WHERE id = ? AND status IN ('queued','waiting')")
    .bind(now() + LEASE, now(), task.id).run();
  if (!claimed.meta.changes) return;
  const ref = { project: task.project_id, task: task.id, agent: task.agent };
  const attempt = task.attempts + 1;
  try {
    const project = await getProject(env, task.project_id);
    if (!project) return;
    await logEvent(env, 'info', `${AGENTS[task.agent].name} beginnt: ${task.title}`, ref);
    const r: StepResult = await STEPS[task.kind]({ env, settings: await getSettings(env), project, task: { ...task, attempts: attempt }, input: parseJson(task.payload, {}) });
    if (r.again) {
      await env.DB.prepare("UPDATE tasks SET status = 'queued', payload = ?, not_before = ?, result = ?, provider = ?, model = ? WHERE id = ? AND status = 'running'")
        .bind(JSON.stringify(r.again.payload), now() + (r.again.delay ?? 0), r.text, r.provider ?? null, r.model ?? null, task.id).run();
      await logEvent(env, 'info', r.text, ref);
      return;
    }
    await env.DB.prepare("UPDATE tasks SET status = 'done', result = ?, provider = ?, model = ?, finished_at = ?, lease_until = 0 WHERE id = ? AND status = 'running'")
      .bind(redact(r.text).slice(0, 20_000), r.provider ?? null, r.model ?? null, now(), task.id).run();
    await logEvent(env, 'info', `Fertig: ${task.title}`, ref);
  } catch (e) {
    if (!(await getProject(env, task.project_id))) return;
    if (e instanceof NoFreeModel) {
      if (e.until === null) {
        await env.DB.prepare("UPDATE tasks SET status = 'queued', attempts = attempts - 1, error = ?, lease_until = 0 WHERE id = ?").bind(e.message, task.id).run();
        await updateProject(env, task.project_id, { status: 'blocked', pause_reason: e.message });
        await logEvent(env, 'error', e.message, ref);
      } else {
        // Warten auf neues Gratis-Kontingent zählt nicht als Fehlversuch.
        await env.DB.prepare("UPDATE tasks SET status = 'waiting', attempts = attempts - 1, not_before = ?, error = ?, lease_until = 0 WHERE id = ?").bind(e.until, e.message, task.id).run();
        await logEvent(env, 'warn', `Pause bis ${new Date(e.until).toLocaleString('de-DE', { timeZone: 'Europe/Berlin' })}: ${e.message}`, ref);
      }
      return;
    }
    const msg = redact(String((e as Error)?.message ?? e)).slice(0, 1200);
    const final = attempt >= task.max_attempts;
    await env.DB.prepare('UPDATE tasks SET status = ?, error = ?, not_before = ?, lease_until = 0, finished_at = ? WHERE id = ?')
      .bind(final ? 'failed' : 'queued', msg, final ? 0 : now() + 15_000 * 2 ** attempt, final ? now() : null, task.id).run();
    await logEvent(env, 'error', `${task.title} (Versuch ${attempt} von ${task.max_attempts}): ${msg}`, ref);
    if (final) await updateProject(env, task.project_id, { status: 'blocked', pause_reason: `„${task.title}“ ist ${attempt}-mal gescheitert: ${msg.slice(0, 300)}` });
  }
}
