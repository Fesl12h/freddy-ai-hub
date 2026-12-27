import { describe, expect, it } from 'vitest';
import type { ModelRow } from '../shared/types';
import { DEFAULTS } from '../worker/settings';
import { costBlock, fitOutput, rank, type Facts } from '../worker/router/select';
import { judgeFree, matchRule } from '../worker/router/catalog';
import { geminiError } from '../worker/providers/gemini';
import { durationMs, nextPacificMidnight, nextUtcMidnight } from '../worker/providers/sse';
import { ProviderError } from '../worker/providers/types';

const m = (o: Partial<ModelRow>): ModelRow => ({ provider: 'gemini', id: 'gemini-3.8-flash', label: '', context: 1_000_000, max_output: 65_000, free: 1, free_reason: '', quality: 9, speed: 7, neurons_in: 0, neurons_out: 0, tpm: null, enabled: 1, cooldown_until: 0, cooldown_reason: null, seen_at: 0, ...o });
const S = { ...DEFAULTS, providers: { gemini: { enabled: true, freeConfirmed: true }, groq: { enabled: true, freeConfirmed: true }, openrouter: { enabled: true, freeConfirmed: true }, workersai: { enabled: true, freeConfirmed: true } } };
const T = Date.UTC(2026, 11, 27, 12);
const F: Facts = { now: T, configured: { gemini: true, groq: true, openrouter: true, workersai: true }, providerCooldown: {}, success: {}, quotaLeft: {}, neuronsUsed: 0 };
const N = { route: 'code' as const, tokensIn: 3000, wantOut: 32_000, minOut: 4000 };
const G = m({}), O = m({ provider: 'openrouter', id: 'z-ai/glm-5.3:free', quality: 8 }), Q = m({ provider: 'groq', id: 'openai/gpt-oss-120b', quality: 7, speed: 10, tpm: 8000 }), W = m({ provider: 'workersai', id: '@cf/zai-org/glm-4.7-flash', quality: 6, neurons_in: 5500, neurons_out: 36_400, max_output: 8192 });

describe('Kostenwächter', () => {
  it('sperrt alles ohne bestätigten Gratis-Tarif', () => expect(costBlock(G, DEFAULTS, 0, 0)).toMatch(/nicht bestätigt/));
  it('sperrt nicht kostenlose Modelle immer', () => expect(costBlock(m({ free: 0 }), S, 0, 0)).toMatch(/Nicht kostenlos/));
  it('sperrt OpenRouter ohne :free', () => expect(costBlock(m({ provider: 'openrouter', id: 'x/y' }), S, 0, 0)).toBeTruthy());
  it('hält das Neuronen-Budget ein', () => { expect(costBlock(W, S, 300, 8800)).toMatch(/Budget/); expect(costBlock(W, S, 300, 8000)).toBeNull(); });
  it('stuft OpenRouter-Modelle nur bei Preis 0 als frei ein', () => {
    expect(judgeFree('openrouter', { id: 'a:free', label: '', context: 1, maxOutput: 1, priceZero: false }, null).free).toBe(false);
    expect(judgeFree('openrouter', { id: 'a:free', label: '', context: 1, maxOutput: 1, priceZero: true }, null).free).toBe(true);
  });
  it('kennt nur Gemini-Modelle aus der Free-Tier-Liste', () => {
    const r = DEFAULTS.rules;
    expect(matchRule(r, 'gemini', 'gemini-3.8-flash')?.quality).toBe(9);
    expect(matchRule(r, 'gemini', 'gemini-3.1-pro-preview')).toBeNull();
    expect(matchRule(r, 'gemini', 'gemini-3-pro-image')).toBeNull();
    expect(matchRule(r, 'openrouter', 'liquid/lfm-3-1.7b:free')?.quality).toBe(2);
    expect(matchRule(r, 'openrouter', 'google/gemma-4-31b-it:free')?.quality).toBe(6);
    expect(matchRule(r, 'openrouter', 'nvidia/nemotron-3-ultra-550b-a55b:free')?.quality).toBe(8);
    expect(matchRule(r, 'workersai', '@cf/zai-org/glm-5.3')).toBeNull();
  });
});
describe('Model Router', () => {
  it('nimmt das beste Modell zuerst', () => expect(rank([W, Q, O, G], S, N, F).list.map((c) => c.model.provider)).toEqual(['gemini', 'openrouter', 'groq', 'workersai']));
  it('weicht bei Limit aus und nennt den nächsten Zeitpunkt', () => {
    const r = rank([m({ cooldown_until: T + 5000 }), O], S, N, F);
    expect(r.list[0].model.provider).toBe('openrouter'); expect(r.retryAt).toBe(T + 5000);
  });
  it('meldet leere Liste mit Wartezeit, wenn alles gesperrt ist', () => { const r = rank([G, O], S, N, { ...F, providerCooldown: { gemini: T + 9000, openrouter: T + 4000 } }); expect(r.list).toHaveLength(0); expect(r.retryAt).toBe(T + 4000); });
  it('beachtet Groq-Token pro Minute', () => { expect(fitOutput(Q, N)).toBe(4800); expect(fitOutput(Q, { ...N, tokensIn: 6000 })).toBe(0); });
  it('achtet auf Vorrang und Ausschluss', () => {
    const pinned = { ...S, routes: { ...S.routes, code: { ...S.routes.code, pinned: 'groq|openai/gpt-oss-120b' } } };
    expect(rank([G, Q], pinned, N, F).list[0].model.provider).toBe('groq');
    expect(rank([G, Q], S, N, F, new Set(['gemini|gemini-3.8-flash'])).list[0].model.provider).toBe('groq');
  });
  it('senkt unzuverlässige Modelle ab', () => expect(rank([G, O], S, N, { ...F, success: { 'gemini|gemini-3.8-flash': 0 } }).list[0].model.provider).toBe('openrouter'));
});
describe('Anbieterfehler', () => {
  const e = (msg: string, details: unknown[] = []) => geminiError(429, { error: { message: msg, details } });
  it('erkennt Tages-, Minuten- und Null-Kontingent bei Gemini', () => {
    expect(e('x', [{ violations: [{ quotaId: 'GenerateRequestsPerDayPerProjectPerModel-FreeTier', quotaValue: '20' }] }]).kind).toBe('daily');
    expect(e('Quota exceeded, limit: 0, model: x').kind).toBe('not_free');
    const r = e('x', [{ retryDelay: '12s' }]); expect(r).toBeInstanceOf(ProviderError); expect(r.kind).toBe('rate'); expect(r.retryAt - Date.now()).toBeGreaterThan(11_000);
  });
  it('liest Zeitangaben', () => { expect(durationMs('2m59.56s')).toBeCloseTo(179_560); expect(durationMs('7.66s')).toBeCloseTo(7660); expect(durationMs('250ms')).toBe(250); expect(durationMs('2')).toBe(2000); expect(durationMs(null)).toBeNull(); });
  it('berechnet Rücksetzzeiten', () => { expect(nextUtcMidnight(T)).toBe(Date.UTC(2026, 11, 28)); expect(nextPacificMidnight(T)).toBe(Date.UTC(2026, 11, 28, 8, 1)); });
});
