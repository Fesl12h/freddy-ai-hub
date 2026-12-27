CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL, updated_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS projects (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, slug TEXT NOT NULL UNIQUE, description TEXT NOT NULL,
  type TEXT NOT NULL DEFAULT 'app', status TEXT NOT NULL DEFAULT 'active', phase INTEGER NOT NULL DEFAULT 1,
  fix_round INTEGER NOT NULL DEFAULT 0, round INTEGER NOT NULL DEFAULT 1, pause_reason TEXT, preview_token TEXT NOT NULL UNIQUE,
  commit_sha TEXT, commit_url TEXT, published_url TEXT, publish_state TEXT NOT NULL DEFAULT 'none',
  summary TEXT, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS tasks (
  id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE, seq INTEGER NOT NULL,
  kind TEXT NOT NULL, agent TEXT NOT NULL, title TEXT NOT NULL, description TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'queued', priority INTEGER NOT NULL DEFAULT 50, depends_on TEXT NOT NULL DEFAULT '[]',
  payload TEXT NOT NULL DEFAULT '{}', result TEXT, error TEXT, attempts INTEGER NOT NULL DEFAULT 0,
  max_attempts INTEGER NOT NULL DEFAULT 3, not_before INTEGER NOT NULL DEFAULT 0, lease_until INTEGER NOT NULL DEFAULT 0,
  provider TEXT, model TEXT, created_at INTEGER NOT NULL, started_at INTEGER, finished_at INTEGER
);
CREATE INDEX IF NOT EXISTS idx_tasks_ready ON tasks(status, not_before, priority);
CREATE INDEX IF NOT EXISTS idx_tasks_project ON tasks(project_id, seq);
CREATE TABLE IF NOT EXISTS files (
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE, path TEXT NOT NULL, content TEXT NOT NULL,
  encoding TEXT NOT NULL DEFAULT 'utf8', size INTEGER NOT NULL, origin TEXT NOT NULL DEFAULT 'agent',
  updated_by TEXT NOT NULL, updated_at INTEGER NOT NULL, PRIMARY KEY (project_id, path)
);
CREATE TABLE IF NOT EXISTS file_history (
  id INTEGER PRIMARY KEY AUTOINCREMENT, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE, path TEXT NOT NULL,
  action TEXT NOT NULL, agent TEXT NOT NULL, task_id TEXT, content TEXT, size INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_history ON file_history(project_id, id);
CREATE TABLE IF NOT EXISTS memory (
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE, kind TEXT NOT NULL, content TEXT NOT NULL,
  agent TEXT NOT NULL, updated_at INTEGER NOT NULL, PRIMARY KEY (project_id, kind)
);
CREATE TABLE IF NOT EXISTS runs (
  id INTEGER PRIMARY KEY AUTOINCREMENT, project_id TEXT, task_id TEXT, agent TEXT NOT NULL, provider TEXT NOT NULL, model TEXT NOT NULL,
  status TEXT NOT NULL, tokens_in INTEGER NOT NULL DEFAULT 0, tokens_out INTEGER NOT NULL DEFAULT 0, measured INTEGER NOT NULL DEFAULT 0,
  ms INTEGER NOT NULL DEFAULT 0, excerpt TEXT, error TEXT, created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_runs_agent ON runs(agent, id);
CREATE INDEX IF NOT EXISTS idx_runs_model ON runs(provider, model, id);
CREATE TABLE IF NOT EXISTS events (
  id INTEGER PRIMARY KEY AUTOINCREMENT, project_id TEXT, task_id TEXT, agent TEXT, level TEXT NOT NULL, message TEXT NOT NULL, created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_events_project ON events(project_id, id);
CREATE TABLE IF NOT EXISTS test_runs (
  id INTEGER PRIMARY KEY AUTOINCREMENT, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE, task_id TEXT, run_no INTEGER NOT NULL,
  suite TEXT NOT NULL, name TEXT NOT NULL, status TEXT NOT NULL, severity TEXT NOT NULL DEFAULT 'normal', detail TEXT, created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_tests ON test_runs(project_id, run_no);
CREATE TABLE IF NOT EXISTS models (
  provider TEXT NOT NULL, id TEXT NOT NULL, label TEXT NOT NULL, context INTEGER NOT NULL, max_output INTEGER NOT NULL,
  free INTEGER NOT NULL DEFAULT 0, free_reason TEXT NOT NULL DEFAULT '', quality REAL NOT NULL, speed REAL NOT NULL,
  neurons_in REAL NOT NULL DEFAULT 0, neurons_out REAL NOT NULL DEFAULT 0, tpm INTEGER, enabled INTEGER NOT NULL DEFAULT 1,
  cooldown_until INTEGER NOT NULL DEFAULT 0, cooldown_reason TEXT, seen_at INTEGER NOT NULL, PRIMARY KEY (provider, id)
);
CREATE TABLE IF NOT EXISTS provider_state (
  provider TEXT PRIMARY KEY, status TEXT NOT NULL DEFAULT 'unknown', message TEXT, cooldown_until INTEGER NOT NULL DEFAULT 0,
  quota TEXT, checked_at INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS usage_daily (
  day TEXT NOT NULL, provider TEXT NOT NULL, model TEXT NOT NULL, requests INTEGER NOT NULL DEFAULT 0, errors INTEGER NOT NULL DEFAULT 0,
  in_measured INTEGER NOT NULL DEFAULT 0, out_measured INTEGER NOT NULL DEFAULT 0, in_estimated INTEGER NOT NULL DEFAULT 0,
  out_estimated INTEGER NOT NULL DEFAULT 0, neurons_estimated REAL NOT NULL DEFAULT 0, PRIMARY KEY (day, provider, model)
);
CREATE TABLE IF NOT EXISTS approvals (
  id TEXT PRIMARY KEY, project_id TEXT, kind TEXT NOT NULL, title TEXT NOT NULL, detail TEXT NOT NULL, payload TEXT NOT NULL DEFAULT '{}',
  status TEXT NOT NULL DEFAULT 'pending', created_at INTEGER NOT NULL, decided_at INTEGER
);
CREATE TABLE IF NOT EXISTS rate_events (key TEXT NOT NULL, created_at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS idx_rate ON rate_events(key, created_at);
CREATE TABLE IF NOT EXISTS llm_cache (key TEXT PRIMARY KEY, provider TEXT NOT NULL, model TEXT NOT NULL, text TEXT NOT NULL, created_at INTEGER NOT NULL);
