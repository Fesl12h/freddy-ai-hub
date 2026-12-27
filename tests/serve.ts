/** Startet den Hub mit nachgestellten Anbietern lokal, für Sichtprüfungen: node tests/serve.ts */
import { createServer } from 'node:http';
import { existsSync, readFileSync } from 'node:fs';
import { extname, join } from 'node:path';
import { World } from './world.ts';

const w = new World(); w.repos = { 'fred/speicher': { commits: [] }, 'fred/live': { commits: [] } };
const outside = w.outside.bind(w), delay = Number(process.env.DELAY ?? 0);
w.outside = async (r) => { if (delay && r.method === 'POST' && !r.url.includes('github')) await new Promise((f) => setTimeout(f, delay)); return outside(r); };
await w.start(process.env.EMPTY ? { GEMINI_API_KEY: '', OPENROUTER_API_KEY: '', GITHUB_TOKEN: '' } : {});
const T: Record<string, string> = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2', '.webmanifest': 'application/manifest+json' };
const csp = readFileSync('public/_headers', 'utf8').match(/Content-Security-Policy: (.+)/)![1];
createServer(async (q, s) => {
  const chunks: Buffer[] = []; for await (const c of q) chunks.push(c as Buffer);
  if (/^\/(api|p)\//.test(q.url!)) {
    const r = await w.mf.dispatchFetch(`http://localhost:4000${q.url}`, { method: q.method, headers: q.headers as never, redirect: 'manual', body: chunks.length ? Buffer.concat(chunks) : undefined });
    s.writeHead(r.status, Object.fromEntries([...r.headers].filter(([k]) => !/content-(length|encoding)|transfer/.test(k)))); s.end(Buffer.from(await r.arrayBuffer())); return;
  }
  const f = join('dist', q.url!.split('?')[0]), file = existsSync(f) && extname(f) ? f : 'dist/index.html';
  s.writeHead(200, { 'content-type': T[extname(file)] ?? 'application/octet-stream', 'content-security-policy': csp }); s.end(readFileSync(file));
}).listen(4000, () => console.log('bereit auf http://localhost:4000, Passwort: ein-langes-passwort'));
