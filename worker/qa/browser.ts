import type { Env } from '../env';
import type { TestResult } from '../../shared/types';

export interface Report { v: 1; width: number; height: number; errors: string[]; loadErrors: number; empty: boolean; overflow: number; small: string[]; fps: number | null; tapped: string[]; breaking: string[] }

export function isReport(r: any): r is Report {
  return !!r && r.v === 1 && Array.isArray(r.errors) && Array.isArray(r.tapped) && Array.isArray(r.small) && Array.isArray(r.breaking) && typeof r.overflow === 'number' && typeof r.width === 'number';
}
export function reportToTests(suite: string, r: Report): TestResult[] {
  const t = (name: string, good: boolean, detail: string, severity: TestResult['severity'] = 'blocker'): TestResult => ({ suite, name, status: good ? 'passed' : 'failed', severity: good ? 'info' : severity, detail });
  const s = (l: string[]) => l.map((x) => String(x).slice(0, 300)).slice(0, 12).join('\n');
  return [
    t('Startet ohne Fehler', r.loadErrors === 0, r.loadErrors ? s(r.errors.slice(0, r.loadErrors)) : `Geladen bei ${r.width}×${r.height}`),
    t('Zeigt Inhalt', !r.empty, r.empty ? 'Die Seite bleibt leer.' : 'Text oder Grafik sichtbar'),
    t('Knöpfe reagieren ohne Fehler', r.errors.length <= r.loadErrors, r.errors.length > r.loadErrors ? `Nach Antippen von: ${s(r.breaking)}\n${s(r.errors.slice(r.loadErrors))}` : r.tapped.length ? `${r.tapped.length} angetippt: ${r.tapped.slice(0, 10).join(', ')}` : 'Keine Knöpfe gefunden'),
    t('Kein seitliches Verrutschen', r.overflow <= 2, r.overflow > 2 ? `Inhalt ist ${Math.round(r.overflow)} px zu breit` : 'passt in die Breite'),
    t('Tippflächen ab 40 px', r.small.length === 0, r.small.length ? `Zu klein: ${s(r.small)}` : 'in Ordnung', 'normal'),
    // Ein Rechenzentrum-Browser ohne Grafikkarte ist langsamer als ein iPhone, daher nie eine Sperre.
    r.fps === null ? { suite, name: 'Bildrate', status: 'skipped', severity: 'info', detail: 'Nicht messbar' } : t('Bildrate ab 25 Bildern/s', r.fps >= 25, `${r.fps} Bilder/s`, 'normal'),
  ];
}
const skipped = (detail: string): TestResult[] => [{ suite: 'Browser', name: 'Start im Cloud-Browser', status: 'skipped', severity: 'info', detail }];

/** Öffnet die Vorschau in Cloudflare Browser Run (Gratis-Tarif: 10 Minuten am Tag). */
export async function browserTests(env: Env, origin: string, token: string): Promise<TestResult[]> {
  if (!env.BROWSER?.quickAction) return skipped('Cloudflare Browser Run ist nicht eingerichtet. Starte den Gerätetest auf dem iPhone.');
  if (!origin.startsWith('https://')) return skipped('Öffentliche Adresse unbekannt. Starte den Gerätetest auf dem iPhone.');
  const call = () => env.BROWSER!.quickAction('scrape', {
    url: `${origin}/p/${token}/?freddytest=1`, viewport: { width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true },
    gotoOptions: { waitUntil: 'load', timeout: 30_000 }, waitForSelector: { selector: '#freddy-report', timeout: 25_000 }, elements: [{ selector: '#freddy-report' }],
  } as never) as Promise<Response>;
  try {
    let r = await call();
    if (r.status === 429) { await r.body?.cancel(); await new Promise((f) => setTimeout(f, 12_000)); r = await call(); }
    const body: any = await r.json().catch(() => null);
    if (!r.ok) return skipped(`Browser-Test nicht möglich (HTTP ${r.status}). ${JSON.stringify(body?.errors ?? '').slice(0, 200)}`);
    const raw = JSON.stringify(body).match(/\{\\"v\\":1.*?\\"breaking\\":\[.*?\]\}/)?.[0];
    const report = raw ? JSON.parse(JSON.parse(`"${raw}"`)) : null;
    return isReport(report) ? reportToTests('Browser', report) : skipped('Der Browser lieferte keinen lesbaren Testbericht.');
  } catch (e) { return skipped(`Browser-Test nicht möglich: ${String((e as Error).message).slice(0, 200)}`); }
}
