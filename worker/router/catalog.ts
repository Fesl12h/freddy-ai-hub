import type { Env } from '../env';
import type { ModelRow, ModelRule, ProviderId, Settings } from '../../shared/types';
import { logEvent, now } from '../db';
import { redact } from '../redact';
import { getProvider, PROVIDER_IDS } from '../providers';
import { ProviderError, type DiscoveredModel } from '../providers/types';

export function matchRule(rules: ModelRule[], provider: ProviderId, id: string): ModelRule | null {
  // Bei OpenRouter gilt die strengste Regel, damit Spezialmodelle (Guard, Mini) nicht über Sammelmuster hochrutschen.
  const hits = rules.filter((r) => { try { return r.provider === provider && new RegExp(r.pattern, 'i').test(id); } catch { return false; } });
  if (!hits.length) return null;
  if (provider !== 'openrouter') return hits[0];
  return hits.find((r) => r.quality <= 3) ?? hits[0];
}

/** Entscheidet, ob ein gefundenes Modell als kostenlos gilt, und begründet es. */
export function judgeFree(provider: ProviderId, m: DiscoveredModel, rule: ModelRule | null): { free: boolean; reason: string } {
  switch (provider) {
    case 'openrouter': return m.priceZero && m.id.endsWith(':free') ? { free: true, reason: 'Preis 0 laut OpenRouter-API' } : { free: false, reason: 'Preis nicht 0' };
    case 'gemini': return rule ? { free: true, reason: 'Free Tier laut Preisseite (Regel)' } : { free: false, reason: 'Nicht in der Free-Tier-Liste' };
    case 'groq': return rule ? { free: true, reason: 'Gratis-Plan (von dir bestätigt)' } : { free: false, reason: 'Kein Textmodell für Agenten' };
    case 'workersai': return rule?.neuronsOut ? { free: true, reason: 'Im Neuronen-Tageskontingent' } : { free: false, reason: 'Neuronen-Verbrauch unbekannt oder nur bezahlt' };
  }
}

export async function refreshModels(env: Env, settings: Settings, only?: ProviderId) {
  const report: Record<string, string> = {};
  for (const id of PROVIDER_IDS) {
    if (only && id !== only) continue;
    const p = getProvider(env, id);
    if (!p.configured()) { await setState(env, id, 'missing', 'Kein Schlüssel hinterlegt'); report[id] = 'fehlt'; continue; }
    try {
      const found = await p.listModels();
      const t = now();
      const stmts = found.map((m) => {
        const rule = matchRule(settings.rules, id, m.id);
        const { free, reason } = judgeFree(id, m, rule);
        return env.DB.prepare(`INSERT INTO models (provider,id,label,context,max_output,free,free_reason,quality,speed,neurons_in,neurons_out,tpm,seen_at)
          VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(provider,id) DO UPDATE SET label=excluded.label, context=excluded.context, max_output=excluded.max_output,
          free=excluded.free, free_reason=excluded.free_reason, quality=excluded.quality, speed=excluded.speed, neurons_in=excluded.neurons_in,
          neurons_out=excluded.neurons_out, tpm=COALESCE(models.tpm, excluded.tpm), seen_at=excluded.seen_at`)
          .bind(id, m.id, m.label, m.context, m.maxOutput, free ? 1 : 0, reason, rule?.quality ?? 0, rule?.speed ?? 0, rule?.neuronsIn ?? 0, rule?.neuronsOut ?? 0, rule?.tpm ?? null, t);
      });
      for (let i = 0; i < stmts.length; i += 50) await env.DB.batch(stmts.slice(i, i + 50));
      // Nicht mehr gelistete Modelle verschwinden sofort aus der Auswahl.
      await env.DB.prepare('DELETE FROM models WHERE provider = ? AND seen_at < ?').bind(id, t).run();
      const free = found.filter((m) => judgeFree(id, m, matchRule(settings.rules, id, m.id)).free).length;
      await setState(env, id, 'ok', `${free} kostenlose von ${found.length} Modellen`);
      report[id] = `${free} kostenlos`;
    } catch (e) {
      const msg = redact(String((e as Error).message ?? e)).slice(0, 300);
      await setState(env, id, e instanceof ProviderError && e.kind === 'auth' ? 'auth' : 'error', msg);
      await logEvent(env, 'error', `Modelle von ${id} konnten nicht geladen werden: ${msg}`);
      report[id] = msg;
    }
  }
  return report;
}

export async function setState(env: Env, id: ProviderId, status: string, message: string, cooldown = 0) {
  await env.DB.prepare(`INSERT INTO provider_state (provider,status,message,cooldown_until,checked_at) VALUES (?,?,?,?,?)
    ON CONFLICT(provider) DO UPDATE SET status=excluded.status, message=excluded.message, cooldown_until=excluded.cooldown_until, checked_at=excluded.checked_at`)
    .bind(id, status, message, cooldown, now()).run();
}
export const listModels = async (env: Env) => (await env.DB.prepare('SELECT * FROM models ORDER BY free DESC, quality DESC, provider, id').all<ModelRow>()).results;
