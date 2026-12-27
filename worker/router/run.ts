import type { Env } from '../env';
import type { AgentId, ModelRow, ProviderId, RouteId, Settings } from '../../shared/types';
import { logEvent, now, parseJson } from '../db';
import { redact } from '../redact';
import { getProvider, PROVIDER_IDS } from '../providers';
import { ProviderError, type ChatResult, type ModelQuota } from '../providers/types';
import { listModels, refreshModels, setState } from './catalog';
import { costBlock, modelKey, rank, type Facts } from './select';

export interface ModelRequest {
  projectId: string; taskId: string; agent: AgentId; route: RouteId; system: string; user: string;
  wantOut: number; minOut: number; json?: boolean; temperature?: number; avoid?: string[]; useCache?: boolean;
}
export interface ModelAnswer { text: string; provider: ProviderId; model: string; truncated: boolean; cached: boolean }

/** Kein kostenloses Modell verfügbar. until = null: ohne Eingriff des Nutzers geht es nicht weiter. */
export class NoFreeModel extends Error { constructor(public until: number | null, message: string) { super(message); } }

const MAX_MODELS_PER_CALL = 4;
const CALL_LIMIT_MS = 6 * 60_000;
/** Grobe Schätzung für Deutsch und Code. Bewusst eher zu hoch. */
export const estimateTokens = (s: string) => Math.ceil(s.length / 3.2);
export const today = (t = Date.now()) => new Date(t).toISOString().slice(0, 10);

export async function loadFacts(env: Env): Promise<Facts> {
  const [states, runs, neurons] = await env.DB.batch<any>([
    env.DB.prepare('SELECT * FROM provider_state'),
    env.DB.prepare("SELECT provider, model, AVG(status = 'ok') AS s FROM (SELECT provider, model, status FROM runs ORDER BY id DESC LIMIT 120) GROUP BY provider, model"),
    env.DB.prepare("SELECT COALESCE(SUM(neurons_estimated), 0) AS n FROM usage_daily WHERE day = ? AND provider = 'workersai'").bind(today()),
  ]);
  const f: Facts = { now: now(), configured: {} as Facts['configured'], providerCooldown: {}, success: {}, quotaLeft: {}, neuronsUsed: neurons.results[0]?.n ?? 0 };
  for (const id of PROVIDER_IDS) f.configured[id] = getProvider(env, id).configured();
  for (const s of states.results) {
    f.providerCooldown[s.provider as ProviderId] = s.cooldown_until;
    for (const [m, q] of Object.entries(parseJson<{ models?: Record<string, ModelQuota> }>(s.quota, {}).models ?? {}))
      if (q.requestsLimit) f.quotaLeft[`${s.provider}|${m}`] = (q.requestsRemaining ?? 0) / q.requestsLimit;
  }
  for (const r of runs.results) f.success[`${r.provider}|${r.model}`] = r.s;
  return f;
}

async function hash(s: string) {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export async function askModel(env: Env, settings: Settings, req: ModelRequest): Promise<ModelAnswer> {
  const cacheKey = await hash(JSON.stringify([req.taskId, req.system, req.user]));
  if (req.useCache) {
    // Greift, wenn eine Aufgabe nach einer Unterbrechung neu startet: die bezahlte Wartezeit und das Kontingent sind nicht verloren.
    const hit = await env.DB.prepare('SELECT * FROM llm_cache WHERE key = ?').bind(cacheKey).first<{ provider: ProviderId; model: string; text: string }>();
    if (hit) return { ...hit, truncated: false, cached: true };
  }
  let models = await listModels(env);
  if (!models.length || Math.min(...models.map((m) => m.seen_at)) < now() - 12 * 3600_000) {
    await refreshModels(env, settings);
    models = await listModels(env);
  }
  const tokensIn = estimateTokens(req.system + req.user);
  const need = { route: req.route, tokensIn, wantOut: req.wantOut, minOut: req.minOut };
  const tried = new Set<string>();
  const errors: string[] = [];
  let avoid = new Set(req.avoid ?? []);
  let onlyLimits = true;

  for (let i = 0; i < MAX_MODELS_PER_CALL; i++) {
    const facts = await loadFacts(env);
    let { list, retryAt } = rank(models, settings, need, facts, new Set([...tried, ...avoid]));
    if (!list.length && avoid.size && !tried.size) { avoid = new Set(); ({ list, retryAt } = rank(models, settings, need, facts, tried)); }
    const pick = list[0];
    if (!pick) {
      if (errors.length && retryAt === null) throw new Error(errors.join(' · '));
      if (retryAt !== null) throw new NoFreeModel(retryAt, 'Alle passenden kostenlosen Modelle sind gerade ausgeschöpft.');
      throw new NoFreeModel(null, whyNothing(models, settings, facts, tokensIn));
    }
    tried.add(pick.key);
    const m = pick.model;
    // Letzte Prüfung unmittelbar vor dem Aufruf.
    const block = costBlock(m, settings, pick.neurons, facts.neuronsUsed);
    if (block) { errors.push(`${m.id}: ${block}`); continue; }

    const started = now();
    try {
      const res = await getProvider(env, m.provider).chat(
        { model: m.id, system: req.system, user: req.user, maxOutput: pick.maxOut, json: !!req.json, temperature: req.temperature ?? 0.4 }, AbortSignal.timeout(CALL_LIMIT_MS));
      const text = res.text.replace(/^\s*<think>[\s\S]*?<\/think>/, '').trim();
      await recordOk(env, req, m, res, text, tokensIn, now() - started);
      if (req.useCache && !res.truncated) await env.DB.prepare('INSERT OR REPLACE INTO llm_cache VALUES (?,?,?,?,?)').bind(cacheKey, m.provider, m.id, text, now()).run();
      return { text, provider: m.provider, model: m.id, truncated: res.truncated, cached: false };
    } catch (e) {
      const err = e instanceof ProviderError ? e : new ProviderError('server', String((e as Error)?.message ?? e));
      const msg = redact(err.message).slice(0, 400);
      errors.push(`${m.id}: ${msg}`);
      if (err.kind !== 'rate' && err.kind !== 'daily') onlyLimits = false;
      await recordError(env, req, m, err, msg, now() - started);
      models = await listModels(env);
    }
  }
  // Reine Limit-Treffer sind kein Fehler der Aufgabe: warten statt Versuche verbrauchen.
  if (onlyLimits) throw new NoFreeModel(rank(models, settings, need, await loadFacts(env)).retryAt ?? now() + 60_000, 'Kostenlose Limits erreicht.');
  throw new Error(`Modelle ohne Ergebnis: ${errors.join(' · ')}`);
}

function whyNothing(models: ModelRow[], s: Settings, f: Facts, tokensIn: number): string {
  const usable = PROVIDER_IDS.filter((p) => f.configured[p] && s.providers[p].enabled);
  if (!usable.some((p) => p !== 'workersai') && !s.providers.workersai.freeConfirmed) return 'Noch kein KI-Anbieter eingerichtet. Hinterlege einen Schlüssel und bestätige den Gratis-Tarif unter „Modelle“.';
  if (usable.every((p) => !s.providers[p].freeConfirmed)) return 'Bestätige unter „Modelle“ den Gratis-Tarif mindestens eines Anbieters.';
  if (!models.some((m) => m.free && m.enabled)) return 'Kein freigegebenes kostenloses Modell gefunden. Prüfe die Modellverwaltung.';
  return `Kein kostenloses Modell kann diese Aufgabe aufnehmen (etwa ${tokensIn} Token). Aktiviere ein Modell mit größerem Kontext.`;
}

async function recordOk(env: Env, req: ModelRequest, m: ModelRow, r: ChatResult, text: string, estIn: number, ms: number) {
  const measured = r.tokensIn !== null && r.tokensOut !== null;
  const tin = r.tokensIn ?? estIn, tout = r.tokensOut ?? estimateTokens(text);
  const neurons = (tin * m.neurons_in + tout * m.neurons_out) / 1e6;
  const t = now();
  const stmts = [
    env.DB.prepare('INSERT INTO runs (project_id,task_id,agent,provider,model,status,tokens_in,tokens_out,measured,ms,excerpt,created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)')
      .bind(req.projectId, req.taskId, req.agent, m.provider, m.id, 'ok', tin, tout, measured ? 1 : 0, ms, redact(text).slice(0, 600), t),
    usageStmt(env, m, { req: 1, err: 0, inM: measured ? tin : 0, outM: measured ? tout : 0, inE: measured ? 0 : tin, outE: measured ? 0 : tout, n: neurons }),
  ];
  if (r.quota?.tokensPerMinute) stmts.push(env.DB.prepare('UPDATE models SET tpm = ? WHERE provider = ? AND id = ?').bind(r.quota.tokensPerMinute, m.provider, m.id));
  await env.DB.batch(stmts);
  if (r.quota?.requestsLimit) {
    const row = await env.DB.prepare('SELECT quota FROM provider_state WHERE provider = ?').bind(m.provider).first<{ quota: string }>();
    const q = parseJson<{ models?: Record<string, ModelQuota & { at: number }> }>(row?.quota, {});
    q.models = { ...q.models, [m.id]: { ...r.quota, at: t } };
    await env.DB.prepare('UPDATE provider_state SET quota = ? WHERE provider = ?').bind(JSON.stringify(q), m.provider).run();
  }
}
const usageStmt = (env: Env, m: ModelRow, u: { req: number; err: number; inM: number; outM: number; inE: number; outE: number; n: number }) =>
  env.DB.prepare(`INSERT INTO usage_daily VALUES (?,?,?,?,?,?,?,?,?,?) ON CONFLICT(day,provider,model) DO UPDATE SET requests=requests+excluded.requests, errors=errors+excluded.errors,
    in_measured=in_measured+excluded.in_measured, out_measured=out_measured+excluded.out_measured, in_estimated=in_estimated+excluded.in_estimated,
    out_estimated=out_estimated+excluded.out_estimated, neurons_estimated=neurons_estimated+excluded.neurons_estimated`)
    .bind(today(), m.provider, m.id, u.req, u.err, u.inM, u.outM, u.inE, u.outE, u.n);

async function recordError(env: Env, req: ModelRequest, m: ModelRow, e: ProviderError, msg: string, ms: number) {
  const t = now();
  await env.DB.batch([
    env.DB.prepare('INSERT INTO runs (project_id,task_id,agent,provider,model,status,ms,error,created_at) VALUES (?,?,?,?,?,?,?,?,?)')
      .bind(req.projectId, req.taskId, req.agent, m.provider, m.id, e.kind, ms, msg, t),
    usageStmt(env, m, { req: 1, err: 1, inM: 0, outM: 0, inE: 0, outE: 0, n: 0 }),
  ]);
  const cool = (until: number) => env.DB.prepare('UPDATE models SET cooldown_until = ?, cooldown_reason = ? WHERE provider = ? AND id = ?').bind(until, msg, m.provider, m.id).run();
  switch (e.kind) {
    case 'rate': await cool(e.retryAt); break;
    case 'daily':
      // Bei OpenRouter und Workers AI gilt das Tageslimit für alle Modelle zusammen.
      if (m.provider === 'openrouter' || m.provider === 'workersai') await setState(env, m.provider, 'quota', msg, e.retryAt); else await cool(e.retryAt);
      break;
    case 'not_free': await cool(t + 7 * 86_400_000); break;
    case 'gone': await cool(t + 86_400_000); break;
    case 'auth': await setState(env, m.provider, 'auth', msg, t + 30 * 60_000); break;
    case 'server': await cool(t + 2 * 60_000); break;
    // too_large / blocked: nur für diese Aufgabe ein anderes Modell nehmen
  }
  await logEvent(env, 'warn', `${modelKey(m)}: ${msg}`, { project: req.projectId, task: req.taskId, agent: req.agent });
}
