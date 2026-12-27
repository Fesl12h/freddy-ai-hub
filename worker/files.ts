import type { Env } from './env';
import type { AgentId, FileRow } from '../shared/types';
import { now } from './db';

export const loadFiles = async (env: Env, projectId: string) =>
  (await env.DB.prepare('SELECT * FROM files WHERE project_id = ? ORDER BY path').bind(projectId).all<FileRow>()).results;

const bytes = (s: string) => new TextEncoder().encode(s).length;

export async function storeChanges(env: Env, projectId: string, agent: AgentId | 'user', taskId: string | null, changed: Map<string, string | null>, existing: Set<string>) {
  const stmts: D1PreparedStatement[] = [];
  for (const [path, content] of changed) {
    const action = content === null ? 'gelöscht' : existing.has(path) ? 'geändert' : 'neu';
    if (content === null) stmts.push(env.DB.prepare('DELETE FROM files WHERE project_id = ? AND path = ?').bind(projectId, path));
    else stmts.push(env.DB.prepare(`INSERT INTO files VALUES (?,?,?,'utf8',?,'agent',?,?) ON CONFLICT(project_id, path) DO UPDATE SET
      content=excluded.content, encoding='utf8', size=excluded.size, updated_by=excluded.updated_by, updated_at=excluded.updated_at`).bind(projectId, path, content, bytes(content), agent, now()));
    stmts.push(env.DB.prepare('INSERT INTO file_history (project_id,path,action,agent,task_id,content,size,created_at) VALUES (?,?,?,?,?,?,?,?)')
      .bind(projectId, path, action, agent, taskId, content, content === null ? 0 : bytes(content), now()));
  }
  if (stmts.length) await env.DB.batch(stmts);
}

/** Textdateien für den Prompt, wichtigste zuerst, bis das Token-Budget voll ist. */
export function filesForPrompt(files: FileRow[], first: string[], budgetChars: number): string {
  const rank = (f: FileRow) => (first.includes(f.path) ? 0 : f.path === 'index.html' ? 1 : /\.(m?js|css)$/.test(f.path) ? 2 : 3);
  const text = files.filter((f) => f.encoding === 'utf8').sort((a, b) => rank(a) - rank(b) || a.path.localeCompare(b.path));
  let used = 0;
  const parts: string[] = [], left: string[] = [];
  for (const f of text) {
    if (used + f.content.length > budgetChars) { left.push(`${f.path} (${f.size} Byte)`); continue; }
    used += f.content.length;
    parts.push(`<datei pfad="${f.path}">\n${f.content}\n</datei>`);
  }
  const bin = files.filter((f) => f.encoding === 'base64').map((f) => `${f.path} (${f.size} Byte)`);
  if (bin.length) parts.push(`Vorhandene Mediendateien, per relativem Pfad nutzbar: ${bin.join(', ')}`);
  if (left.length) parts.push(`Nicht gezeigt, weil zu groß: ${left.join(', ')}`);
  return parts.join('\n\n');
}
