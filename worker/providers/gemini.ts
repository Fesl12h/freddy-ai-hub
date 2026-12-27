import { hasKey, type Env } from '../env';
import { ProviderError, type Provider } from './types';
import { durationMs, nextPacificMidnight, readSse } from './sse';

const BASE = 'https://generativelanguage.googleapis.com/v1beta';

export function geminiError(status: number, body: any): ProviderError {
  const e = Array.isArray(body) ? body[0]?.error : body?.error;
  const msg = String(e?.message ?? `HTTP ${status}`).slice(0, 400);
  const details: any[] = e?.details ?? [];
  if (status === 429) {
    const violations = details.flatMap((d) => d.violations ?? []);
    if (/limit:\s*0\b/.test(msg) || violations.some((v) => String(v.quotaValue) === '0')) return new ProviderError('not_free', 'Für dieses Modell gibt es kein kostenloses Kontingent.');
    if (violations.some((v) => /PerDay/i.test(v.quotaId ?? ''))) return new ProviderError('daily', 'Gemini-Tageslimit erreicht.', nextPacificMidnight());
    const wait = durationMs(details.find((d) => d.retryDelay)?.retryDelay) ?? 60_000;
    return new ProviderError('rate', 'Gemini-Minutenlimit erreicht.', Date.now() + wait + 1000);
  }
  if (status === 401 || status === 403 || /API key/i.test(msg)) return new ProviderError('auth', `Gemini lehnt den Schlüssel ab: ${msg}`);
  if (status === 404) return new ProviderError('gone', msg);
  if (status === 400 && /token/i.test(msg)) return new ProviderError('too_large', msg);
  return new ProviderError('server', `Gemini ${status}: ${msg}`);
}

export function gemini(env: Env): Provider {
  const headers = () => ({ 'content-type': 'application/json', 'x-goog-api-key': env.GEMINI_API_KEY!.trim() });
  return {
    configured: () => hasKey(env.GEMINI_API_KEY),
    async listModels() {
      const out = [];
      let page = '';
      for (let i = 0; i < 5; i++) {
        const r = await fetch(`${BASE}/models?pageSize=1000${page ? `&pageToken=${encodeURIComponent(page)}` : ''}`, { headers: headers() });
        const j: any = await r.json().catch(() => ({}));
        if (!r.ok) throw geminiError(r.status, j);
        for (const m of j.models ?? []) {
          if (!m.supportedGenerationMethods?.includes('generateContent')) continue;
          out.push({ id: String(m.name).replace(/^models\//, ''), label: m.displayName ?? m.name, context: m.inputTokenLimit ?? 32_000, maxOutput: m.outputTokenLimit ?? 8192 });
        }
        if (!(page = j.nextPageToken ?? '')) break;
      }
      return out;
    },
    async chat(req, signal) {
      const r = await fetch(`${BASE}/models/${encodeURIComponent(req.model)}:streamGenerateContent?alt=sse`, {
        method: 'POST', headers: headers(), signal,
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: req.system }] },
          contents: [{ role: 'user', parts: [{ text: req.user }] }],
          generationConfig: { maxOutputTokens: req.maxOutput, temperature: req.temperature, ...(req.json ? { responseMimeType: 'application/json' } : {}) },
        }),
      });
      if (!r.ok) throw geminiError(r.status, await r.json().catch(() => ({})));
      let text = '', reason = '', usage: any = null, blocked = '';
      await readSse(r, (j) => {
        if (j.error) throw geminiError(j.error.code ?? 500, j);
        const c = j.candidates?.[0];
        for (const p of c?.content?.parts ?? []) if (p.text && !p.thought) text += p.text;
        if (c?.finishReason) reason = c.finishReason;
        if (j.usageMetadata) usage = j.usageMetadata;
        if (j.promptFeedback?.blockReason) blocked = j.promptFeedback.blockReason;
      });
      if (!text) throw new ProviderError('blocked', `Gemini lieferte keinen Text (${blocked || reason || 'unbekannt'}).`);
      return {
        text, truncated: reason === 'MAX_TOKENS', tokensIn: usage?.promptTokenCount ?? null,
        tokensOut: usage ? (usage.candidatesTokenCount ?? 0) + (usage.thoughtsTokenCount ?? 0) : null,
      };
    },
  };
}
