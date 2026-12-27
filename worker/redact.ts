/** Muster echter Zugangsdaten. Genutzt für Protokoll-Bereinigung und als Sperre vor jedem Commit. */
export const SECRET_PATTERNS: [string, RegExp][] = [
  ['Google-API-Schlüssel', /AIza[0-9A-Za-z_-]{30,}/g],
  ['Google-Auth-Schlüssel', /\bAQ\.[0-9A-Za-z_-]{30,}/g],
  ['Groq-Schlüssel', /gsk_[0-9A-Za-z]{30,}/g],
  ['OpenRouter-Schlüssel', /sk-or-[0-9A-Za-z-]{20,}/g],
  ['OpenAI-/Anthropic-Schlüssel', /sk-(?:ant-|proj-)?[0-9A-Za-z_-]{32,}/g],
  ['GitHub-Token', /(?:gh[pousr]_[0-9A-Za-z]{30,}|github_pat_[0-9A-Za-z_]{40,})/g],
  ['AWS-Schlüssel', /AKIA[0-9A-Z]{16}/g],
  ['Privater Schlüssel', /-----BEGIN [A-Z ]*PRIVATE KEY-----/g],
];
export function redact(text: string): string {
  let out = text;
  for (const [, re] of SECRET_PATTERNS) out = out.replace(re, '[entfernt]');
  return out
    .replace(/(authorization|x-goog-api-key|api[_-]?key|password|token)(["']?\s*[:=]\s*["']?)(?:Bearer\s+)?[^\s"',;&]{6,}/gi, '$1$2[entfernt]')
    .replace(/([?&]key=)[^&\s]+/gi, '$1[entfernt]');
}
export function findSecrets(text: string): string[] {
  return SECRET_PATTERNS.filter(([, re]) => { re.lastIndex = 0; const hit = re.test(text); re.lastIndex = 0; return hit; }).map(([n]) => n);
}
