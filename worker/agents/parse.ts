import type { AgentId } from '../../shared/types';
import { checkPath, mayWritePath } from './definitions';

/** Holt das JSON-Objekt aus einer Modellantwort, auch mit Zäunen oder Begleittext. */
export function extractJson<T = any>(text: string): T {
  const a = text.indexOf('{'), b = text.lastIndexOf('}');
  if (a < 0 || b <= a) throw new Error('Antwort enthält kein JSON.');
  const raw = text.slice(a, b + 1);
  try { return JSON.parse(raw); } catch { /* nächster Versuch */ }
  try { return JSON.parse(raw.replace(/,\s*([}\]])/g, '$1')); } catch { throw new Error('Antwort enthält ungültiges JSON.'); }
}
export const str = (v: unknown, max = 2000) => (typeof v === 'string' ? v : v == null ? '' : String(v)).trim().slice(0, max);
export const strList = (v: unknown, n = 12, max = 400) => (Array.isArray(v) ? v : []).map((x) => str(typeof x === 'object' && x ? (x as any).text ?? (x as any).title ?? JSON.stringify(x) : x, max)).filter(Boolean).slice(0, n);

export type FileOp =
  | { op: 'write'; path: string; content: string }
  | { op: 'edit'; path: string; search: string; replace: string }
  | { op: 'delete'; path: string };

const stripFence = (s: string) => { const m = s.match(/^\s*```[\w-]*\n([\s\S]*?)\n```\s*$/); return m ? m[1] : s; };

/** complete = false, wenn der letzte Block mitten im Text abbricht. */
export function parseFileOps(text: string): { ops: FileOp[]; complete: boolean } {
  const ops: FileOp[] = [];
  const re = /<<<(FILE|EDIT|DELETE)\s+([^>\n]+?)\s*>>>[ \t]*\n?/g;
  let m: RegExpExecArray | null, complete = true;
  while ((m = re.exec(text))) {
    const path = m[2].replace(/^\.?\//, '');
    if (m[1] === 'DELETE') { ops.push({ op: 'delete', path }); continue; }
    const end = text.indexOf('<<<END>>>', re.lastIndex);
    if (end < 0) { complete = false; break; }
    const body = text.slice(re.lastIndex, end).replace(/\n$/, '');
    re.lastIndex = end + 9;
    if (m[1] === 'FILE') { ops.push({ op: 'write', path, content: stripFence(body) + '\n' }); continue; }
    for (const part of body.split('<<<SUCHE>>>').slice(1)) {
      const [search, replace] = part.split('<<<ERSETZE>>>');
      if (replace === undefined) { complete = false; continue; }
      ops.push({ op: 'edit', path, search: search.replace(/^\n|\n$/g, ''), replace: replace.replace(/^\n|\n$/g, '') });
    }
  }
  return { ops, complete };
}

const MAX_FILE = 400_000, MAX_FILES = 120;
/** Wendet Dateiaktionen im Speicher an. Prüft Pfade und die Schreibrechte des Agenten. */
export function applyOps(agent: AgentId, files: Map<string, string>, ops: FileOp[]) {
  const changed = new Map<string, string | null>();
  const problems: string[] = [];
  const get = (p: string) => (changed.has(p) ? changed.get(p) : files.get(p));
  for (const o of ops) {
    const bad = checkPath(o.path) ?? (mayWritePath(agent, o.path) ? null : 'Dieser Agent darf die Datei nicht ändern');
    if (bad) { problems.push(`${o.path}: ${bad}`); continue; }
    if (o.op === 'delete') { if (get(o.path) != null) changed.set(o.path, null); continue; }
    if (o.op === 'write') {
      if (o.content.length > MAX_FILE) { problems.push(`${o.path}: Datei zu groß`); continue; }
      changed.set(o.path, o.content); continue;
    }
    const cur = get(o.path);
    if (cur == null) { problems.push(`${o.path}: Datei für Änderung nicht vorhanden`); continue; }
    const first = o.search ? cur.indexOf(o.search) : -1;
    if (first < 0) { problems.push(`${o.path}: gesuchte Stelle nicht gefunden`); continue; }
    if (cur.indexOf(o.search, first + 1) >= 0) { problems.push(`${o.path}: gesuchte Stelle nicht eindeutig`); continue; }
    changed.set(o.path, cur.slice(0, first) + o.replace + cur.slice(first + o.search.length));
  }
  const count = new Set([...files.keys(), ...changed.keys()]).size;
  if (count > MAX_FILES) throw new Error(`Zu viele Dateien (${count}, erlaubt ${MAX_FILES}).`);
  return { changed, problems };
}
