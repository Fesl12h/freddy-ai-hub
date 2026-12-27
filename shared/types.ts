export type AgentId = 'manager' | 'developer' | 'designer' | 'game' | 'tester' | 'auditor';
export type ProviderId = 'gemini' | 'groq' | 'openrouter' | 'workersai';
export type TaskKind =
  | 'analyze' | 'plan' | 'game_design' | 'ui_design' | 'code' | 'fix'
  | 'test' | 'audit' | 'save' | 'finish' | 'publish' | 'verify_publish';
export type TaskStatus = 'queued' | 'running' | 'waiting' | 'done' | 'failed' | 'cancelled';
/** active: läuft · paused: von dir angehalten · blocked: braucht dich · done: fertig */
export type ProjectStatus = 'active' | 'paused' | 'blocked' | 'done';
export type AgentStatus = 'Wartend' | 'Analysiert' | 'In Bearbeitung' | 'Prüfung' | 'Fehler' | 'Abgeschlossen' | 'Pausiert';
export type RouteId = 'plan' | 'design' | 'code' | 'review';
export type TestStatus = 'passed' | 'failed' | 'skipped';

export const PHASES = [
  'Auftrag', 'Analyse', 'Planung', 'Entwicklung', 'Qualität', 'Korrektur', 'Audit', 'Speicherung', 'Deployment', 'Abschluss',
] as const;

export interface AgentInfo { id: AgentId; name: string; role: string; description: string; mayWrite: boolean; route: RouteId }

export interface Project {
  id: string; name: string; slug: string; description: string; type: string; status: ProjectStatus; phase: number;
  fix_round: number; round: number; pause_reason: string | null; preview_token: string; commit_sha: string | null; commit_url: string | null;
  published_url: string | null; publish_state: 'none' | 'requested' | 'publishing' | 'live' | 'unverified';
  summary: string | null; created_at: number; updated_at: number;
}
export interface Task {
  id: string; project_id: string; seq: number; kind: TaskKind; agent: AgentId; title: string; description: string; status: TaskStatus;
  priority: number; depends_on: string; payload: string; result: string | null; error: string | null; attempts: number; max_attempts: number;
  not_before: number; lease_until: number; provider: ProviderId | null; model: string | null; created_at: number; started_at: number | null; finished_at: number | null;
}
export interface FileRow { project_id: string; path: string; content: string; encoding: 'utf8' | 'base64'; size: number; origin: 'agent' | 'upload'; updated_by: string; updated_at: number }
export interface ModelRow {
  provider: ProviderId; id: string; label: string; context: number; max_output: number; free: number; free_reason: string; quality: number; speed: number;
  neurons_in: number; neurons_out: number; tpm: number | null; enabled: number; cooldown_until: number; cooldown_reason: string | null; seen_at: number;
}
export interface TestResult { suite: string; name: string; status: TestStatus; severity: 'blocker' | 'normal' | 'info'; detail?: string }
export interface Quota { label: string; used: number | null; limit: number | null; remaining: number | null; source: 'gemessen' | 'geschätzt' | 'unbekannt'; resets_at?: number }
export interface ProviderSetting { enabled: boolean; freeConfirmed: boolean }
export interface ModelRule { provider: ProviderId; pattern: string; quality: number; speed: number; tpm?: number; neuronsIn?: number; neuronsOut?: number }
export interface Settings {
  providers: Record<ProviderId, ProviderSetting>;
  routes: Record<RouteId, { order: ProviderId[]; pinned: string | null }>;
  rules: ModelRule[];
  neuronBudget: number;
  maxFixRounds: number;
  github: { repo: string; branch: string; pagesRepo: string };
  origin: string;
}
export interface Approval { id: string; project_id: string | null; kind: 'publish' | 'delete_project' | 'change_access'; title: string; detail: string; payload: string; status: string; created_at: number }
