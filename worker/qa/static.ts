import { parse } from 'acorn';
import type { FileRow, TestResult } from '../../shared/types';

export const CDN = 'https://cdn.jsdelivr.net/npm/';
const ok = (suite: string, name: string, detail?: string): TestResult => ({ suite, name, status: 'passed', severity: 'info', detail });
const bad = (suite: string, name: string, detail: string, severity: TestResult['severity'] = 'blocker'): TestResult => ({ suite, name, status: 'failed', severity, detail });

export function resolvePath(from: string, ref: string): string | null {
  const clean = ref.split(/[?#]/)[0];
  if (!clean) return null;
  if (clean.startsWith('/')) return null;
  const parts = from.split('/').slice(0, -1);
  for (const p of clean.split('/')) { if (p === '..') { if (!parts.length) return null; parts.pop(); } else if (p !== '.' && p !== '') parts.push(p); }
  return parts.join('/');
}
const isExternal = (u: string) => /^(https?:)?\/\//i.test(u);
const skip = (u: string) => !u || u.startsWith('#') || /^(data|blob|mailto|tel|javascript):/i.test(u) || u.includes('${') || u.includes('{{');

export function attr(tag: string, name: string): string | null {
  const m = tag.match(new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i'));
  return m ? (m[1] ?? m[2] ?? m[3]) : null;
}
export interface Script { path: string; code: string; module: boolean }
export function collectScripts(files: FileRow[]): Script[] {
  const out: Script[] = [];
  for (const f of files) {
    if (f.encoding !== 'utf8') continue;
    if (/\.m?js$/i.test(f.path)) out.push({ path: f.path, code: f.content, module: true });
    if (/\.html$/i.test(f.path)) for (const m of f.content.replace(/<!--[\s\S]*?-->/g, '').matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)) {
      const type = attr(` ${m[1]}`, 'type') ?? '';
      if (attr(` ${m[1]}`, 'src') || !m[2].trim() || !/^(|module|text\/javascript|application\/javascript)$/.test(type)) continue;
      out.push({ path: `${f.path} (eingebettetes Skript)`, code: m[2], module: type === 'module' });
    }
  }
  return out;
}

/** Läuft einfach über den Syntaxbaum. Genügt für Importe und Aufrufe und spart eine Abhängigkeit. */
export function walk(node: any, visit: (n: any) => void) {
  if (!node || typeof node !== 'object') return;
  if (Array.isArray(node)) { for (const n of node) walk(n, visit); return; }
  if (typeof node.type === 'string') visit(node);
  for (const k in node) if (k !== 'type' && k !== 'loc' && typeof node[k] === 'object') walk(node[k], visit);
}
export function parseScript(s: Script): { ast: any } | { error: string } {
  for (const sourceType of s.module ? (['module', 'script'] as const) : (['script'] as const)) {
    try { return { ast: parse(s.code, { ecmaVersion: 'latest', sourceType, allowHashBang: true }) }; }
    catch (e: any) { if (sourceType === 'script' || !s.module || /^\s*(import|export)\b/m.test(s.code)) return { error: `Zeile ${e.loc?.line ?? '?'}: ${e.message}` }; }
  }
  return { error: 'nicht lesbar' };
}

export function staticTests(files: FileRow[]): TestResult[] {
  const S = 'Codeprüfung';
  const out: TestResult[] = [];
  const paths = new Set(files.map((f) => f.path));
  const text = files.filter((f) => f.encoding === 'utf8');
  const index = text.find((f) => f.path === 'index.html');
  if (!index) return [bad(S, 'Einstiegsseite vorhanden', 'index.html fehlt.')];
  out.push(ok(S, 'Einstiegsseite vorhanden'));

  const missing: string[] = [], unpinned: string[] = [], absolute: string[] = [];
  const check = (from: string, ref: string) => {
    if (skip(ref)) return;
    if (isExternal(ref)) { if (!ref.startsWith(CDN) || !/\/npm\/(?:@[^/]+\/)?[^@/]+@\d+\.\d+\.\d+/.test(ref)) unpinned.push(`${ref} (${from})`); return; }
    if (ref.startsWith('/')) { absolute.push(`${ref} (${from})`); return; }
    const t = resolvePath(from, ref);
    if (t === null || (!paths.has(t) && !paths.has(`${t.replace(/\/$/, '')}/index.html`) && t !== '')) missing.push(`${ref} (${from})`);
  };

  const bare = new Set<string>();
  for (const f of text) {
    if (/\.html$/i.test(f.path)) {
      const html = f.content.replace(/<!--[\s\S]*?-->/g, '');
      for (const m of html.matchAll(/<(script|link|img|source|audio|video|iframe|a)\b[^>]*>/gi)) {
        const ref = attr(m[0], 'src') ?? attr(m[0], 'href');
        if (!ref) continue;
        if (m[1].toLowerCase() === 'a' && isExternal(ref)) continue;
        if (m[1].toLowerCase() === 'link' && /preconnect|dns-prefetch|canonical/.test(attr(m[0], 'rel') ?? '')) continue;
        check(f.path, ref);
      }
      const map = html.match(/<script[^>]*type=["']?importmap["']?[^>]*>([\s\S]*?)<\/script>/i);
      if (map) try { for (const [k, v] of Object.entries(JSON.parse(map[1]).imports ?? {})) { bare.add(k); if (!String(v).endsWith('/')) check(f.path, String(v)); else if (isExternal(String(v))) check(f.path, String(v)); } }
      catch { out.push(bad(S, 'Importmap lesbar', `${f.path}: importmap ist kein gültiges JSON.`)); }
    }
    if (/\.css$/i.test(f.path)) for (const m of f.content.matchAll(/url\(\s*["']?([^"')]+)["']?\s*\)|@import\s+["']([^"']+)["']/g)) check(f.path, m[1] ?? m[2]);
    if (/\.(json|webmanifest)$/i.test(f.path)) try { JSON.parse(f.content); } catch (e) { out.push(bad(S, `JSON gültig: ${f.path}`, String((e as Error).message))); }
  }

  const syntax: string[] = [], dialogs: string[] = [], ids: string[] = [], exportsOf = new Map<string, Set<string>>(), wanted: { from: string; target: string; names: string[] }[] = [];
  const all = text.map((f) => f.content).join('\n');
  const scripts = collectScripts(files);
  for (const s of scripts) {
    const r = parseScript(s);
    if ('error' in r) { syntax.push(`${s.path} – ${r.error}`); continue; }
    const file = s.path.replace(/ \(.*/, ''), names = new Set<string>();
    let star = false;
    walk(r.ast, (n) => {
      const src = (n.type === 'ImportDeclaration' || n.type === 'ExportNamedDeclaration' || n.type === 'ExportAllDeclaration' || n.type === 'ImportExpression') && n.source?.type === 'Literal' ? String(n.source.value) : null;
      if (src !== null) {
        if (/^\.{0,2}\//.test(src) || isExternal(src)) check(file, src);
        else if (![...bare].some((b) => b === src || (b.endsWith('/') && src.startsWith(b)))) missing.push(`Paket "${src}" ohne importmap (${file})`);
        const target = src.startsWith('.') ? resolvePath(file, src) : null;
        if (target && n.type === 'ImportDeclaration') wanted.push({ from: file, target, names: n.specifiers.filter((x: any) => x.type !== 'ImportNamespaceSpecifier').map((x: any) => x.type === 'ImportDefaultSpecifier' ? 'default' : x.imported.name ?? x.imported.value) });
      }
      if (n.type === 'ExportAllDeclaration' && !n.exported) star = true;
      if (n.type === 'ExportDefaultDeclaration') names.add('default');
      if (n.type === 'ExportNamedDeclaration') {
        for (const x of n.specifiers ?? []) names.add(x.exported.name ?? x.exported.value);
        if (n.declaration?.id) names.add(n.declaration.id.name);
        for (const d of n.declaration?.declarations ?? []) walk(d.id, (i) => { if (i.type === 'Identifier') names.add(i.name); });
      }
      if (n.type === 'CallExpression') {
        const c = n.callee, prop = c.type === 'MemberExpression' ? c.property?.name : c.name, a = n.arguments[0];
        if (/^(alert|confirm|prompt)$/.test(prop ?? '') && (c.type === 'Identifier' || c.object?.name === 'window')) dialogs.push(`${prop}() in ${s.path}`);
        const id = a?.type === 'Literal' && typeof a.value === 'string' ? (prop === 'getElementById' ? a.value : prop === 'querySelector' ? a.value.match(/^#([\w-]+)$/)?.[1] : undefined) : undefined;
        if (id && !new RegExp(`id\\s*[=:]\\s*["'\`]?${id.replace(/[-$]/g, '\\$&')}\\b|["'\`]${id.replace(/[-$]/g, '\\$&')}["'\`]\\s*[,)]`).test(all.replace(new RegExp(`(getElementById|querySelector)\\(["'\`]#?${id}["'\`]\\)`, 'g'), ''))) ids.push(`#${id} (${s.path})`);
      }
    });
    if (!star && s.path === file) exportsOf.set(file, names);
  }
  const badImports = wanted.flatMap((w) => { const e = exportsOf.get(w.target); return e ? w.names.filter((n) => !e.has(n)).map((n) => `"${n}" aus ${w.target} (${w.from})`) : []; });

  const group = (name: string, list: string[], severity: TestResult['severity'] = 'blocker') => out.push(list.length ? bad(S, name, [...new Set(list)].slice(0, 12).join('\n'), severity) : ok(S, name));
  if (scripts.length) group('JavaScript ohne Syntaxfehler', syntax);
  group('Alle verknüpften Dateien vorhanden', missing);
  group('Importe passen zu den Exporten', badImports);
  group('Nur relative Pfade', absolute);
  group('Fremdcode nur von jsDelivr mit fester Version', unpinned);
  group('Angesprochene Elemente existieren', ids, 'normal');
  group('Keine Browser-Dialoge', dialogs, 'normal');
  const gaps = text.flatMap((f) => [...f.content.matchAll(/^.*(?:\/\/|\/\*|<!--)\s*(?:\.\.\.|…|TODO|FIXME|Rest (?:bleibt|wie)|hier (?:kommt|folgt)|existing code|unverändert).*$/gim)].map((m) => `${f.path}: ${m[0].trim().slice(0, 100)}`));
  group('Keine Lücken oder Platzhalter im Code', gaps);
  out.push(/<meta[^>]+name=["']?viewport/i.test(index.content) ? ok('Mobil', 'Viewport für iPhone gesetzt') : bad('Mobil', 'Viewport für iPhone gesetzt', 'In index.html fehlt <meta name="viewport" …>.'));
  const hover = text.some((f) => /onmouseover|onmouseenter|["']mouse(over|enter)["']/.test(f.content)) && !text.some((f) => /pointer(down|up|move)|touchstart|["']click["']|onclick/.test(f.content));
  out.push(hover ? bad('Mobil', 'Bedienung ohne Hover', 'Es gibt nur Maus-Hover-Ereignisse.') : ok('Mobil', 'Bedienung ohne Hover'));
  const total = files.reduce((n, f) => n + f.size, 0);
  out.push(total > 5_000_000 ? bad('Leistung', 'Größe unter 5 MB', `${(total / 1e6).toFixed(1)} MB`, 'normal') : ok('Leistung', 'Größe unter 5 MB', `${Math.max(1, Math.round(total / 1000))} KB`));
  return out;
}
