import { hasKey, type Env } from './env';
import type { FileRow } from '../shared/types';
import { findSecrets, redact } from './redact';

const API = 'https://api.github.com';
export const REPO_RE = /^[A-Za-z0-9_.-]{1,39}\/[A-Za-z0-9_.-]{1,100}$/;

async function gh(env: Env, method: string, path: string, body?: unknown): Promise<any> {
  const r = await fetch(API + path, {
    method, signal: AbortSignal.timeout(30_000),
    headers: { authorization: `Bearer ${env.GITHUB_TOKEN?.trim()}`, accept: 'application/vnd.github+json', 'x-github-api-version': '2022-11-28', 'user-agent': 'freddy-ai-hub', ...(body ? { 'content-type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (r.status === 204) return null;
  const j: any = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(redact(`GitHub ${r.status}: ${j.message ?? 'Fehler'}`)), { status: r.status });
  return j;
}

export async function checkRepo(env: Env, repo: string): Promise<{ ok: boolean; message: string; private?: boolean }> {
  if (!hasKey(env.GITHUB_TOKEN)) return { ok: false, message: 'GITHUB_TOKEN fehlt in Cloudflare.' };
  if (!REPO_RE.test(repo)) return { ok: false, message: 'Bitte als "name/repository" angeben.' };
  try {
    const j = await gh(env, 'GET', `/repos/${repo}`);
    if (j.permissions && !j.permissions.push) return { ok: false, message: 'Der Token darf in dieses Repository nicht schreiben.' };
    return { ok: true, message: j.private ? 'Verbunden (privat)' : 'Verbunden (öffentlich)', private: j.private };
  } catch (e) { return { ok: false, message: (e as Error).message }; }
}

/**
 * Schreibt einen Ordner als genau einen Commit. Es wird ausschließlich unterhalb von `folder` geändert,
 * und nur im eingetragenen Repository. Kein Force-Push.
 */
export async function commitFolder(env: Env, repo: string, branch: string, folder: string, files: FileRow[], message: string): Promise<{ sha: string; url: string; changed: boolean }> {
  if (!hasKey(env.GITHUB_TOKEN)) throw new Error('GITHUB_TOKEN fehlt.');
  if (!REPO_RE.test(repo)) throw new Error('Ungültiges Repository.');
  const leak = files.find((f) => f.encoding === 'utf8' && findSecrets(f.content).length);
  if (leak) throw new Error(`Commit gesperrt: In ${leak.path} stehen vermutlich Zugangsdaten.`);
  const refPath = `/repos/${repo}/git/ref/heads/${encodeURIComponent(branch)}`;
  let ref: any;
  try { ref = await gh(env, 'GET', refPath); } catch (e: any) {
    if (e.status !== 409 && e.status !== 404) throw e;
    // Leeres Repository: die erste Datei muss über die Contents-API kommen.
    await gh(env, 'PUT', `/repos/${repo}/contents/README.md`, { message: 'Start', branch, content: btoa('# Projekte aus FREDDY AI HUB\n') });
    ref = await gh(env, 'GET', refPath);
  }
  const parent = ref.object.sha as string;
  const base = await gh(env, 'GET', `/repos/${repo}/git/commits/${parent}`);
  const tree: any[] = [];
  for (const f of files) {
    const path = `${folder}/${f.path}`;
    if (f.encoding === 'utf8') tree.push({ path, mode: '100644', type: 'blob', content: f.content });
    else tree.push({ path, mode: '100644', type: 'blob', sha: (await gh(env, 'POST', `/repos/${repo}/git/blobs`, { content: f.content, encoding: 'base64' })).sha });
  }
  const keep = new Set(tree.map((t) => t.path));
  const old = await gh(env, 'GET', `/repos/${repo}/git/trees/${base.tree.sha}?recursive=1`);
  for (const t of old.tree ?? []) if (t.type === 'blob' && t.path.startsWith(`${folder}/`) && !keep.has(t.path)) tree.push({ path: t.path, mode: '100644', type: 'blob', sha: null });
  const next = await gh(env, 'POST', `/repos/${repo}/git/trees`, { base_tree: base.tree.sha, tree });
  if (next.sha === base.tree.sha) return { sha: parent, url: `https://github.com/${repo}/tree/${branch}/${folder}`, changed: false };
  const commit = await gh(env, 'POST', `/repos/${repo}/git/commits`, { message, tree: next.sha, parents: [parent] });
  await gh(env, 'PATCH', `/repos/${repo}/git/refs/heads/${encodeURIComponent(branch)}`, { sha: commit.sha, force: false });
  return { sha: commit.sha, url: `https://github.com/${repo}/tree/${commit.sha}/${folder}`, changed: true };
}
export const pagesUrl = (repo: string, slug: string) => { const [o, r] = repo.split('/'); return r.toLowerCase() === `${o.toLowerCase()}.github.io` ? `https://${o.toLowerCase()}.github.io/${slug}/` : `https://${o.toLowerCase()}.github.io/${r}/${slug}/`; };
