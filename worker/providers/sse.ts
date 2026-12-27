/** Liest einen Server-Sent-Events-Strom. Bricht ab, wenn der Anbieter zu lange schweigt. */
export async function readSse(res: Response, onData: (json: any) => void, idleMs = 90_000): Promise<void> {
  const reader = res.body!.pipeThrough(new TextDecoderStream()).getReader();
  let buf = '';
  const line = (l: string) => {
    if (!l.startsWith('data:')) return;
    const d = l.slice(5).trim();
    if (!d || d === '[DONE]') return;
    let j: any;
    try { j = JSON.parse(d); } catch { return; }
    onData(j);
  };
  try {
    for (;;) {
      let timer: ReturnType<typeof setTimeout> | undefined;
      const idle = new Promise<never>((_, rej) => { timer = setTimeout(() => rej(new Error('Anbieter antwortet nicht mehr (Zeitüberschreitung)')), idleMs); });
      const { done, value } = await Promise.race([reader.read(), idle]).finally(() => clearTimeout(timer));
      if (done) break;
      buf += value;
      let i;
      while ((i = buf.indexOf('\n')) >= 0) { line(buf.slice(0, i).trimEnd()); buf = buf.slice(i + 1); }
    }
    if (buf) line(buf.trim());
  } finally { reader.cancel().catch(() => {}); }
}
/** "2m59.56s", "7.66s", "120" → Millisekunden */
export function durationMs(s: string | null | undefined): number | null {
  if (!s) return null;
  if (/^[\d.]+$/.test(s)) return Number(s) * 1000;
  let ms = 0, hit = false;
  for (const m of s.matchAll(/([\d.]+)(ms|h|m|s)/g)) { hit = true; ms += Number(m[1]) * ({ ms: 1, s: 1e3, m: 6e4, h: 36e5 } as Record<string, number>)[m[2]]; }
  return hit ? ms : null;
}
export const nextUtcMidnight = (t = Date.now()) => { const d = new Date(t); return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 1); };
/** Gemini setzt Tageslimits um Mitternacht Pazifikzeit zurück. */
export function nextPacificMidnight(t = Date.now()): number {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Los_Angeles', hour: 'numeric', minute: 'numeric', second: 'numeric', hourCycle: 'h23' }).formatToParts(t);
  const n = (k: string) => Number(parts.find((p) => p.type === k)!.value);
  return t + 86_400_000 - (n('hour') * 3600 + n('minute') * 60 + n('second')) * 1000 + 60_000;
}
