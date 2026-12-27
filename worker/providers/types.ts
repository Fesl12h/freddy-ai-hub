import type { Quota } from '../../shared/types';
export interface ChatRequest { model: string; system: string; user: string; maxOutput: number; json: boolean; temperature: number }
export interface ChatResult { text: string; tokensIn: number | null; tokensOut: number | null; truncated: boolean; quota?: ModelQuota }
export interface ModelQuota { requestsLimit?: number; requestsRemaining?: number; tokensPerMinute?: number }
export interface DiscoveredModel { id: string; label: string; context: number; maxOutput: number; priceZero?: boolean }
export type ErrorKind = 'rate' | 'daily' | 'not_free' | 'auth' | 'gone' | 'too_large' | 'server' | 'blocked';

/** Einheitlicher Fehler aller Anbieter. retryAt: frühester sinnvoller neuer Versuch. */
export class ProviderError extends Error {
  constructor(public kind: ErrorKind, message: string, public retryAt = 0) { super(message); }
}
export interface Provider {
  configured(): boolean;
  listModels(): Promise<DiscoveredModel[]>;
  chat(req: ChatRequest, signal: AbortSignal): Promise<ChatResult>;
  quota?(): Promise<Quota | null>;
}
