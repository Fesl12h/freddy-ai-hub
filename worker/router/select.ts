import type { ModelRow, ProviderId, RouteId, Settings } from '../../shared/types';

export interface Need { route: RouteId; tokensIn: number; wantOut: number; minOut: number }
export interface Facts {
  now: number;
  configured: Record<ProviderId, boolean>;
  providerCooldown: Partial<Record<ProviderId, number>>;
  /** Anteil erfolgreicher Aufrufe zuletzt, 0–1 */
  success: Record<string, number>;
  /** Restkontingent 0–1, falls bekannt */
  quotaLeft: Record<string, number>;
  neuronsUsed: number;
}
export interface Candidate { model: ModelRow; key: string; maxOut: number; score: number; neurons: number }
export const modelKey = (m: { provider: string; id: string }) => `${m.provider}|${m.id}`;
const version = (id: string) => Math.min(9.9, Number(id.match(/(\d+(?:\.\d+)?)/)?.[1] ?? 0));

/** Kostenwächter. Grund, warum ein Modell NICHT benutzt werden darf, sonst null. */
export function costBlock(m: ModelRow, s: Settings, neurons: number, neuronsUsed: number): string | null {
  const p = s.providers[m.provider];
  if (!p?.enabled) return 'Anbieter abgeschaltet';
  if (!m.free) return `Nicht kostenlos: ${m.free_reason}`;
  if (m.provider === 'openrouter') return m.id.endsWith(':free') ? null : 'Kein Gratis-Modell';
  if (!p.freeConfirmed) return 'Gratis-Tarif noch nicht bestätigt';
  if (m.provider === 'workersai') {
    if (!m.neurons_out) return 'Neuronen-Verbrauch unbekannt';
    if (neuronsUsed + neurons > s.neuronBudget) return 'Neuronen-Budget für heute erreicht';
  }
  return null;
}

/** Größe der Antwort, die dieses Modell liefern darf. 0 = passt nicht. */
export function fitOutput(m: ModelRow, need: Need): number {
  const room = Math.min(m.context - need.tokensIn, m.tpm ? m.tpm - need.tokensIn : Infinity) - 200;
  const out = Math.floor(Math.min(need.wantOut, m.max_output, room));
  return out >= need.minOut ? out : 0;
}

/**
 * Reihenfolge laut Vorgabe: Qualität, Verfügbarkeit, Tempo, (kostenlos ist harte Bedingung), Restkontingent.
 * Rückgabe: beste zuerst. retryAt: wann das nächste gerade gesperrte Modell wieder frei ist.
 */
export function rank(models: ModelRow[], s: Settings, need: Need, f: Facts, exclude: Set<string> = new Set()): { list: Candidate[]; retryAt: number | null } {
  const route = s.routes[need.route];
  let retryAt: number | null = null;
  const list: Candidate[] = [];
  for (const m of models) {
    const key = modelKey(m);
    if (!f.configured[m.provider] || !m.enabled || m.quality <= 3) continue;
    const maxOut = fitOutput(m, need);
    if (!maxOut) continue;
    const neurons = (need.tokensIn * m.neurons_in + maxOut * m.neurons_out) / 1e6;
    if (costBlock(m, s, 0, 0)) continue;
    const until = Math.max(m.cooldown_until, f.providerCooldown[m.provider] ?? 0, costBlock(m, s, neurons, f.neuronsUsed) ? utcMidnight(f.now) : 0);
    if (until > f.now) { retryAt = retryAt === null ? until : Math.min(retryAt, until); continue; }
    if (exclude.has(key)) continue;
    const place = route.order.indexOf(m.provider);
    const score = m.quality * 10 + (f.success[key] ?? 0.9) * 15 + m.speed * 1.5 + (f.quotaLeft[key] ?? 0.5) * 8
      + (place < 0 ? -10 : (route.order.length - place) * 3) + version(m.id) * 0.5 + (route.pinned === key ? 1000 : 0);
    list.push({ model: m, key, maxOut, score, neurons });
  }
  return { list: list.sort((a, b) => b.score - a.score || a.key.localeCompare(b.key)), retryAt };
}
const utcMidnight = (t: number) => { const d = new Date(t); return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 1); };
