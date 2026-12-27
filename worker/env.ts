import type { Conductor } from './engine/conductor';
/** Kurze Füllwerte ("leer", "-") aus dem Einrichtungsformular zählen nicht als Schlüssel. */
export const hasKey = (v: string | undefined): v is string => (v?.trim().length ?? 0) >= 20;

export interface Env {
  DB: D1Database; ASSETS: Fetcher; CONDUCTOR: DurableObjectNamespace<Conductor>;
  AI?: Ai; BROWSER?: BrowserRun;
  APP_PASSWORD?: string; GEMINI_API_KEY?: string; GROQ_API_KEY?: string; OPENROUTER_API_KEY?: string; GITHUB_TOKEN?: string;
}
