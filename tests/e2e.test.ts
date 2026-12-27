import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { defaultAnswer, World } from './world';

const w = new World();
beforeAll(async () => { w.repos = { 'fred/speicher': { commits: [] }, 'fred/live': { commits: [] } }; await w.start(); });
afterAll(() => w.stop());
const detail = (id: string) => w.api('GET', `/projects/${id}`);
const create = async (description = 'Baue mir einen einfachen Zähler mit Plus-Knopf.') => (await w.api('POST', '/projects', { description })).id as string;
let first = '';

describe('Anmeldung', () => {
  it('sperrt alles ohne Sitzung', async () => { for (const p of ['/overview', '/projects', '/settings', '/usage']) expect((await w.req('GET', `/api${p}`)).status).toBe(401); });
  it('lehnt falsches Passwort und fremde Herkunft ab', async () => {
    expect((await w.req('POST', '/api/login', { password: 'falsch' })).status).toBe(401);
    expect((await w.req('POST', '/api/login', { password: 'ein-langes-passwort' }, { 'x-freddy': '' })).status).toBe(403);
    expect((await w.req('POST', '/api/login', { password: 'ein-langes-passwort' }, { origin: 'https://boese.example' })).status).toBe(403);
  });
  it('meldet an und setzt ein geschütztes Cookie', async () => { const r = await w.login(); expect(r.status).toBe(200); expect(r.headers.get('set-cookie')).toMatch(/HttpOnly.*SameSite=Strict|SameSite=Strict.*HttpOnly/i); expect((await w.req('GET', '/api/overview')).status).toBe(200); });
  it('erkennt gefälschte Sitzungen', async () => { expect((await w.req('GET', '/api/overview', undefined, { cookie: `${w.cookie.slice(0, -4)}0000` })).status).toBe(401); });
  it('gibt nie Schlüssel heraus', async () => { for (const p of ['/settings', '/models', '/overview', '/usage']) expect(JSON.stringify(await w.api('GET', p))).not.toMatch(/AIza|sk-or-|ghp_|ein-langes/); });
});

describe('Kostenwächter im Betrieb', () => {
  it('listet kostenpflichtige Modelle nicht als frei', async () => {
    await w.api('POST', '/models/refresh');
    const { models } = await w.api('GET', '/models');
    expect(models.filter((m: any) => m.free).map((m: any) => m.id).sort()).toEqual(['gemini-3.8-flash', 'z-ai/glm-5.3:free']);
  });
  it('nutzt Gemini erst nach deiner Bestätigung des Gratis-Tarifs', async () => {
    const before = w.calls.length, id = await create();
    await w.until(() => detail(id), (d) => d.project.phase >= 4);
    expect(w.calls.slice(before).filter((c) => c.model).every((c) => c.model === 'z-ai/glm-5.3:free')).toBe(true);
    await w.until(() => detail(id), (d) => d.project.status === 'done');
    await w.api('POST', '/providers/gemini', { freeConfirmed: true });
  });
});

describe('Vom Auftrag bis zur Veröffentlichung', () => {
  it('verbindet GitHub erst nach Freigabe', async () => {
    const a = await w.api('POST', '/approvals', { kind: 'change_access', repo: 'fred/speicher', branch: 'main', pagesRepo: 'fred/live' });
    expect((await w.api('GET', '/settings')).github.repo).toBe('');
    await w.api('POST', `/approvals/${a.id}`, { approve: true });
    expect((await w.api('GET', '/settings')).github.repo).toBe('fred/speicher');
    await expect(w.api('POST', '/approvals', { kind: 'change_access', repo: 'fred/live', pagesRepo: 'fred/live' })).rejects.toThrow(/getrennte/);
    await expect(w.api('POST', '/approvals', { kind: 'change_access', repo: 'fremd/repo' })).rejects.toThrow(/404/);
  });
  it('durchläuft alle Phasen, findet den eingebauten Fehler und behebt ihn', async () => {
    first = await create();
    const d = await w.until(() => detail(first), (x) => x.project.status === 'done');
    expect(d.tasks.map((t: any) => `${t.kind}:${t.status}`)).toEqual(['analyze:done', 'plan:done', 'ui_design:done', 'code:done', 'test:done', 'fix:done', 'test:done', 'audit:done', 'save:done', 'finish:done']);
    expect(d.project.name).toBe('Zähler');
    expect(d.tests.some((t: any) => t.name.includes('Syntax') && t.status === 'failed')).toBe(true);
    expect(d.tests.find((t: any) => t.suite === 'Regression').status).toBe('passed');
    // Ohne Browser-Anbindung wird ehrlich "nicht ausgeführt" gemeldet.
    expect(d.tests.find((t: any) => t.suite === 'Browser').status).toBe('skipped');
    expect(d.project.summary).toMatch(/Nicht geprüft/);
    const tree = w.repos['fred/speicher'].commits.at(-1)!.tree;
    expect(Object.keys(tree).filter((p) => p.startsWith('projekte/'))).toHaveLength(3);
    expect(tree[`projekte/${d.project.slug}/js/app.js`]).toContain('+ 1; });');
    expect(w.calls.filter((c) => c.model).some((c) => c.model === 'gemini-3.8-flash')).toBe(true);
  });
  it('veröffentlicht nur nach Freigabe und prüft die Adresse', async () => {
    expect(w.repos['fred/live'].commits).toHaveLength(0);
    const a = (await detail(first)).approvals[0];
    expect(a.kind).toBe('publish');
    w.livePages = true;
    await w.api('POST', `/approvals/${a.id}`, { approve: true });
    const d = await w.until(() => detail(first), (x) => x.tasks.some((t: any) => t.kind === 'verify_publish'));
    expect(d.project.publish_state).toBe('publishing');
    expect(Object.keys(w.repos['fred/live'].commits.at(-1)!.tree)).toContain(`${d.project.slug}/index.html`);
    await (await w.db()).prepare("UPDATE tasks SET not_before = 0 WHERE kind = 'verify_publish'").run();
    await w.api('POST', '/models/refresh');
    const live = await w.until(() => detail(first), (x) => x.project.publish_state === 'live');
    expect(live.project.published_url).toBe(`https://fred.github.io/live/${d.project.slug}/`);
    await expect(w.api('POST', `/approvals/${a.id}`, { approve: true })).rejects.toThrow(/nicht mehr offen/);
  });
  it('setzt Änderungswünsche um und prüft erneut', async () => {
    await w.api('POST', `/projects/${first}/change`, { text: 'Mach die Schrift rot.' });
    const d = await w.until(() => detail(first), (x) => x.project.status === 'done' && x.project.round === 2);
    expect(d.files.map((f: any) => f.path)).toContain('css/neu.css');
    expect((await w.api('GET', `/projects/${first}/history`)).some((h: any) => h.path === 'css/neu.css' && h.action === 'neu')).toBe(true);
  });
  it('nimmt Gerätetests an und schickt Fehler zurück', async () => {
    const report = { v: 1, width: 390, height: 700, errors: ['ReferenceError: x'], loadErrors: 1, empty: false, overflow: 0, small: [], fps: 60, tapped: [], breaking: [] };
    const { tests } = await w.api('POST', `/projects/${first}/device-test`, { report });
    expect(tests.find((t: any) => t.name === 'Startet ohne Fehler').status).toBe('failed');
    await expect(w.api('POST', `/projects/${first}/device-test`, { report: { v: 2 } })).rejects.toThrow();
    w.answer = (p, s) => (p.includes('DEINE AUFGABE: Fehler beheben') ? '<<<FILE css/fix.css>>>\na{}\n<<<END>>>' : defaultAnswer(p));
    await w.api('POST', `/projects/${first}/fix-device`);
    await w.until(() => detail(first), (x) => x.project.status === 'done' && x.project.round === 3);
    w.answer = defaultAnswer;
  });
});

describe('Vorschau', () => {
  it('läuft abgeschottet und ohne Zugriff auf andere Dateien', async () => {
    const t = (await detail(first)).project.preview_token;
    const r = await w.req('GET', `/p/${t}/`), html = await r.text();
    expect(r.headers.get('content-security-policy')).toMatch(/^sandbox allow-scripts/); expect(r.headers.get('content-security-policy')).not.toContain('allow-same-origin');
    expect(html).toContain('id="plus"'); expect(html).not.toContain('freddy-report');
    expect(await (await w.req('GET', `/p/${t}/?freddytest=1`)).text()).toContain('freddy-report');
    expect((await w.req('GET', `/p/${t}/../../api/settings`, undefined, { cookie: '' })).status).toBe(401);
    expect((await w.req('GET', `/p/${'0'.repeat(40)}/`)).status).toBe(404);
  });
});

describe('Störungen', () => {
  it('weicht bei Gemini-Ausfall auf OpenRouter aus, ohne Endlosschleife', async () => {
    w.geminiMode = 'down'; const before = w.calls.length, id = await create();
    await w.until(() => detail(id), (d) => d.project.status === 'done');
    const used = w.calls.slice(before).filter((c) => c.model).map((c) => c.model);
    expect(used).toContain('z-ai/glm-5.3:free'); expect(used.filter((m) => m === 'gemini-3.8-flash').length).toBeLessThanOrEqual(2);
    w.geminiMode = 'ok';
  });
  it('pausiert bei leerem Kontingent und macht später von selbst weiter', async () => {
    await (await w.db()).prepare('UPDATE models SET cooldown_until = 0').run();
    w.geminiMode = 'daily'; w.openrouterMode = 'rate';
    const id = await create();
    const d = await w.until(() => detail(id), (x) => x.tasks[0].status === 'waiting');
    expect(d.tasks[0].attempts).toBe(0); expect(d.project.status).toBe('active');
    expect((await w.api('GET', '/agents')).find((a: any) => a.id === 'manager').status).toBe('Pausiert');
    w.openrouterMode = 'ok';
    await w.until(() => detail(id), (x) => x.project.status === 'done');
    w.geminiMode = 'ok';
  });
  it('gibt nach begrenzten Versuchen auf und lässt sich fortsetzen', async () => {
    await (await w.db()).prepare('UPDATE models SET cooldown_until = 0').run();
    w.answer = () => 'kein json';
    const id = await create();
    const db = await w.db();
    const d = await w.until(async () => { await db.prepare("UPDATE tasks SET not_before = 0 WHERE status = 'queued'").run(); await (w.mf as any).getWorker().then((x: any) => x.scheduled()).catch(() => {}); return detail(id); }, (x) => x.project.status === 'blocked');
    expect(d.tasks).toHaveLength(1); expect(d.tasks[0].status).toBe('failed'); expect(d.tasks[0].attempts).toBe(3);
    w.answer = defaultAnswer;
    await w.api('POST', `/projects/${id}/retry`);
    await w.until(() => detail(id), (x) => x.project.status === 'done');
  });
  it('hält nach den erlaubten Korrekturrunden an, Annehmen geht nur ausdrücklich', async () => {
    w.answer = (p) => (p.includes('DEINE AUFGABE: Fehler beheben') ? '<<<FILE css/x.css>>>\na{}\n<<<END>>>' : defaultAnswer(p));
    const id = await create();
    const d = await w.until(() => detail(id), (x) => x.project.status === 'blocked');
    expect(d.tasks.filter((t: any) => t.kind === 'fix')).toHaveLength(3); expect(d.project.pause_reason).toMatch(/Nach 3 Korrekturrunden/);
    await w.api('POST', `/projects/${id}/accept`);
    await w.until(() => detail(id), (x) => x.project.status === 'done');
    w.answer = defaultAnswer;
  });
  it('nimmt eine abgebrochene Aufgabe wieder auf', async () => {
    const db = await w.db(), id = await create();
    await w.until(() => detail(id), (x) => x.project.status === 'done');
    await db.prepare("UPDATE projects SET status = 'active' WHERE id = ?").bind(id).run();
    await db.prepare("UPDATE tasks SET status = 'running', lease_until = 1 WHERE project_id = ? AND kind = 'finish'").bind(id).run();
    await w.api('POST', '/models/refresh');
    const d = await w.until(() => detail(id), (x) => x.project.status === 'done' && x.tasks.at(-1).status === 'done');
    expect(d.events.some((e: any) => e.message.includes('Unterbrochene Aufgabe'))).toBe(true);
  });
  it('sperrt den Commit, wenn Zugangsdaten im Code stehen', async () => {
    w.answer = (p) => (p.includes('DEINE AUFGABE') && !p.includes('Fehler beheben') ? defaultAnswer(p).replace('Zähler</title>', `AIza${'k'.repeat(35)}</title>`).replace('+ 1;', '+ 1; });') : p.includes('Fehler beheben') ? '<<<FILE css/x.css>>>\na{}\n<<<END>>>' : defaultAnswer(p));
    const n = w.repos['fred/speicher'].commits.length, id = await create();
    const d = await w.until(() => detail(id), (x) => x.project.status === 'blocked');
    expect(d.project.pause_reason).toMatch(/Zugangsdaten/); expect(w.repos['fred/speicher'].commits.length).toBe(n);
    w.answer = defaultAnswer;
  });
});

describe('Verwaltung', () => {
  it('zählt Verbrauch getrennt nach gemessen und geschätzt', async () => { const u = await w.api('GET', '/usage'); const g = u.days.find((d: any) => d.model === 'gemini-3.8-flash'); expect(g.in_measured).toBeGreaterThan(0); expect(g.in_estimated).toBe(0); expect(u.providers.find((p: any) => p.id === 'openrouter').quotas[0]).toMatchObject({ remaining: 47, source: 'gemessen' }); });
  it('lädt eigene Dateien hoch und prüft Typ und Größe', async () => {
    await w.api('POST', `/projects/${first}/files`, { files: [{ name: 'Mein Bild.png', content: btoa('x') }] });
    expect((await detail(first)).files.map((f: any) => f.path)).toContain('assets/Mein-Bild.png');
    await expect(w.api('POST', `/projects/${first}/files`, { files: [{ name: 'a.exe', content: 'eA==' }] })).rejects.toThrow();
  });
  it('löscht Projekte nur nach Freigabe, vollständig', async () => {
    const a = await w.api('POST', '/approvals', { kind: 'delete_project', project_id: first });
    expect((await detail(first)).project.id).toBe(first);
    await w.api('POST', `/approvals/${a.id}`, { approve: true });
    await expect(detail(first)).rejects.toThrow(/404/);
    for (const t of ['tasks', 'files', 'memory', 'test_runs', 'file_history']) expect(await (await w.db()).prepare(`SELECT COUNT(*) AS n FROM ${t} WHERE project_id = ?`).bind(first).first('n')).toBe(0);
  });
  it('begrenzt Anmeldeversuche', async () => { let s = 0; for (let i = 0; i < 8; i++) s = (await w.req('POST', '/api/login', { password: 'x' })).status; expect(s).toBe(429); });
});
