/** Baut den echten Worker und startet ihn in workerd mit echter D1 und echtem Durable Object. Nur die Außenwelt ist nachgestellt. */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { convertV4MiniflareOptions, Miniflare, Response, type Request } from 'miniflare';

export const APP = {
  html: '<!doctype html><html lang="de"><head><meta name="viewport" content="width=device-width"><title>Zähler</title></head><body><button id="plus">Plus</button><p id="n">0</p><script type="module" src="js/app.js"></script></body></html>',
  broken: "const n = document.getElementById('n');\ndocument.getElementById('plus').addEventListener('click', () => { n.textContent = Number(n.textContent) + 1;",
};
const sha = (s: string) => createHash('sha1').update(s).digest('hex');
const sse = (o: object[]) => new Response(o.map((x) => `data: ${JSON.stringify(x)}\n\n`).join(''), { headers: { 'content-type': 'text/event-stream' } });
const json = (o: unknown, status = 200, headers = {}) => new Response(JSON.stringify(o), { status, headers: { 'content-type': 'application/json', ...headers } });

export class World {
  mf!: Miniflare; cookie = ''; calls: { host: string; path: string; body: any; model?: string }[] = [];
  /** Verhalten je Anbieter, im Test umschaltbar */
  geminiMode: 'ok' | 'daily' | 'rate' | 'down' = 'ok'; openrouterMode: 'ok' | 'rate' = 'ok';
  answer: (prompt: string, sys: string) => string = defaultAnswer;
  repos: Record<string, { commits: { sha: string; tree: Record<string, string>; message: string }[] }> = {};
  trees = new Map<string, Record<string, string>>(); commits = new Map<string, any>(); livePages = false;

  async start(vars: Record<string, string> = {}) {
    const out = mkdtempSync(join(tmpdir(), 'freddy-'));
    execFileSync('npx', ['wrangler', 'deploy', '--dry-run', '--outdir', out], { stdio: 'pipe', env: { ...process.env, WRANGLER_SEND_METRICS: 'false' } });
    const files = readdirSync(out).filter((f) => !/\.(map|md)$/.test(f));
    this.mf = new Miniflare(convertV4MiniflareOptions({
      compatibilityDate: '2026-12-01', modulesRoot: out,
      modules: ['index.js', ...files.filter((f) => f !== 'index.js')].map((f) => ({ type: f === 'index.js' ? 'ESModule' : 'Text', path: join(out, f), contents: readFileSync(join(out, f), 'utf8') })) as never,
      d1Databases: { DB: 'test' }, durableObjects: { CONDUCTOR: { className: 'Conductor', useSQLite: true } },
      bindings: { APP_PASSWORD: 'ein-langes-passwort', GEMINI_API_KEY: 'AIza' + 'g'.repeat(35), OPENROUTER_API_KEY: 'sk-or-' + 'o'.repeat(30), GITHUB_TOKEN: 'ghp_' + 't'.repeat(36), ...vars },
      outboundService: (r: Request) => this.outside(r),
    } as never));
    await this.mf.ready;
  }
  stop() { return this.mf?.dispose(); }
  async req(method: string, path: string, body?: unknown, headers: Record<string, string> = {}) {
    return this.mf.dispatchFetch(`http://hub.test${path}`, { method, redirect: 'manual', headers: { 'x-freddy': '1', cookie: this.cookie, ...(body ? { 'content-type': 'application/json' } : {}), ...headers }, body: body ? JSON.stringify(body) : undefined });
  }
  async api<T = any>(method: string, path: string, body?: unknown): Promise<T> {
    const r = await this.req(method, `/api${path}`, body), j: any = await r.json();
    if (!r.ok) throw new Error(`${r.status} ${j.error}`);
    return j;
  }
  async login() { const r = await this.req('POST', '/api/login', { password: 'ein-langes-passwort' }); this.cookie = r.headers.get('set-cookie')!.split(';')[0]; return r; }
  async until<T>(get: () => Promise<T>, ok: (v: T) => boolean, ms = 40_000): Promise<T> {
    const end = Date.now() + ms;
    for (;;) { const v = await get(); if (ok(v)) return v; if (Date.now() > end) throw new Error(`Zeit abgelaufen: ${JSON.stringify(v).slice(0, 3000)}`); await new Promise((r) => setTimeout(r, 100)); }
  }
  db() { return this.mf.getD1Database('DB'); }

  async outside(r: Request): Promise<Response> {
    const u = new URL(r.url), body: any = r.method === 'GET' ? null : JSON.parse((await r.text()) || 'null');
    const call = { host: u.host, path: u.pathname, body, model: body?.model as string | undefined };
    this.calls.push(call);
    if (u.host === 'generativelanguage.googleapis.com') {
      if (u.pathname.endsWith('/models')) return json({ models: ['gemini-3.8-flash', 'gemini-3.1-pro-preview'].map((n) => ({ name: `models/${n}`, displayName: n, inputTokenLimit: 1e6, outputTokenLimit: 65_536, supportedGenerationMethods: ['generateContent'] })) });
      call.model = u.pathname.match(/models\/(.+):/)?.[1];
      if (this.geminiMode === 'daily') return json({ error: { message: 'Quota', details: [{ violations: [{ quotaId: 'GenerateRequestsPerDay-FreeTier', quotaValue: '20' }] }] } }, 429);
      if (this.geminiMode === 'rate') return json({ error: { message: 'Quota', details: [{ retryDelay: '1s' }] } }, 429);
      if (this.geminiMode === 'down') return json({ error: { message: 'overloaded' } }, 503);
      const t = this.answer(body.contents[0].parts[0].text, body.systemInstruction.parts[0].text), h = Math.ceil(t.length / 2);
      return sse([{ candidates: [{ content: { parts: [{ text: t.slice(0, h) }] } }] }, { candidates: [{ content: { parts: [{ text: t.slice(h) }] }, finishReason: 'STOP' }], usageMetadata: { promptTokenCount: 100, candidatesTokenCount: 50 } }]);
    }
    if (u.host === 'openrouter.ai') {
      const price = (p: string) => ({ prompt: p, completion: p });
      if (u.pathname.endsWith('/models')) return json({ data: [{ id: 'z-ai/glm-5.3:free', context_length: 1e6, top_provider: { max_completion_tokens: 60_000 }, pricing: price('0') }, { id: 'teuer/modell', context_length: 1e6, pricing: price('0.01') }, { id: 'falle/modell:free', context_length: 1e6, pricing: price('0.01') }] });
      if (u.pathname.endsWith('/key')) return json({ data: { free_model_daily_requests: { used: 3, limit: 50, remaining: 47 } } });
      if (this.openrouterMode === 'rate') return json({ error: { message: 'Rate limit exceeded: free-models-per-day' } }, 429, { 'retry-after': '3' });
      return sse([{ choices: [{ delta: { content: this.answer(body.messages[1].content, body.messages[0].content) }, finish_reason: 'stop' }] }, { choices: [], usage: { prompt_tokens: 90, completion_tokens: 40 } }]);
    }
    if (u.host === 'api.osv.dev') return json({});
    if (u.host.endsWith('.github.io')) return new Response(this.livePages ? 'ok' : 'nein', { status: this.livePages ? 200 : 404 });
    if (u.host === 'api.github.com') return this.github(r.method, u.pathname, body);
    return new Response('unbekannt', { status: 599 });
  }
  /** Kleines Git im Speicher, streng genug, um falsche Aufrufe zu entdecken. */
  github(method: string, path: string, b: any): Response {
    const m = path.match(/^\/repos\/([^/]+\/[^/]+)(\/.*)?$/)!, repo = this.repos[m[1]], rest = m[2] ?? '';
    if (!repo) return json({ message: 'Not Found' }, 404);
    const head = repo.commits.at(-1);
    if (!rest) return json({ private: true, permissions: { push: true } });
    if (rest.startsWith('/git/ref/')) return head ? json({ object: { sha: head.sha } }) : json({ message: 'Git Repository is empty.' }, 409);
    if (rest.startsWith('/contents/') && method === 'PUT') { const tree = { 'README.md': 'x' }; this.trees.set(sha('init'), tree); this.commits.set(sha('c0'), { tree: sha('init') }); repo.commits.push({ sha: sha('c0'), tree, message: b.message }); return json({}, 201); }
    if (rest.startsWith('/git/commits/')) return json({ tree: { sha: this.commits.get(rest.split('/').pop()!).tree } });
    if (rest.startsWith('/git/trees/')) return json({ tree: Object.keys(this.trees.get(rest.split('/').pop()!)!).map((p) => ({ path: p, type: 'blob' })) });
    if (rest === '/git/trees') { const t = { ...this.trees.get(b.base_tree) }; for (const x of b.tree) if (x.sha === null) delete t[x.path]; else t[x.path] = x.content; const s = sha(JSON.stringify(t)); this.trees.set(s, t); return json({ sha: s }, 201); }
    if (rest === '/git/commits') { const s = sha(JSON.stringify(b) + repo.commits.length); this.commits.set(s, { tree: b.tree, message: b.message }); return json({ sha: s }, 201); }
    if (rest.startsWith('/git/refs/') && method === 'PATCH') { if (b.force) return json({ message: 'force' }, 422); const c = this.commits.get(b.sha); repo.commits.push({ sha: b.sha, tree: this.trees.get(c.tree)!, message: c.message }); return json({}); }
    return json({ message: `nicht nachgestellt: ${method} ${rest}` }, 500);
  }
}

export function defaultAnswer(p: string): string {
  if (p.includes('Analysiere den Auftrag.')) return JSON.stringify({ name: 'Zähler', type: 'tool', summary: 'Ein Zähler.', feasible: true, feasibility: 'Gut machbar.', features: [{ title: 'Zählen', detail: 'Plus-Knopf' }], acceptance: ['Plus erhöht die Zahl'], assumptions: [], limitations: ['Kein Konto'] });
  if (p.includes('Erstelle Architektur und Arbeitspakete.')) return JSON.stringify({ architecture: 'Eine Seite mit einem Modul.', decisions: ['Kein Framework, weil klein'], needs_game_design: false, files: [{ path: 'index.html', purpose: 'Seite' }], packages: [{ title: 'App bauen', agent: 'developer', description: 'Seite und Logik', files: ['index.html', 'js/app.js'] }] });
  if (p.includes('Gestaltungsvorgabe')) return '# Gestaltung\n' + 'Ruhige Fläche, große Zahl, ein Knopf. '.repeat(12);
  if (p.includes('DEINE AUFGABE: Fehler beheben')) return '<<<EDIT js/app.js>>>\n<<<SUCHE>>>\n+ 1;\n<<<ERSETZE>>>\n+ 1; });\n<<<END>>>';
  if (p.includes('DEINE AUFGABE: Änderung')) return '<<<FILE css/neu.css>>>\nbody { color: red; }\n<<<END>>>';
  if (p.includes('DEINE AUFGABE')) return `<<<FILE index.html>>>\n${APP.html}\n<<<END>>>\n<<<FILE js/app.js>>>\n${APP.broken}\n<<<END>>>`;
  if (p.includes('gegen die Akzeptanzkriterien')) return JSON.stringify({ criteria: [{ text: 'Plus erhöht die Zahl', met: true, reason: 'Handler vorhanden' }], bugs: [] });
  if (p.includes('Prüfe Sicherheit, Datenschutz')) return JSON.stringify({ findings: [], privacy: 'Speichert nichts.', quality: 'Klein und klar.' });
  throw new Error('Unerwarteter Prompt: ' + p.slice(-200));
}
