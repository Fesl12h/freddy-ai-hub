import { Hono } from 'hono';
import { hasKey, type Env } from './env';
import type { AgentId, AgentStatus, Approval, FileRow, ProviderId, Quota, RouteId, Settings, Task, TestResult } from '../shared/types';
import { AGENTS } from './agents/definitions';
import { addTasks, ensureSchema, getMemory, getProject, getTasks, logEvent, newId, newToken, now, parseJson, slugify, updateProject } from './db';
import { checkPassword, endSession, hasSession, ipKey, limited, passwordReady, requireSession, sameOrigin, startSession } from './auth';
import { kick } from './engine/conductor';
import { requestPublish, saveTests, sendBack } from './engine/steps';
import { checkRepo, REPO_RE } from './github';
import { getProvider, PROVIDER_IDS } from './providers';
import type { ModelQuota } from './providers/types';
import { isReport, reportToTests } from './qa/browser';
import { listModels, refreshModels } from './router/catalog';
import { modelKey } from './router/select';
import { today } from './router/run';
import { DEFAULT_RULES, getSettings, saveSettings } from './settings';

class Bad extends Error { constructor(msg: string, public status: 400 | 404 | 409 | 413 | 429 = 400) { super(msg); } }
const text = (v: unknown, max: number, label: string, min = 1) => {
  if (typeof v !== 'string' || v.trim().length < min) throw new Bad(`${label} fehlt oder ist zu kurz.`);
  if (v.length > max) throw new Bad(`${label} ist zu lang (höchstens ${max} Zeichen).`);
  return v.trim();
};
const body = async (c: { req: { json(): Promise<unknown> } }): Promise<any> => { const b = await c.req.json(); if (!b || typeof b !== 'object') throw new Bad('Ungültige Anfrage.'); return b; };

type C = { Bindings: Env };
export const api = new Hono<C>();

api.onError((e, c) => {
  if (e instanceof Bad) return c.json({ error: e.message }, e.status);
  if (e instanceof SyntaxError) return c.json({ error: 'Ungültige Anfrage.' }, 400);
  console.error(e);
  return c.json({ error: 'Interner Fehler. Einzelheiten stehen in den Cloudflare-Logs.' }, 500);
});
api.use('*', async (c, next) => { await ensureSchema(c.env); await next(); c.header('cache-control', 'no-store'); });
api.use('*', sameOrigin);

api.get('/session', async (c) => c.json({ ready: passwordReady(c.env), authed: await hasSession(c) }));
api.post('/login', async (c) => {
  if (!passwordReady(c.env)) throw new Bad('APP_PASSWORD fehlt in Cloudflare oder hat weniger als 12 Zeichen.', 409);
  const ip = await ipKey(c);
  if ((await limited(c.env, `login:${ip}`, 6, 15 * 60_000)) || (await limited(c.env, 'login:alle', 60, 3600_000))) throw new Bad('Zu viele Versuche. Bitte 15 Minuten warten.', 429);
  const { password } = await body(c);
  if (typeof password !== 'string' || !(await checkPassword(c.env, password))) return c.json({ error: 'Falsches Passwort.' }, 401);
  await c.env.DB.prepare('DELETE FROM rate_events WHERE key = ?').bind(`login:${ip}`).run();
  await startSession(c);
  return c.json({ ok: true });
});
api.post('/logout', (c) => { endSession(c); return c.json({ ok: true }); });

api.use('*', requireSession);
api.use('*', async (c, next) => {
  // Die öffentliche Adresse wird für den Browser-Test gebraucht und einmal gemerkt.
  const origin = new URL(c.req.url).origin;
  if (c.req.path.endsWith('/overview') && (await getSettings(c.env)).origin !== origin) await saveSettings(c.env, { origin });
  await next();
});

const project = async (c: { env: Env; req: { param(k: string): string | undefined } }) => { const p = await getProject(c.env, c.req.param('id') ?? ''); if (!p) throw new Bad('Projekt nicht gefunden.', 404); return p; };
const LIST = `SELECT p.id, p.name, p.slug, p.type, p.status, p.phase, p.round, p.fix_round, p.pause_reason, p.published_url, p.publish_state, p.commit_url, p.created_at, p.updated_at,
  (SELECT COUNT(*) FROM tasks t WHERE t.project_id = p.id AND t.status = 'done') AS tasks_done, (SELECT COUNT(*) FROM tasks t WHERE t.project_id = p.id AND t.status <> 'cancelled') AS tasks_total,
  (SELECT MIN(not_before) FROM tasks t WHERE t.project_id = p.id AND t.status = 'waiting') AS waiting_until,
  (SELECT title FROM tasks t WHERE t.project_id = p.id AND t.status = 'running' LIMIT 1) AS running_title FROM projects p`;

async function agentStates(env: Env) {
  const rows = (await env.DB.prepare(`SELECT t.*, p.name AS project_name, p.status AS project_status FROM tasks t JOIN projects p ON p.id = t.project_id ORDER BY COALESCE(t.finished_at, t.started_at, t.created_at) DESC LIMIT 300`).all<Task & { project_name: string; project_status: string }>()).results;
  const lastRun = new Map((await env.DB.prepare('SELECT agent, provider, model FROM runs WHERE id IN (SELECT MAX(id) FROM runs GROUP BY agent)').all<{ agent: string; provider: string; model: string }>()).results.map((r) => [r.agent, r]));
  return (Object.keys(AGENTS) as AgentId[]).map((id) => {
    const mine = rows.filter((r) => r.agent === id), run = mine.find((r) => r.status === 'running');
    const open = mine.filter((r) => ['queued', 'waiting'].includes(r.status)), live = open.filter((r) => r.project_status === 'active');
    let status: AgentStatus = 'Wartend';
    if (run) status = ['analyze', 'plan'].includes(run.kind) ? 'Analysiert' : ['test', 'audit', 'verify_publish'].includes(run.kind) ? 'Prüfung' : 'In Bearbeitung';
    else if (live.some((r) => r.status === 'waiting') || (open.length && !live.length)) status = 'Pausiert';
    else if (!live.length && mine[0]?.status === 'failed') status = 'Fehler';
    else if (!live.length && mine[0]?.status === 'done') status = 'Abgeschlossen';
    const last = mine.find((r) => r.status === 'done');
    return { ...AGENTS[id], status, current: run ? { title: run.title, project: run.project_name, project_id: run.project_id, since: run.started_at } : null, open: open.length,
      done: mine.filter((r) => r.status === 'done').length, failed: mine.filter((r) => r.status === 'failed').length, model: lastRun.get(id)?.model ?? null, provider: lastRun.get(id)?.provider ?? null,
      last: last ? { title: last.title, project: last.project_name, at: last.finished_at } : null };
  });
}

async function providerStates(env: Env, s: Settings) {
  const [states, usage, models] = [(await env.DB.prepare('SELECT * FROM provider_state').all<any>()).results,
    (await env.DB.prepare('SELECT provider, SUM(requests) AS requests, SUM(errors) AS errors, SUM(in_measured) AS in_measured, SUM(out_measured) AS out_measured, SUM(in_estimated) AS in_estimated, SUM(out_estimated) AS out_estimated, SUM(neurons_estimated) AS neurons FROM usage_daily WHERE day = ? GROUP BY provider').bind(today()).all<any>()).results,
    (await env.DB.prepare('SELECT provider, SUM(free) AS free, COUNT(*) AS total, SUM(free = 1 AND enabled = 1 AND quality > 3 AND cooldown_until < ?) AS ready FROM models GROUP BY provider').bind(now()).all<any>()).results];
  return PROVIDER_IDS.map((id) => {
    const st = states.find((x) => x.provider === id), u = usage.find((x) => x.provider === id) ?? { requests: 0, errors: 0, in_measured: 0, out_measured: 0, in_estimated: 0, out_estimated: 0, neurons: 0 }, m = models.find((x) => x.provider === id);
    const configured = getProvider(env, id).configured(), cfg = s.providers[id], stored = parseJson<{ models?: Record<string, ModelQuota & { at: number }>; account?: Quota & { at: number } }>(st?.quota, {});
    const quotas: Quota[] = [];
    if (id === 'workersai') quotas.push({ label: 'Neuronen heute', used: Math.round(u.neurons), limit: 10_000, remaining: Math.max(0, Math.round(10_000 - u.neurons)), source: 'geschätzt' });
    else if (stored.account) quotas.push(stored.account);
    for (const [mid, q] of Object.entries(stored.models ?? {})) if (now() - q.at < 86_400_000 && q.requestsLimit) quotas.push({ label: `${mid}, Anfragen am Tag`, used: q.requestsLimit - (q.requestsRemaining ?? 0), limit: q.requestsLimit, remaining: q.requestsRemaining ?? null, source: 'gemessen' });
    if (!quotas.length) quotas.push({ label: id === 'gemini' ? 'Gemini meldet kein Restkontingent' : 'Noch kein Wert', used: u.requests, limit: null, remaining: null, source: 'unbekannt' });
    const cooldown = st?.cooldown_until ?? 0;
    const status = !configured ? 'missing' : !cfg.enabled ? 'off' : !cfg.freeConfirmed ? 'confirm' : cooldown > now() ? 'cooldown' : st?.status === 'auth' || st?.status === 'error' ? 'error' : m?.ready ? 'ready' : 'empty';
    return { id, configured, ...cfg, status, message: st?.message ?? null, cooldown_until: cooldown, checked_at: st?.checked_at ?? 0, models_free: m?.free ?? 0, models_ready: m?.ready ?? 0, usage: u, quotas };
  });
}

api.get('/overview', async (c) => {
  const s = await getSettings(c.env);
  const [projects, counts, approvals, agents, providers, errors] = await Promise.all([
    c.env.DB.prepare(`${LIST} ORDER BY p.updated_at DESC LIMIT 6`).all(),
    c.env.DB.prepare(`SELECT (SELECT COUNT(*) FROM projects WHERE status = 'active') AS active, (SELECT COUNT(*) FROM projects WHERE status = 'blocked') AS blocked,
      (SELECT COUNT(*) FROM tasks WHERE status IN ('queued','waiting')) AS waiting, (SELECT COUNT(*) FROM tasks WHERE status = 'running') AS running,
      (SELECT COUNT(*) FROM tasks WHERE status = 'done') AS done, (SELECT COUNT(*) FROM tasks WHERE status = 'failed') AS failed`).first(),
    c.env.DB.prepare("SELECT * FROM approvals WHERE status = 'pending' ORDER BY created_at DESC").all<Approval>(), agentStates(c.env), providerStates(c.env, s),
    c.env.DB.prepare("SELECT * FROM events WHERE level = 'error' AND created_at > ? ORDER BY id DESC LIMIT 5").bind(now() - 86_400_000).all(),
  ]);
  return c.json({ projects: projects.results, counts, approvals: approvals.results, agents, providers, errors: errors.results, github: !!s.github.repo && hasKey(c.env.GITHUB_TOKEN) });
});

// ---------- Projekte ----------
api.get('/projects', async (c) => c.json((await c.env.DB.prepare(`${LIST} ORDER BY p.updated_at DESC LIMIT 200`).all()).results));

interface Upload { path: string; content: string; encoding: 'utf8' | 'base64' }
function checkUploads(v: unknown): Upload[] {
  if (v === undefined) return [];
  if (!Array.isArray(v) || v.length > 12) throw new Bad('Höchstens 12 Dateien auf einmal.');
  return v.map((u) => {
    const name = text(u?.name, 100, 'Dateiname').replace(/[^A-Za-z0-9._-]+/g, '-').replace(/^[-.]+/, '');
    const ext = name.split('.').pop()?.toLowerCase() ?? '';
    const isText = /^(txt|md|json|csv|html|css|js|svg)$/.test(ext);
    if (!isText && !/^(png|jpe?g|webp|gif|mp3|wav|m4a|ogg|glb)$/.test(ext)) throw new Bad(`Dateityp .${ext} wird nicht unterstützt.`);
    if (typeof u.content !== 'string' || u.content.length > 1_800_000) throw new Bad(`${name} ist zu groß (höchstens etwa 1,3 MB).`, 413);
    if (!isText && !/^[A-Za-z0-9+/]+=*$/.test(u.content)) throw new Bad(`${name} ist beschädigt.`);
    return { path: `${isText ? 'vorlagen' : 'assets'}/${name}`, content: u.content, encoding: isText ? 'utf8' : 'base64' };
  });
}
const uploadStmts = (env: Env, id: string, ups: Upload[]) => ups.map((u) => env.DB.prepare("INSERT OR REPLACE INTO files VALUES (?,?,?,?,?,'upload','user',?)")
  .bind(id, u.path, u.content, u.encoding, u.encoding === 'base64' ? Math.floor(u.content.length * 0.75) : new TextEncoder().encode(u.content).length, now()));

api.post('/projects', async (c) => {
  if (await limited(c.env, 'projekt', 20, 3600_000)) throw new Bad('Höchstens 20 neue Projekte pro Stunde.', 429);
  const b = await body(c);
  const description = text(b.description, 20_000, 'Beschreibung', 10);
  const name = b.name ? text(b.name, 60, 'Name') : 'Neues Projekt', uploads = checkUploads(b.files), id = newId();
  await c.env.DB.batch([c.env.DB.prepare('INSERT INTO projects (id,name,slug,description,type,preview_token,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?)')
    .bind(id, name, `${slugify(b.name || description.slice(0, 30))}-${id.slice(0, 4)}`, description, /^(app|game2d|game3d|audio|tool|dashboard|simulation)$/.test(b.type) ? b.type : 'app', newToken(), now(), now()), ...uploadStmts(c.env, id, uploads)]);
  await addTasks(c.env, id, [{ kind: 'analyze', agent: 'manager', title: 'Auftrag analysieren' }]);
  await kick(c.env);
  return c.json({ id }, 201);
});

api.get('/projects/:id', async (c) => {
  const p = await project(c);
  const [row, tasks, tests, events, files, memory, approvals] = await Promise.all([
    c.env.DB.prepare(`${LIST} WHERE p.id = ?`).bind(p.id).first(), getTasks(c.env, p.id),
    c.env.DB.prepare('SELECT * FROM test_runs WHERE project_id = ? ORDER BY run_no DESC, id LIMIT 200').bind(p.id).all(),
    c.env.DB.prepare('SELECT * FROM events WHERE project_id = ? ORDER BY id DESC LIMIT 80').bind(p.id).all(),
    c.env.DB.prepare('SELECT path, encoding, size, origin, updated_by, updated_at FROM files WHERE project_id = ? ORDER BY path').bind(p.id).all(), getMemory(c.env, p.id),
    c.env.DB.prepare("SELECT * FROM approvals WHERE project_id = ? AND status = 'pending'").bind(p.id).all(),
  ]);
  return c.json({ project: { ...p, ...row }, tasks, tests: tests.results, events: events.results, files: files.results, memory, approvals: approvals.results });
});
api.get('/projects/:id/file', async (c) => {
  const f = await c.env.DB.prepare('SELECT * FROM files WHERE project_id = ? AND path = ?').bind(c.req.param('id'), c.req.query('path') ?? '').first<FileRow>();
  if (!f) throw new Bad('Datei nicht gefunden.', 404);
  return c.json(f);
});
api.get('/projects/:id/export', async (c) => { const p = await project(c); return c.json({ slug: p.slug, files: (await c.env.DB.prepare('SELECT path, content, encoding FROM files WHERE project_id = ?').bind(p.id).all()).results }); });
api.get('/projects/:id/history', async (c) => c.json((await c.env.DB.prepare('SELECT id, path, action, agent, size, created_at FROM file_history WHERE project_id = ? ORDER BY id DESC LIMIT 150').bind(c.req.param('id')).all()).results));
api.post('/projects/:id/files', async (c) => {
  const p = await project(c), ups = checkUploads((await body(c)).files);
  if (!ups.length) throw new Bad('Keine Datei gewählt.');
  const n = await c.env.DB.prepare("SELECT COUNT(*) AS n FROM files WHERE project_id = ? AND origin = 'upload'").bind(p.id).first<{ n: number }>();
  if ((n?.n ?? 0) + ups.length > 25) throw new Bad('Höchstens 25 eigene Dateien je Projekt.');
  await c.env.DB.batch(uploadStmts(c.env, p.id, ups));
  return c.json({ ok: true });
});

const lastBlockers = async (env: Env, id: string) => (await env.DB.prepare("SELECT * FROM test_runs WHERE project_id = ?1 AND status = 'failed' AND severity = 'blocker' AND run_no = (SELECT MAX(run_no) FROM test_runs WHERE project_id = ?1)").bind(id).all<TestResult>()).results;

api.post('/projects/:id/:action', async (c) => {
  const p = await project(c), env = c.env;
  const settings = await getSettings(env);
  switch (c.req.param('action')) {
    case 'pause':
      if (p.status !== 'active') throw new Bad('Das Projekt läuft nicht.', 409);
      await updateProject(env, p.id, { status: 'paused', pause_reason: 'Von dir angehalten' }); break;
    case 'resume': case 'retry': {
      if (p.status === 'done' || p.status === 'active') throw new Bad('Hier gibt es nichts fortzusetzen.', 409);
      await env.DB.prepare("UPDATE tasks SET status = 'queued', attempts = 0, not_before = 0, finished_at = NULL WHERE project_id = ? AND status IN ('failed','waiting')").bind(p.id).run();
      const open = await env.DB.prepare("SELECT 1 AS x FROM tasks WHERE project_id = ? AND status IN ('queued','running')").bind(p.id).first();
      await updateProject(env, p.id, { status: 'active', pause_reason: null });
      if (!open) {
        const bad = await lastBlockers(env, p.id);
        if (bad.length) await sendBack(env, { ...p, fix_round: 0 }, bad, settings.maxFixRounds, []);
        else await addTasks(env, p.id, [{ kind: 'test', agent: 'tester', title: 'App prüfen' }]);
      }
      break;
    }
    case 'accept': {
      if (p.status !== 'blocked' || !(await lastBlockers(env, p.id)).length || await env.DB.prepare("SELECT 1 AS x FROM tasks WHERE project_id = ? AND status IN ('queued','running','waiting')").bind(p.id).first()) throw new Bad('Annehmen ist nur nach erfolglosen Korrekturrunden möglich.', 409);
      await logEvent(env, 'warn', 'Stand trotz offener Fehler von dir angenommen.', { project: p.id });
      await updateProject(env, p.id, { status: 'active', pause_reason: null });
      await addTasks(env, p.id, [{ kind: 'save', agent: 'manager', title: 'In GitHub speichern' }]); break;
    }
    case 'change': {
      const want = text((await body(c)).text, 8000, 'Änderungswunsch', 5);
      if (p.status !== 'done') throw new Bad('Änderungen sind möglich, sobald das Projekt abgeschlossen ist.', 409);
      await updateProject(env, p.id, { status: 'active', phase: 4, round: p.round + 1, fix_round: 0, description: `${p.description}\n\nÄnderung ${p.round}: ${want}`.slice(0, 40_000), pause_reason: null });
      const [id] = await addTasks(env, p.id, [{ kind: 'code', agent: 'developer', title: `Änderung: ${want.slice(0, 80)}`, description: want }]);
      await addTasks(env, p.id, [{ kind: 'test', agent: 'tester', title: 'Änderung prüfen', dependsOn: [id] }]); break;
    }
    case 'device-test': {
      const r = (await body(c)).report;
      if (!isReport(r)) throw new Bad('Kein gültiger Testbericht.');
      const tests = reportToTests('iPhone', r);
      await saveTests(env, p.id, null, tests);
      await logEvent(env, 'info', `Gerätetest: ${tests.filter((t) => t.status === 'passed').length} von ${tests.length} bestanden`, { project: p.id, agent: 'tester' });
      return c.json({ tests });
    }
    case 'fix-device': {
      if (p.status !== 'done') throw new Bad('Das Projekt arbeitet noch.', 409);
      const bad = (await env.DB.prepare("SELECT * FROM test_runs WHERE project_id = ?1 AND suite = 'iPhone' AND status = 'failed' AND run_no = (SELECT MAX(run_no) FROM test_runs WHERE project_id = ?1 AND suite = 'iPhone')").bind(p.id).all<TestResult>()).results;
      if (!bad.length) throw new Bad('Der letzte Gerätetest hat keine Fehler gefunden.', 409);
      await updateProject(env, p.id, { status: 'active', pause_reason: null, round: p.round + 1 });
      await sendBack(env, { ...p, fix_round: 0 }, bad, settings.maxFixRounds, []); break;
    }
    default: throw new Bad('Unbekannte Aktion.', 404);
  }
  await kick(env);
  return c.json({ ok: true });
});

// ---------- Freigaben ----------
api.get('/approvals', async (c) => c.json((await c.env.DB.prepare('SELECT * FROM approvals ORDER BY created_at DESC LIMIT 50').all()).results));
api.post('/approvals', async (c) => {
  const b = await body(c), s = await getSettings(c.env), id = newId();
  const add = (projectId: string | null, kind: string, title: string, detail: string, payload = {}) => c.env.DB.prepare('INSERT INTO approvals (id, project_id, kind, title, detail, payload, created_at) VALUES (?,?,?,?,?,?,?)').bind(id, projectId, kind, title, detail, JSON.stringify(payload), now()).run();
  if (b.kind === 'delete_project') {
    const p = await getProject(c.env, String(b.project_id)); if (!p) throw new Bad('Projekt nicht gefunden.', 404);
    await add(p.id, 'delete_project', `„${p.name}“ löschen?`, 'Aufgaben, Dateien, Verlauf und Gedächtnis werden endgültig aus dem Hub entfernt. Bereits in GitHub gespeicherte Stände bleiben dort.');
  } else if (b.kind === 'publish') {
    const p = await getProject(c.env, String(b.project_id)); if (!p) throw new Bad('Projekt nicht gefunden.', 404);
    if (p.status !== 'done') throw new Bad('Veröffentlichen geht erst nach Abschluss.', 409);
    if (!s.github.pagesRepo || !hasKey(c.env.GITHUB_TOKEN)) throw new Bad('Trage zuerst unter Einstellungen ein Repository für Veröffentlichungen ein.', 409);
    await requestPublish(c.env, p, s.github.pagesRepo);
    return c.json(await c.env.DB.prepare("SELECT * FROM approvals WHERE project_id = ? AND kind = 'publish' AND status = 'pending'").bind(p.id).first(), 201);
  } else if (b.kind === 'change_access') {
    const g = { repo: String(b.repo ?? '').trim(), branch: String(b.branch || 'main').trim(), pagesRepo: String(b.pagesRepo ?? '').trim() };
    for (const r of [g.repo, g.pagesRepo]) if (r && !REPO_RE.test(r)) throw new Bad('Repository bitte als "name/repository" angeben.');
    if (!/^[\w./-]{1,60}$/.test(g.branch)) throw new Bad('Ungültiger Branch-Name.');
    if (g.repo && g.repo === g.pagesRepo) throw new Bad('Speicher und Veröffentlichung brauchen zwei getrennte Repositories, damit nichts versehentlich öffentlich wird.');
    const info = [];
    for (const [l, r] of [['Speicher', g.repo], ['Veröffentlichung', g.pagesRepo]]) if (r) { const k = await checkRepo(c.env, r); if (!k.ok) throw new Bad(`${l}: ${k.message}`); info.push(`${l}: ${r}, ${k.message}`); if (l === 'Veröffentlichung' && k.private) info.push('Achtung: GitHub Pages braucht im Gratis-Tarif ein öffentliches Repository.'); if (l === 'Speicher' && !k.private) info.push('Achtung: Dieses Repository ist öffentlich. Alle gespeicherten Projekte wären sichtbar.'); }
    await add(null, 'change_access', 'GitHub-Zugriff ändern?', info.join('\n') || 'Die Verbindung zu GitHub wird entfernt.', g);
  } else throw new Bad('Unbekannte Freigabe.');
  return c.json(await c.env.DB.prepare('SELECT * FROM approvals WHERE id = ?').bind(id).first(), 201);
});
api.post('/approvals/:id', async (c) => {
  const approve = (await body(c)).approve === true;
  const a = await c.env.DB.prepare("UPDATE approvals SET status = ?, decided_at = ? WHERE id = ? AND status = 'pending' RETURNING *").bind(approve ? 'approved' : 'rejected', now(), c.req.param('id')).first<Approval>();
  if (!a) throw new Bad('Diese Freigabe ist nicht mehr offen.', 409);
  if (!approve) { if (a.kind === 'publish') await updateProject(c.env, a.project_id!, { publish_state: 'none' }); return c.json({ ok: true }); }
  if (a.kind === 'delete_project') await c.env.DB.batch([c.env.DB.prepare('DELETE FROM events WHERE project_id = ?').bind(a.project_id), c.env.DB.prepare('DELETE FROM runs WHERE project_id = ?').bind(a.project_id), c.env.DB.prepare("DELETE FROM approvals WHERE project_id = ? AND kind = 'publish'").bind(a.project_id), c.env.DB.prepare('DELETE FROM projects WHERE id = ?').bind(a.project_id)]);
  if (a.kind === 'change_access') await saveSettings(c.env, { github: parseJson(a.payload, { repo: '', branch: 'main', pagesRepo: '' }) });
  if (a.kind === 'publish') {
    await updateProject(c.env, a.project_id!, { status: 'active', phase: 9, publish_state: 'publishing' });
    await addTasks(c.env, a.project_id!, [{ kind: 'publish', agent: 'manager', title: 'Auf GitHub Pages veröffentlichen', payload: { approval: a.id } }]);
    await kick(c.env);
  }
  return c.json({ ok: true });
});

// ---------- Agenten, Warteschlange ----------
api.get('/agents', async (c) => c.json(await agentStates(c.env)));
api.get('/agents/:id', async (c) => {
  const id = c.req.param('id') as AgentId;
  if (!AGENTS[id]) throw new Bad('Agent nicht gefunden.', 404);
  const [tasks, runs, events] = await Promise.all([
    c.env.DB.prepare('SELECT t.id, t.project_id, t.title, t.status, t.kind, t.model, t.result, t.error, t.finished_at, t.created_at, p.name AS project_name FROM tasks t JOIN projects p ON p.id = t.project_id WHERE t.agent = ? ORDER BY COALESCE(t.finished_at, t.created_at) DESC LIMIT 30').bind(id).all(),
    c.env.DB.prepare('SELECT * FROM runs WHERE agent = ? ORDER BY id DESC LIMIT 20').bind(id).all(), c.env.DB.prepare("SELECT * FROM events WHERE agent = ? AND level <> 'info' ORDER BY id DESC LIMIT 20").bind(id).all()]);
  return c.json({ agent: (await agentStates(c.env)).find((a) => a.id === id), tasks: tasks.results, runs: runs.results, errors: events.results });
});
api.get('/tasks', async (c) => c.json((await c.env.DB.prepare(`SELECT t.id, t.project_id, t.title, t.kind, t.agent, t.status, t.priority, t.attempts, t.max_attempts, t.not_before, t.error, t.model, t.started_at, t.finished_at, t.created_at, p.name AS project_name, p.status AS project_status
  FROM tasks t JOIN projects p ON p.id = t.project_id ORDER BY CASE t.status WHEN 'running' THEN 0 WHEN 'waiting' THEN 1 WHEN 'queued' THEN 2 WHEN 'failed' THEN 3 ELSE 4 END, CASE WHEN t.finished_at IS NULL THEN t.created_at ELSE -t.finished_at END, t.seq LIMIT 150`).all()).results));
api.post('/tasks/:id/priority', async (c) => {
  const p = Number((await body(c)).priority);
  if (![20, 50, 80].includes(p)) throw new Bad('Ungültige Priorität.');
  await c.env.DB.prepare("UPDATE tasks SET priority = ? WHERE id = ? AND status IN ('queued','waiting')").bind(p, c.req.param('id')).run();
  return c.json({ ok: true });
});

// ---------- Modelle, Verbrauch, Einstellungen ----------
api.get('/models', async (c) => { const s = await getSettings(c.env); return c.json({ providers: await providerStates(c.env, s), models: await listModels(c.env), routes: s.routes, neuronBudget: s.neuronBudget }); });
api.post('/models/refresh', async (c) => {
  if (await limited(c.env, 'modelle', 12, 600_000)) throw new Bad('Bitte kurz warten.', 429);
  const s = await getSettings(c.env), report = await refreshModels(c.env, s);
  const q = getProvider(c.env, 'openrouter').configured() ? await getProvider(c.env, 'openrouter').quota!().catch(() => null) : null;
  if (q) await c.env.DB.prepare("UPDATE provider_state SET quota = json_set(COALESCE(quota, '{}'), '$.account', json(?)) WHERE provider = 'openrouter'").bind(JSON.stringify({ ...q, at: now() })).run();
  await c.env.DB.prepare('UPDATE provider_state SET cooldown_until = 0 WHERE status = ?').bind('ok').run();
  await wake(c.env);
  return c.json(report);
});
/** Projekte, die nur wegen fehlender Modelle standen, laufen nach einer Änderung von selbst weiter. */
async function wake(env: Env) {
  await env.DB.prepare(`UPDATE projects SET status = 'active', pause_reason = NULL WHERE status = 'blocked' AND (pause_reason LIKE 'Noch kein KI-Anbieter%' OR pause_reason LIKE 'Bestätige unter%' OR pause_reason LIKE 'Kein freigegebenes%' OR pause_reason LIKE 'Kein kostenloses Modell kann%')`).run();
  await kick(env);
}
api.post('/models/toggle', async (c) => {
  const b = await body(c);
  await c.env.DB.prepare('UPDATE models SET enabled = ? WHERE provider = ? AND id = ?').bind(b.enabled ? 1 : 0, String(b.provider), String(b.id)).run();
  await wake(c.env);
  return c.json({ ok: true });
});
api.post('/providers/:id', async (c) => {
  const id = c.req.param('id') as ProviderId, b = await body(c), s = await getSettings(c.env);
  if (!PROVIDER_IDS.includes(id)) throw new Bad('Anbieter unbekannt.', 404);
  const next = { ...s.providers, [id]: { enabled: typeof b.enabled === 'boolean' ? b.enabled : s.providers[id].enabled, freeConfirmed: id === 'openrouter' ? true : typeof b.freeConfirmed === 'boolean' ? b.freeConfirmed : s.providers[id].freeConfirmed } };
  await saveSettings(c.env, { providers: next }); await wake(c.env);
  return c.json({ ok: true });
});
api.post('/routes/:id', async (c) => {
  const id = c.req.param('id') as RouteId, b = await body(c), s = await getSettings(c.env);
  if (!s.routes[id]) throw new Bad('Aufgabenart unbekannt.', 404);
  const order = Array.isArray(b.order) && b.order.length === PROVIDER_IDS.length && PROVIDER_IDS.every((p) => b.order.includes(p)) ? b.order : s.routes[id].order;
  if (b.pinned && !(await listModels(c.env)).some((m) => m.free && modelKey(m) === b.pinned)) throw new Bad('Nur kostenlose Modelle können bevorzugt werden.');
  await saveSettings(c.env, { routes: { ...s.routes, [id]: { order, pinned: b.pinned === undefined ? s.routes[id].pinned : b.pinned || null } } });
  return c.json({ ok: true });
});
api.get('/usage', async (c) => {
  const s = await getSettings(c.env);
  return c.json({ today: today(), providers: await providerStates(c.env, s), days: (await c.env.DB.prepare('SELECT * FROM usage_daily WHERE day >= ? ORDER BY day DESC, requests DESC').bind(today(now() - 13 * 86_400_000)).all()).results, neuronBudget: s.neuronBudget });
});
api.get('/settings', async (c) => {
  const s = await getSettings(c.env);
  return c.json({ github: s.github, maxFixRounds: s.maxFixRounds, neuronBudget: s.neuronBudget, rules: s.rules, rulesDefault: JSON.stringify(s.rules) === JSON.stringify(DEFAULT_RULES),
    present: { GEMINI_API_KEY: hasKey(c.env.GEMINI_API_KEY), GROQ_API_KEY: hasKey(c.env.GROQ_API_KEY), OPENROUTER_API_KEY: hasKey(c.env.OPENROUTER_API_KEY), GITHUB_TOKEN: hasKey(c.env.GITHUB_TOKEN), 'Workers AI': !!c.env.AI, 'Browser Run': !!c.env.BROWSER } });
});
api.post('/settings', async (c) => {
  const b = await body(c), patch: Partial<Settings> = {};
  if (b.maxFixRounds !== undefined) { const n = Number(b.maxFixRounds); if (!Number.isInteger(n) || n < 1 || n > 6) throw new Bad('Korrekturrunden: 1 bis 6.'); patch.maxFixRounds = n; }
  if (b.neuronBudget !== undefined) { const n = Number(b.neuronBudget); if (!(n >= 0 && n <= 9500)) throw new Bad('Neuronen-Budget: 0 bis 9500, damit das Gratis-Kontingent von 10.000 nie überschritten wird.'); patch.neuronBudget = n; }
  if (b.rules === null) patch.rules = DEFAULT_RULES;
  else if (b.rules !== undefined) {
    if (!Array.isArray(b.rules) || b.rules.length > 60) throw new Bad('Regeln müssen eine Liste sein.');
    for (const r of b.rules) { if (!PROVIDER_IDS.includes(r?.provider) || typeof r.pattern !== 'string' || r.pattern.length > 200 || !(r.quality >= 0 && r.quality <= 10) || !(r.speed >= 0 && r.speed <= 10)) throw new Bad('Jede Regel braucht provider, pattern, quality und speed (0 bis 10).'); try { new RegExp(r.pattern); } catch { throw new Bad(`Ungültiges Muster: ${r.pattern}`); } }
    patch.rules = b.rules;
  }
  const s = await saveSettings(c.env, patch);
  if (patch.rules) await refreshModels(c.env, s);
  return c.json({ ok: true });
});
api.all('*', (c) => c.json({ error: 'Nicht gefunden.' }, 404));
