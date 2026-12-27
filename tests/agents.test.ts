import { describe, expect, it } from 'vitest';
import type { FileRow } from '../shared/types';
import { applyOps, extractJson, parseFileOps } from '../worker/agents/parse';
import { checkPath, mayWritePath } from '../worker/agents/definitions';
import { findSecrets, redact } from '../worker/redact';
import { staticTests } from '../worker/qa/static';
import { cdnPackages, securityTests, verifyFindings } from '../worker/qa/audit';

const f = (path: string, content: string): FileRow => ({ project_id: 'p', path, content, encoding: 'utf8', size: content.length, origin: 'agent', updated_by: 'developer', updated_at: 0 });
const HTML = '<!doctype html><html lang="de"><head><meta name="viewport" content="width=device-width"><link rel="stylesheet" href="css/a.css"></head><body><button id="go">Los</button><script type="module" src="js/app.js"></script></body></html>';
const good = [f('index.html', HTML), f('css/a.css', 'body{color:red}'), f('js/app.js', "import { x } from './x.js';\ndocument.getElementById('go').addEventListener('click', () => x());"), f('js/x.js', 'export function x(){ return 1 }')];
const fails = (files: FileRow[]) => staticTests(files).filter((t) => t.status === 'failed').map((t) => t.name);

describe('Antworten der Modelle lesen', () => {
  it('JSON mit Zäunen und Komma am Ende', () => expect(extractJson('Hier:\n```json\n{"a":[1,2,],}\n```')).toEqual({ a: [1, 2] }));
  it('JSON-Fehler werden gemeldet', () => expect(() => extractJson('nichts')).toThrow());
  it('Dateien, Änderungen, Löschen', () => {
    const { ops, complete } = parseFileOps('<<<FILE ./a.js>>>\n```js\nlet a = 1;\n```\n<<<END>>>\n<<<EDIT b.css>>>\n<<<SUCHE>>>\nrot\n<<<ERSETZE>>>\nblau\n<<<END>>>\n<<<DELETE c.js>>>');
    expect(complete).toBe(true);
    expect(ops).toEqual([{ op: 'write', path: 'a.js', content: 'let a = 1;\n' }, { op: 'edit', path: 'b.css', search: 'rot', replace: 'blau' }, { op: 'delete', path: 'c.js' }]);
  });
  it('erkennt abgeschnittene Antworten und behält fertige Dateien', () => { const r = parseFileOps('<<<FILE a.js>>>\n1\n<<<END>>>\n<<<FILE b.js>>>\nabc'); expect(r.complete).toBe(false); expect(r.ops).toHaveLength(1); });
  it('Ersatztext mit $-Zeichen bleibt wörtlich', () => expect(applyOps('developer', new Map([['a.js', 'x=1;']]), [{ op: 'edit', path: 'a.js', search: '1', replace: "$&$'" }]).changed.get('a.js')).toBe("x=$&$';"));
  it('verweigert mehrdeutige Änderungen', () => expect(applyOps('developer', new Map([['a.js', 'x x']]), [{ op: 'edit', path: 'a.js', search: 'x', replace: 'y' }]).problems[0]).toMatch(/nicht eindeutig/));
});
describe('Rechte und Pfade', () => {
  it.each(['../a.js', '/etc/passwd.txt', '.github/workflows/x.json', 'a//b.js', 'a/.env.json', 'x.exe', 'a b.js'])('sperrt %s', (p) => expect(checkPath(p)).toBeTruthy());
  it('Prüfer dürfen nichts schreiben, der Designer kein JavaScript', () => { expect(mayWritePath('tester', 'a.js')).toBe(false); expect(mayWritePath('auditor', 'a.css')).toBe(false); expect(mayWritePath('designer', 'a.js')).toBe(false); expect(mayWritePath('designer', 'a.css')).toBe(true); });
});
describe('Automatische Codeprüfung', () => {
  it('lässt eine saubere App durch', () => expect(fails(good)).toEqual([]));
  it('findet Syntaxfehler mit Zeile', () => { const t = staticTests([...good.slice(0, 3), f('js/x.js', 'export function x(){\n return (1 }')]).find((x) => x.name.includes('Syntax'))!; expect(t.severity).toBe('blocker'); expect(t.detail).toMatch(/js\/x\.js – Zeile 2/); });
  it('findet fehlende Dateien', () => expect(fails(good.slice(0, 3))).toContain('Alle verknüpften Dateien vorhanden'));
  it('findet falsche Importnamen', () => expect(fails([...good.slice(0, 3), f('js/x.js', 'export const y = 1')])).toContain('Importe passen zu den Exporten'));
  it('findet unbekannte Elemente, Dialoge, Lücken, fremde Server, absolute Pfade', () => {
    const r = fails([good[0], good[1], good[3], f('js/app.js', "import {x} from './x.js'; alert('hi'); document.querySelector('#weg').remove();\n// ... Rest bleibt gleich\nimport 'https://evil.example/x.js'; import '/abs.js';")]);
    for (const n of ['Angesprochene Elemente existieren', 'Keine Browser-Dialoge', 'Keine Lücken oder Platzhalter im Code', 'Fremdcode nur von jsDelivr mit fester Version', 'Nur relative Pfade']) expect(r).toContain(n);
  });
  it('kennt importmaps', () => {
    const html = HTML.replace('</head>', '<script type="importmap">{"imports":{"three":"https://cdn.jsdelivr.net/npm/three@0.180.0/build/three.module.js","three/addons/":"https://cdn.jsdelivr.net/npm/three@0.180.0/examples/jsm/"}}</script></head>');
    const files = [f('index.html', html), good[1], good[3], f('js/app.js', "import * as T from 'three'; import {O} from 'three/addons/controls/O.js'; import {x} from './x.js'; x(T,O);")];
    expect(fails(files)).toEqual([]); expect(cdnPackages(files)).toEqual([{ name: 'three', version: '0.180.0' }]);
    expect(fails([...good.slice(0, 2), good[3], f('js/app.js', "import 'three'")])).toContain('Alle verknüpften Dateien vorhanden');
  });
});
describe('Sicherheitsprüfung', () => {
  it('findet eval, Schlüssel und Tracker', () => {
    const r = securityTests([f('a.js', "eval('1'); new Function('x'); el.innerHTML = `<b>${name}</b>`; const k='AIza" + 'a'.repeat(35) + "';"), f('index.html', '<script src="https://www.googletagmanager.com/x"></script>')]).filter((t) => t.status === 'failed').map((t) => t.name);
    expect(r).toEqual(['Keine Zugangsdaten im Code', 'Keine Ausführung von Text als Code', 'Keine Tracker', 'Dynamisches innerHTML']);
  });
  it('wertet KI-Funde ohne echten Beleg nur als Hinweis', () => {
    const r = verifyFindings('x', [{ title: 'echt', severity: 'blocker', file: 'js/x.js', quote: 'export function x()' }, { title: 'erfunden', severity: 'blocker', file: 'js/x.js', quote: 'deleteEverything()' }], good);
    expect(r.map((t) => t.severity)).toEqual(['blocker', 'normal']);
  });
  it('bereinigt Protokolle', () => { const s = redact('Authorization: Bearer abcdef123456 key=AIza' + 'b'.repeat(35) + ' gsk_' + 'c'.repeat(40)); expect(s).not.toMatch(/abcdef123456|AIzab|gsk_c/); expect(findSecrets('x="AQ.' + 'd'.repeat(50) + '"')).toEqual(['Google-Auth-Schlüssel']); expect(findSecrets('ghp_' + 'a'.repeat(36))).toEqual(['GitHub-Token']); });
});
