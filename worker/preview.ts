import type { Env } from './env';
import type { FileRow } from '../shared/types';
import shim from './qa/shim.js.txt';
import harness from './qa/harness.js.txt';

const TYPES: Record<string, string> = {
  html: 'text/html; charset=utf-8', css: 'text/css; charset=utf-8', js: 'text/javascript; charset=utf-8', mjs: 'text/javascript; charset=utf-8', json: 'application/json', webmanifest: 'application/manifest+json',
  svg: 'image/svg+xml', md: 'text/plain; charset=utf-8', txt: 'text/plain; charset=utf-8', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif',
  mp3: 'audio/mpeg', wav: 'audio/wav', m4a: 'audio/mp4', ogg: 'audio/ogg', glb: 'model/gltf-binary',
};
export const fromBase64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

/**
 * Liefert Projektdateien unter einer nicht erratbaren Adresse aus.
 * "sandbox" ohne allow-same-origin gibt der Seite eine fremde Herkunft: erzeugter Code kommt weder an
 * das Login-Cookie noch an die Schnittstellen des Hubs, auch wenn die Adresse direkt geöffnet wird.
 */
export async function servePreview(env: Env, url: URL): Promise<Response> {
  const m = url.pathname.match(/^\/p\/([a-f0-9]{40})(\/.*)?$/);
  if (!m) return new Response('Nicht gefunden', { status: 404 });
  if (!m[2]) return Response.redirect(`${url.origin}/p/${m[1]}/${url.search}`, 302);
  let path = decodeURIComponent(m[2].slice(1));
  if (!path || path.endsWith('/')) path += 'index.html';
  const f = await env.DB.prepare('SELECT f.* FROM files f JOIN projects p ON p.id = f.project_id WHERE p.preview_token = ? AND f.path = ?').bind(m[1], path).first<FileRow>();
  if (!f) return new Response('Datei nicht vorhanden', { status: 404, headers: { 'access-control-allow-origin': '*' } });
  const o = url.origin, cdn = 'https://cdn.jsdelivr.net';
  const headers: Record<string, string> = {
    'content-type': TYPES[path.split('.').pop()!.toLowerCase()] ?? 'application/octet-stream', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff',
    'access-control-allow-origin': '*', 'referrer-policy': 'no-referrer', 'x-robots-tag': 'noindex',
    'content-security-policy': `sandbox allow-scripts allow-forms allow-pointer-lock; default-src ${o} ${cdn} data: blob:; script-src ${o} ${cdn} 'unsafe-inline' blob: 'wasm-unsafe-eval'; style-src ${o} ${cdn} 'unsafe-inline'; connect-src ${o}/p/ ${cdn} https: data: blob:; frame-ancestors ${o}`,
  };
  if (f.encoding === 'base64') return new Response(fromBase64(f.content), { headers });
  let body = f.content;
  if (headers['content-type'].startsWith('text/html')) {
    const inject = `<script>${shim}${url.searchParams.has('freddytest') ? harness : ''}</script>`;
    body = /<head[^>]*>/i.test(body) ? body.replace(/<head[^>]*>/i, (h) => h + inject) : inject + body;
  }
  return new Response(body, { headers });
}
