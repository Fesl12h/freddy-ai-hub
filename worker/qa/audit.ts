import type { FileRow, TestResult } from '../../shared/types';
import { findSecrets } from '../redact';
import { collectScripts, parseScript, walk } from './static';

const S = 'Sicherheit';
const res = (name: string, list: string[], severity: TestResult['severity'] = 'blocker'): TestResult =>
  list.length ? { suite: S, name, status: 'failed', severity, detail: [...new Set(list)].slice(0, 12).join('\n') } : { suite: S, name, status: 'passed', severity: 'info' };

export function securityTests(files: FileRow[]): TestResult[] {
  const text = files.filter((f) => f.encoding === 'utf8');
  const secrets = text.flatMap((f) => findSecrets(f.content).map((n) => `${n} in ${f.path}`));
  const evals: string[] = [], html: string[] = [], hosts = new Set<string>();
  for (const s of collectScripts(files)) {
    const r = parseScript(s);
    if ('error' in r) continue;
    const at = (n: any) => `${s.path}, Zeile ${s.code.slice(0, n.start).split('\n').length}`;
    walk(r.ast, (n) => {
      if (n.type === 'CallExpression') {
        const c = n.callee, name = c.name ?? c.property?.name;
        if (c.type === 'Identifier' && name === 'eval') evals.push(`eval in ${at(n)}`);
        if (c.type === 'MemberExpression' && c.object?.name === 'document' && /^write(ln)?$/.test(name)) evals.push(`document.write in ${at(n)}`);
        if (/^set(Timeout|Interval)$/.test(name ?? '') && n.arguments[0]?.type === 'Literal') evals.push(`${name} mit Text in ${at(n)}`);
        if (name === 'insertAdjacentHTML' && dynamic(n.arguments[1])) html.push(at(n));
      }
      if (n.type === 'NewExpression' && n.callee.name === 'Function') evals.push(`new Function in ${at(n)}`);
      if (n.type === 'AssignmentExpression' && /^(innerHTML|outerHTML)$/.test(n.left.property?.name ?? '') && dynamic(n.right)) html.push(at(n));
      if (n.type === 'Literal' && typeof n.value === 'string') { const m = n.value.match(/^(?:https?|wss?):\/\/([^/]+)/); if (m && !/(^|\.)(w3\.org|jsdelivr\.net)$/.test(m[1])) hosts.add(m[1]); }
    });
  }
  const http = text.flatMap((f) => [...f.content.matchAll(/(?:src|href|url\(|import)\s*[=(]?\s*["']?(http:\/\/(?!www\.w3\.org)[^"')\s]+)/gi)].map((m) => `${m[1]} (${f.path})`));
  const track = text.flatMap((f) => [...f.content.matchAll(/google-analytics|googletagmanager|connect\.facebook|hotjar|doubleclick|segment\.com|mixpanel/gi)].map((m) => `${m[0]} (${f.path})`));
  return [
    res('Keine Zugangsdaten im Code', secrets), res('Keine Ausführung von Text als Code', evals), res('Keine unverschlüsselten Verbindungen', http), res('Keine Tracker', track),
    // Ein Hinweis, kein Beweis: ob der Wert aus Nutzereingaben stammt, muss die Durchsicht klären.
    res('Dynamisches innerHTML', html, 'normal'), res('Verbindungen zu fremden Servern', [...hosts], 'normal'),
  ];
}
const dynamic = (n: any) => !!n && !(n.type === 'Literal' || (n.type === 'TemplateLiteral' && !n.expressions.length));

export function cdnPackages(files: FileRow[]): { name: string; version: string }[] {
  const m = new Map<string, { name: string; version: string }>();
  for (const f of files) if (f.encoding === 'utf8') for (const x of f.content.matchAll(/cdn\.jsdelivr\.net\/npm\/((?:@[\w.-]+\/)?[\w.-]+)@(\d+\.\d+\.\d+[\w.-]*)/g)) m.set(`${x[1]}@${x[2]}`, { name: x[1], version: x[2] });
  return [...m.values()].slice(0, 15);
}
/** Fragt die offene Schwachstellen-Datenbank OSV (osv.dev) für jedes eingebundene Paket ab. */
export async function dependencyTests(files: FileRow[]): Promise<TestResult[]> {
  const pkgs = cdnPackages(files);
  if (!pkgs.length) return [{ suite: S, name: 'Bekannte Lücken in Paketen (OSV)', status: 'passed', severity: 'info', detail: 'Keine externen Pakete eingebunden.' }];
  return Promise.all(pkgs.map(async (p): Promise<TestResult> => {
    const name = `Paket ${p.name}@${p.version} (OSV)`;
    try {
      const r = await fetch('https://api.osv.dev/v1/query', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ package: { name: p.name, ecosystem: 'npm' }, version: p.version }), signal: AbortSignal.timeout(15_000) });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const v = ((await r.json()) as any).vulns ?? [];
      return v.length ? { suite: S, name, status: 'failed', severity: 'blocker', detail: v.slice(0, 5).map((x: any) => `${x.id}: ${x.summary ?? ''}`).join('\n') } : { suite: S, name, status: 'passed', severity: 'info' };
    } catch (e) { return { suite: S, name, status: 'skipped', severity: 'info', detail: `Nicht geprüft: OSV nicht erreichbar (${(e as Error).message}).` }; }
  }));
}

/** Funde einer KI zählen nur als Sperre, wenn das Zitat wirklich in der Datei steht. */
export function verifyFindings(suite: string, list: any[], files: FileRow[]): TestResult[] {
  const norm = (s: string) => s.replace(/\s+/g, ' ').trim();
  return (Array.isArray(list) ? list : []).slice(0, 8).filter((b) => b?.title).map((b) => {
    const f = files.find((x) => x.path === String(b.file ?? '').replace(/^\.?\//, ''));
    const quote = norm(String(b.quote ?? ''));
    const proven = !!f && quote.length >= 6 && norm(f.content).includes(quote);
    const sev = b.severity === 'blocker' && proven ? 'blocker' : b.severity === 'info' ? 'info' : 'normal';
    return { suite, name: String(b.title).slice(0, 160), status: 'failed', severity: sev, detail: [b.file, b.quote && `Beleg: ${String(b.quote).slice(0, 200)}`, !proven && 'Beleg im Code nicht gefunden, daher nur als Hinweis gewertet.', b.fix && `Vorschlag: ${String(b.fix).slice(0, 400)}`].filter(Boolean).join('\n') } as TestResult;
  });
}
