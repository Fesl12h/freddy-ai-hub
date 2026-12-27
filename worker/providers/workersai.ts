import type { Env } from '../env';
import { ProviderError, type Provider } from './types';
import { nextUtcMidnight } from './sse';

export function workersai(env: Env): Provider {
  return {
    configured: () => !!env.AI,
    async listModels() {
      const list = await env.AI!.models({ task: 'Text Generation', per_page: 200, hide_experimental: true } as AiModelsSearchParams);
      return list.map((m) => {
        const ctx = Number(m.properties?.find((p) => p.property_id === 'context_window')?.value) || 8192;
        return { id: m.name, label: m.name.replace(/^@cf\//, ''), context: ctx, maxOutput: Math.min(8192, Math.floor(ctx / 2)) };
      });
    },
    async chat(req) {
      let r: any;
      try {
        r = await env.AI!.run(req.model as keyof AiModels, {
          messages: [{ role: 'system', content: req.system }, { role: 'user', content: req.user }], max_tokens: req.maxOutput, temperature: req.temperature,
        } as never);
      } catch (e) {
        const msg = String((e as Error)?.message ?? e);
        if (/neuron|daily|4006/i.test(msg)) throw new ProviderError('daily', 'Workers-AI-Tageskontingent verbraucht.', nextUtcMidnight());
        if (/429|3040|capacity/i.test(msg)) throw new ProviderError('rate', `Workers AI ausgelastet: ${msg}`, Date.now() + 60_000);
        if (/5007|no such model/i.test(msg)) throw new ProviderError('gone', msg);
        throw new ProviderError('server', `Workers AI: ${msg}`);
      }
      const choice = r?.choices?.[0];
      const text: string = choice?.message?.content ?? (typeof r?.response === 'string' ? r.response : r?.response ? JSON.stringify(r.response) : '');
      if (!text) throw new ProviderError('blocked', 'Workers AI lieferte keinen Text.');
      const out = r?.usage?.completion_tokens ?? null;
      return { text, truncated: choice?.finish_reason === 'length' || (out !== null && out >= req.maxOutput), tokensIn: r?.usage?.prompt_tokens ?? null, tokensOut: out };
    },
  };
}
