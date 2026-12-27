import init from '../migrations/0001_init.sql';
import type { Env } from './env';
import type { AgentId, Project, Task, TaskKind } from '../shared/types';
import { redact } from './redact';

const MIGRATIONS: [string, string][] = [['0001_init', init]];
let ready: Promise<void> | null = null;

/**
 * Wendet offene Migrationen selbst an. So braucht die Einrichtung am iPhone kein Terminal.
 * Jede Migration läuft als eine D1-Transaktion; ein paralleler zweiter Start schadet nicht.
 */
export function ensureSchema(env: Env): Promise<void> {
  ready ??= migrate(env).catch((e) => { ready = null; throw e; });
  return ready;
}
async function migrate(env: Env) {
  await env.DB.prepare('CREATE TABLE IF NOT EXISTS schema_migrations (name TEXT PRIMARY KEY, applied_at INTEGER NOT NULL)').run();
  const done = new Set((await env.DB.prepare('SELECT name FROM schema_migrations').all<{ name: string }>()).results.map((r) => r.name));
  for (const [name, sql] of MIGRATIONS) {
    if (done.has(name)) continue;
    const statements = sql.split(/;\s*(?:\n|$)/).map((s) => s.trim()).filter(Boolean);
    await env.DB.batch([
      ...statements.map((s) => env.DB.prepare(s)),
      env.DB.prepare('INSERT OR IGNORE INTO schema_migrations VALUES (?, ?)').bind(name, Date.now()),
    ]);
  }
}

export const now = () => Date.now();
export const newId = () => crypto.randomUUID().replaceAll('-', '').slice(0, 16);
export const newToken = () => crypto.randomUUID().replaceAll('-', '') + crypto.randomUUID().replaceAll('-', '').slice(0, 8);

export function parseJson<T>(s: string | null | undefined, fallback: T): T {
  if (!s) return fallback;
  try { return JSON.parse(s) as T; } catch { return fallback; }
}

export async function logEvent(env: Env, level: 'info' | 'warn' | 'error', message: string, ref: { project?: string | null; task?: string | null; agent?: AgentId | null } = {}) {
  await env.DB.prepare('INSERT INTO events (project_id, task_id, agent, level, message, created_at) VALUES (?,?,?,?,?,?)')
    .bind(ref.project ?? null, ref.task ?? null, ref.agent ?? null, level, redact(message).slice(0, 1500), now()).run();
}

export const getProject = (env: Env, id: string) => env.DB.prepare('SELECT * FROM projects WHERE id = ?').bind(id).first<Project>();

export async function updateProject(env: Env, id: string, patch: Partial<Project>) {
  const keys = Object.keys(patch) as (keyof Project)[];
  await env.DB.prepare(`UPDATE projects SET ${keys.map((k) => `${k} = ?`).join(', ')}, updated_at = ? WHERE id = ?`)
    .bind(...keys.map((k) => patch[k] ?? null), now(), id).run();
}

export interface NewTask { kind: TaskKind; agent: AgentId; title: string; description?: string; payload?: unknown; dependsOn?: string[]; priority?: number; notBefore?: number; maxAttempts?: number }

/** Hängt Aufgaben an ein Projekt. Rückgabe: IDs in derselben Reihenfolge. */
export async function addTasks(env: Env, projectId: string, tasks: NewTask[]): Promise<string[]> {
  const row = await env.DB.prepare('SELECT COALESCE(MAX(seq), 0) AS m FROM tasks WHERE project_id = ?').bind(projectId).first<{ m: number }>();
  let seq = row?.m ?? 0;
  const ids = tasks.map(() => newId());
  await env.DB.batch(tasks.map((t, i) => env.DB.prepare(
    'INSERT INTO tasks (id, project_id, seq, kind, agent, title, description, priority, depends_on, payload, not_before, max_attempts, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)',
  ).bind(ids[i], projectId, ++seq, t.kind, t.agent, t.title.slice(0, 160), (t.description ?? '').slice(0, 12_000), t.priority ?? 50,
    JSON.stringify(t.dependsOn ?? []), JSON.stringify(t.payload ?? {}), t.notBefore ?? 0, t.maxAttempts ?? 3, now())));
  return ids;
}

export async function setMemory(env: Env, projectId: string, kind: string, content: string, agent: AgentId) {
  await env.DB.prepare('INSERT INTO memory VALUES (?,?,?,?,?) ON CONFLICT(project_id, kind) DO UPDATE SET content = excluded.content, agent = excluded.agent, updated_at = excluded.updated_at')
    .bind(projectId, kind, content.slice(0, 60_000), agent, now()).run();
}
export async function getMemory(env: Env, projectId: string): Promise<Record<string, string>> {
  const { results } = await env.DB.prepare('SELECT kind, content FROM memory WHERE project_id = ?').bind(projectId).all<{ kind: string; content: string }>();
  return Object.fromEntries(results.map((r) => [r.kind, r.content]));
}
export const getTasks = async (env: Env, projectId: string) =>
  (await env.DB.prepare('SELECT * FROM tasks WHERE project_id = ? ORDER BY seq').bind(projectId).all<Task>()).results;
export const slugify = (s: string) => s.toLowerCase().replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/ß/g, 'ss').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'projekt';
