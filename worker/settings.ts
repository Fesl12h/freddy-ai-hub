import type { Env } from './env';
import type { ModelRule, Settings } from '../shared/types';
import { now, parseJson } from './db';

/**
 * Bewertungsregeln statt fester Modellnamen. Die echten Namen kommen aus den Modell-APIs der Anbieter;
 * eine Regel sagt nur, welche Namensfamilie genutzt werden darf und wie gut sie ist.
 * Ein Modell ohne passende Regel wird NICHT benutzt (Ausnahme: OpenRouter, dort ist der Preis per API prüfbar).
 * Gemini-Muster: Preisseite, Spalte "Free Tier". Neuronen: Workers-AI-Preisseite. Stand 27.12.2026.
 */
export const DEFAULT_RULES: ModelRule[] = [
  { provider: 'gemini', pattern: '^gemini-[\\d.]+-flash$', quality: 9, speed: 7 },
  { provider: 'gemini', pattern: '^gemini-2\\.5-pro$', quality: 8, speed: 4 },
  { provider: 'gemini', pattern: '^gemini-[\\d.]+-flash-lite$', quality: 6, speed: 9 },
  { provider: 'gemini', pattern: '^gemma-4', quality: 5, speed: 5 },
  { provider: 'groq', pattern: 'gpt-oss-120b$', quality: 7, speed: 10, tpm: 8000 },
  { provider: 'groq', pattern: '^qwen/qwen3', quality: 7, speed: 9, tpm: 8000 },
  { provider: 'groq', pattern: 'gpt-oss-20b$', quality: 5, speed: 10, tpm: 8000 },
  { provider: 'openrouter', pattern: '(glm-[5-9]|intellect-\\d|flint|nemotron-[\\d.]+-ultra|qwen.*coder|deepseek|kimi|gpt-oss-120b)', quality: 8, speed: 5 },
  { provider: 'openrouter', pattern: '(toolcall|guard|safety|embed|-vl|omni|[-:](1|2|3|4|7|8)(\\.\\d)?b)', quality: 2, speed: 6 },
  { provider: 'openrouter', pattern: ':free$', quality: 6, speed: 5 },
  { provider: 'workersai', pattern: 'gpt-oss-120b$', quality: 6, speed: 6, neuronsIn: 31818, neuronsOut: 68182 },
  { provider: 'workersai', pattern: 'glm-4\\.7-flash$', quality: 6, speed: 6, neuronsIn: 5500, neuronsOut: 36400 },
  { provider: 'workersai', pattern: 'gemma-4-26b-a4b-it$', quality: 5, speed: 6, neuronsIn: 9091, neuronsOut: 27273 },
  { provider: 'workersai', pattern: 'gpt-oss-20b$', quality: 5, speed: 7, neuronsIn: 18182, neuronsOut: 27273 },
  { provider: 'workersai', pattern: 'qwen3-30b-a3b-fp8$', quality: 5, speed: 7, neuronsIn: 4625, neuronsOut: 30475 },
];

export const DEFAULTS: Settings = {
  providers: {
    gemini: { enabled: true, freeConfirmed: false },
    groq: { enabled: true, freeConfirmed: false },
    openrouter: { enabled: true, freeConfirmed: true },
    workersai: { enabled: true, freeConfirmed: false },
  },
  routes: {
    plan: { order: ['gemini', 'openrouter', 'groq', 'workersai'], pinned: null },
    design: { order: ['gemini', 'openrouter', 'groq', 'workersai'], pinned: null },
    code: { order: ['gemini', 'openrouter', 'groq', 'workersai'], pinned: null },
    review: { order: ['groq', 'openrouter', 'gemini', 'workersai'], pinned: null },
  },
  rules: DEFAULT_RULES,
  neuronBudget: 9000,
  maxFixRounds: 3,
  github: { repo: '', branch: 'main', pagesRepo: '' },
  origin: '',
};

export async function getSettings(env: Env): Promise<Settings> {
  const row = await env.DB.prepare("SELECT value FROM settings WHERE key = 'main'").first<{ value: string }>();
  const s = parseJson<Partial<Settings>>(row?.value, {});
  return { ...DEFAULTS, ...s, providers: { ...DEFAULTS.providers, ...s.providers }, routes: { ...DEFAULTS.routes, ...s.routes }, github: { ...DEFAULTS.github, ...s.github } };
}
export async function saveSettings(env: Env, patch: Partial<Settings>) {
  const next = { ...(await getSettings(env)), ...patch };
  await env.DB.prepare("INSERT INTO settings VALUES ('main', ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at")
    .bind(JSON.stringify(next), now()).run();
  return next;
}
