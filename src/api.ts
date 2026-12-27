import { useCallback, useEffect, useRef, useState } from 'react';

export class ApiError extends Error { constructor(msg: string, public status: number) { super(msg); } }
export async function call<T = any>(path: string, body?: unknown): Promise<T> {
  let r: Response;
  try {
    r = await fetch(`/api${path}`, { method: body === undefined ? 'GET' : 'POST', headers: { 'x-freddy': '1', ...(body === undefined ? {} : { 'content-type': 'application/json' }) }, body: body === undefined ? undefined : JSON.stringify(body) });
  } catch { throw new ApiError('Keine Verbindung zum Hub.', 0); }
  const j: any = await r.json().catch(() => ({}));
  if (!r.ok) { if (r.status === 401 && path !== '/login') dispatchEvent(new Event('freddy:logout')); throw new ApiError(j.error ?? `Fehler ${r.status}`, r.status); }
  return j as T;
}
/** Lädt Daten und hält sie aktuell. Pausiert, solange die App im Hintergrund ist. */
export function useData<T = any>(path: string | null, every = 0) {
  const [data, setData] = useState<T | null>(null), [error, setError] = useState<string | null>(null);
  const current = useRef(path); current.current = path;
  const load = useCallback(async () => {
    if (!path) return;
    try { const d = await call<T>(path); if (current.current === path) { setData(d); setError(null); } }
    catch (e) { if (current.current === path) setError((e as Error).message); }
  }, [path]);
  useEffect(() => {
    setData(null); setError(null); load();
    if (!every) return;
    const t = setInterval(() => { if (!document.hidden) load(); }, every);
    const vis = () => { if (!document.hidden) load(); };
    document.addEventListener('visibilitychange', vis);
    return () => { clearInterval(t); document.removeEventListener('visibilitychange', vis); };
  }, [load, every]);
  return { data, error, reload: load };
}

export function useRoute() {
  const [h, set] = useState(location.hash.slice(1) || '/');
  useEffect(() => { const f = () => { set(location.hash.slice(1) || '/'); scrollTo(0, 0); }; addEventListener('hashchange', f); return () => removeEventListener('hashchange', f); }, []);
  return h.split('?')[0].split('/').filter(Boolean);
}
export const go = (p: string) => { location.hash = p; };

const RTF = new Intl.RelativeTimeFormat('de', { numeric: 'auto' });
export function ago(t: number | null | undefined): string {
  if (!t) return '';
  const s = (t - Date.now()) / 1000, a = Math.abs(s);
  return a < 45 ? (s < 0 ? 'gerade eben' : 'gleich') : a < 3600 ? RTF.format(Math.round(s / 60), 'minute') : a < 86_400 ? RTF.format(Math.round(s / 3600), 'hour') : RTF.format(Math.round(s / 86_400), 'day');
}
export const clock = (t: number) => new Date(t).toLocaleString('de-DE', { weekday: 'short', hour: '2-digit', minute: '2-digit' });
export const nf = (n: number) => Math.round(n).toLocaleString('de-DE');
export const size = (b: number) => (b < 1000 ? `${b} B` : b < 1e6 ? `${(b / 1000).toFixed(1).replace('.', ',')} KB` : `${(b / 1e6).toFixed(1).replace('.', ',')} MB`);

const TEXT = /\.(txt|md|json|csv|html|css|js|svg)$/i;
const b64 = (f: Blob) => new Promise<string>((ok, no) => { const r = new FileReader(); r.onload = () => ok(String(r.result).split(',')[1]); r.onerror = no; r.readAsDataURL(f); });
/** Bereitet Dateien vom iPhone auf. Große Fotos werden verkleinert, weil eine Datenbankzeile höchstens 2 MB fasst. */
export async function readUploads(list: FileList | File[]) {
  const out: { name: string; content: string }[] = [];
  for (const f of Array.from(list)) {
    if (TEXT.test(f.name)) { out.push({ name: f.name, content: await f.text() }); continue; }
    if (f.type.startsWith('image/') && (f.size > 1_000_000 || !/\.(png|jpe?g|webp|gif)$/i.test(f.name))) {
      const img = await createImageBitmap(f), k = Math.min(1, 1600 / Math.max(img.width, img.height)), c = document.createElement('canvas');
      c.width = img.width * k; c.height = img.height * k; c.getContext('2d')!.drawImage(img, 0, 0, c.width, c.height);
      const blob = await new Promise<Blob>((r) => c.toBlob((b) => r(b!), 'image/jpeg', 0.85));
      out.push({ name: f.name.replace(/\.\w+$/, '') + '.jpg', content: await b64(blob) }); continue;
    }
    out.push({ name: f.name, content: await b64(f) });
  }
  return out;
}

const CRC = Array.from({ length: 256 }, (_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1; return n >>> 0; });
/** Kleines ZIP ohne Kompression, damit Projekte auch ohne GitHub auf dem iPhone gesichert werden können. */
export function zip(files: { path: string; data: Uint8Array }[]): Blob {
  const parts: Uint8Array[] = [], dir: Uint8Array[] = []; let off = 0;
  const head = (sig: number, extra: number[], name: Uint8Array, crc: number, len: number) => {
    const v = new DataView(new ArrayBuffer((sig === 0x02014b50 ? 46 : 30))); let p = 0; const u16 = (n: number) => { v.setUint16(p, n, true); p += 2; }, u32 = (n: number) => { v.setUint32(p, n, true); p += 4; };
    u32(sig); if (sig === 0x02014b50) u16(20); u16(20); u16(0x0800); u16(0); u16(0); u16(0x5c21); u32(crc); u32(len); u32(len); u16(name.length); u16(0);
    if (sig === 0x02014b50) { u16(0); u16(0); u16(0); u32(0); u32(extra[0]); }
    return new Uint8Array(v.buffer);
  };
  for (const f of files) {
    const name = new TextEncoder().encode(f.path); let c = 0xffffffff; for (const b of f.data) c = CRC[(c ^ b) & 255] ^ (c >>> 8); c = (c ^ 0xffffffff) >>> 0;
    const h = head(0x04034b50, [], name, c, f.data.length); parts.push(h, name, f.data); dir.push(head(0x02014b50, [off], name, c, f.data.length), name); off += h.length + name.length + f.data.length;
  }
  const dl = dir.reduce((n, d) => n + d.length, 0), e = new DataView(new ArrayBuffer(22));
  e.setUint32(0, 0x06054b50, true); e.setUint16(8, files.length, true); e.setUint16(10, files.length, true); e.setUint32(12, dl, true); e.setUint32(16, off, true);
  return new Blob([...parts, ...dir, new Uint8Array(e.buffer)] as BlobPart[], { type: 'application/zip' });
}
export async function exportProject(id: string) {
  const { slug, files } = await call<{ slug: string; files: { path: string; content: string; encoding: string }[] }>(`/projects/${id}/export`);
  const blob = zip(files.map((f) => ({ path: `${slug}/${f.path}`, data: f.encoding === 'base64' ? Uint8Array.from(atob(f.content), (c) => c.charCodeAt(0)) : new TextEncoder().encode(f.content) })));
  const file = new File([blob], `${slug}.zip`, { type: 'application/zip' });
  if (navigator.canShare?.({ files: [file] })) { try { await navigator.share({ files: [file] }); return; } catch (e) { if ((e as Error).name === 'AbortError') return; } }
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = file.name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
}
