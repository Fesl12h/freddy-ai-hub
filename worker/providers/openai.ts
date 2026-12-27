import { hasKey, type Env } from '../env';
import { ProviderError, type ChatRequest, type ChatResult, type Provider } from './types';
import { durationMs, nextUtcMidnight, readSse } from './sse';

function toError(name: string, r: { status: number; headers: Headers }, body: any): ProviderError {
  const msg = String(body?.error?.message ?? body?.message ?? `HTTP ${r.status}`).slice(0, 400);
  const retry = durationMs(r.headers.get('retry-after'));
  if (r.status === 429) {
    if (/per[- ]day|daily|\bRPD\b|\bTPD\b/i.test(msg)) return new ProviderError('daily', `${name}: Tageslimit erreicht.`, retry ? Date.now() + retry + 1000 : nextUtcMidnight());
    return new ProviderError('rate', `${name}: Limit erreicht. ${msg}`, Date.now() + (retry ?? 60_000) + 1000);
  }
  if (r.status === 402) return new ProviderError('not_free', `${name} verlangt Guthaben: ${msg}`);
  if (r.status === 401 || r.status === 403) return new ProviderError('auth', `${name} lehnt den Zugriff ab: ${msg}`);
  if (r.status === 404) return new ProviderError('gone', msg);
  if (r.status === 413 || (r.status === 400 && /context|too (large|long)|max_tokens/i.test(msg))) return new ProviderError('too_large', msg);
  return new ProviderError('server', `${name} ${r.status}: ${msg}`);
}

async function chat(name: string, url: string, headers: Record<string, string>, req: ChatRequest, extra: object, signal: AbortSignal): Promise<ChatResult> {
  const r = await fetch(url, {
    method: 'POST', signal, headers: { 'content-type': 'application/json', ...headers },
    body: JSON.stringify({
      model: req.model, temperature: req.temperature, stream: true, stream_options: { include_usage: true },
      messages: [{ role: 'system', content: req.system }, { role: 'user', content: req.user }], ...extra,
    }),
  });
  if (!r.ok) throw toError(name, r, await r.json().catch(() => ({})));
  let text = '', reason = '', usage: any = null;
  await readSse(r, (j) => {
    if (j.error) throw toError(name, { status: Number(j.error.code) || 500, headers: r.headers }, j);
    text += j.choices?.[0]?.delta?.content ?? '';
    reason = j.choices?.[0]?.finish_reason ?? reason;
    usage = j.usage ?? j.x_groq?.usage ?? usage;
  });
  if (!text.trim()) throw new ProviderError('blocked', `${name} lieferte keinen Text (${reason || 'unbekannt'}).`);
  const h = (k: string) => { const v = r.headers.get(k); return v && Number.isFinite(Number(v)) ? Number(v) : undefined; };
  return {
    text, truncated: reason === 'length', tokensIn: usage?.prompt_tokens ?? null, tokensOut: usage?.completion_tokens ?? null,
    quota: { requestsLimit: h('x-ratelimit-limit-requests'), requestsRemaining: h('x-ratelimit-remaining-requests'), tokensPerMinute: h('x-ratelimit-limit-tokens') },
  };
}

export function groq(env: Env): Provider {
  const base = 'https://api.groq.com/openai/v1';
  const auth = () => ({ authorization: `Bearer ${env.GROQ_API_KEY?.trim()}` });
  return {
    configured: () => hasKey(env.GROQ_API_KEY),
    async listModels() {
      const r = await fetch(`${base}/models`, { headers: auth() });
      const j: any = await r.json().catch(() => ({}));
      if (!r.ok) throw toError('Groq', r, j);
      return (j.data ?? []).filter((m: any) => m.active !== false)
        .map((m: any) => ({ id: m.id, label: m.id, context: m.context_window ?? 8192, maxOutput: m.max_completion_tokens ?? 8192 }));
    },
    chat: (req, signal) => chat('Groq', `${base}/chat/completions`, auth(), req,
      { max_completion_tokens: req.maxOutput, ...(req.json ? { response_format: { type: 'json_object' } } : {}) }, signal),
  };
}

export const isZero = (v: unknown) => v !== null && v !== undefined && v !== '' && Number(v) === 0;

export function openrouter(env: Env): Provider {
  const base = 'https://openrouter.ai/api/v1';
  const auth = () => ({ authorization: `Bearer ${env.OPENROUTER_API_KEY?.trim()}`, 'x-title': 'FREDDY AI HUB' });
  return {
    configured: () => hasKey(env.OPENROUTER_API_KEY),
    async listModels() {
      const r = await fetch(`${base}/models`, { headers: auth() });
      const j: any = await r.json().catch(() => ({}));
      if (!r.ok) throw toError('OpenRouter', r, j);
      return (j.data ?? [])
        // "~…-latest" sind wechselnde Alias-Namen. Wir nehmen nur die festen Modelle.
        .filter((m: any) => m.id.endsWith(':free') && !m.id.startsWith('~') && (m.architecture?.output_modalities ?? ['text']).includes('text'))
        .map((m: any) => ({
          id: m.id, label: m.name ?? m.id, context: m.context_length ?? 8192, maxOutput: m.top_provider?.max_completion_tokens ?? 8192,
          priceZero: 'prompt' in (m.pricing ?? {}) && 'completion' in m.pricing && Object.values(m.pricing).every((v) => typeof v === 'object' ? false : isZero(v)),
        }));
    },
    chat: (req, signal) => chat('OpenRouter', `${base}/chat/completions`, auth(), req,
      // max_price 0: OpenRouter führt die Anfrage nicht aus, wenn sie etwas kosten würde.
      { max_tokens: req.maxOutput, provider: { max_price: { prompt: 0, completion: 0 } } }, signal),
    async quota() {
      const r = await fetch(`${base}/key`, { headers: auth() });
      if (!r.ok) return null;
      const f = ((await r.json()) as any)?.data?.free_model_daily_requests;
      return f ? { label: 'Gratis-Anfragen heute', used: f.used, limit: f.limit, remaining: f.remaining, source: 'gemessen', resets_at: nextUtcMidnight() } : null;
    },
  };
}
