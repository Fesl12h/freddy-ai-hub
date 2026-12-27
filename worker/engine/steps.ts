import { hasKey, type Env } from '../env';
import type { AgentId, FileRow, Project, ProviderId, Settings, Task, TaskKind, TestResult } from '../../shared/types';
import { addTasks, getMemory, logEvent, newId, now, setMemory, slugify, updateProject, type NewTask } from '../db';
import { AGENTS, checkPath } from '../agents/definitions';
import * as P from '../agents/prompts';
import { applyOps, extractJson, parseFileOps, str, strList } from '../agents/parse';
import { filesForPrompt, loadFiles, storeChanges } from '../files';
import { askModel, type ModelRequest } from '../router/run';
import { staticTests } from '../qa/static';
import { dependencyTests, securityTests, verifyFindings } from '../qa/audit';
import { browserTests } from '../qa/browser';
import { commitFolder, pagesUrl } from '../github';

export interface Ctx { env: Env; settings: Settings; project: Project; task: Task; input: any }
export interface StepResult { text: string; provider?: ProviderId; model?: string; again?: { payload: unknown; delay?: number } }
type Step = (c: Ctx) => Promise<StepResult>;

const CODE_CHARS = 180_000;

async function ask(c: Ctx, o: Pick<ModelRequest, 'user' | 'wantOut' | 'minOut'> & Partial<ModelRequest> & { extra?: string }) {
  const { extra, ...rest } = o;
  const r = await askModel(c.env, c.settings, {
    projectId: c.project.id, taskId: c.task.id, agent: c.task.agent, route: AGENTS[c.task.agent].route, system: P.systemPrompt(c.task.agent, extra),
    // Beim zweiten Versuch ein anderes Modell nehmen, damit derselbe Fehler sich nicht wiederholt.
    avoid: c.task.attempts > 1 && c.task.model && c.task.provider ? [`${c.task.provider}|${c.task.model}`] : [],
    useCache: c.task.attempts === 1, ...rest,
  });
  await c.env.DB.prepare('UPDATE tasks SET provider = ?, model = ? WHERE id = ?').bind(r.provider, r.model, c.task.id).run();
  return r;
}
async function askJson(c: Ctx, o: Parameters<typeof ask>[1]) {
  const r = await ask(c, { ...o, json: true, temperature: 0.2 });
  if (r.truncated) throw new Error('Die Antwort des Modells wurde abgeschnitten.');
  try { return { ...r, json: extractJson(r.text) }; } catch (e) { await dropCache(c); throw e; }
}
const dropCache = (c: Ctx) => c.env.DB.prepare('DELETE FROM llm_cache WHERE created_at > ?').bind(c.task.started_at ?? now() - 60_000).run();

const context = (c: Ctx, m: Record<string, string>) => [P.brief(c.project), P.note('Anforderungen', m.requirements), P.note('Architektur', m.architecture), P.note('Spielkonzept', m.game_design), P.note('Gestaltung', m.ui_design), P.note('Bekannte Hinweise', m.known_issues)].filter(Boolean).join('\n\n');

const analyze: Step = async (c) => {
  await updateProject(c.env, c.project.id, { phase: 2 });
  const files = await loadFiles(c.env, c.project.id);
  const r = await askJson(c, { extra: P.TECH, user: [P.brief(c.project), files.length ? `Mitgelieferte Dateien:\n${filesForPrompt(files, [], 30_000)}` : '', P.ANALYZE].join('\n\n'), wantOut: 8000, minOut: 2000 });
  const j = r.json;
  const features = (Array.isArray(j.features) ? j.features : []).slice(0, 10).map((f: any) => ({ title: str(f?.title ?? f, 120), detail: str(f?.detail, 400) })).filter((f: any) => f.title);
  const acceptance = strList(j.acceptance, 10);
  if (!features.length || !acceptance.length) throw new Error('Analyse unvollständig: Funktionen oder Akzeptanzkriterien fehlen.');
  const assumptions = strList(j.assumptions), limitations = strList(j.limitations);
  const md = [str(j.summary), '## Funktionen', ...features.map((f: any) => `- **${f.title}**: ${f.detail}`), '## Akzeptanzkriterien', ...acceptance.map((a, i) => `${i + 1}. ${a}`),
    assumptions.length ? '## Annahmen' : '', ...assumptions.map((a) => `- ${a}`), limitations.length ? '## Grenzen' : '', ...limitations.map((a) => `- ${a}`), '## Machbarkeit', str(j.feasibility)].filter(Boolean).join('\n');
  await setMemory(c.env, c.project.id, 'requirements', md, 'manager');
  await setMemory(c.env, c.project.id, 'limitations', JSON.stringify(limitations), 'manager');
  const patch: Partial<Project> = { type: str(j.type, 20) || c.project.type };
  if (c.project.name === 'Neues Projekt' && str(j.name)) { patch.name = str(j.name, 60); patch.slug = `${slugify(patch.name)}-${c.project.id.slice(0, 4)}`; }
  await updateProject(c.env, c.project.id, patch);
  await addTasks(c.env, c.project.id, [{ kind: 'plan', agent: 'manager', title: 'Architektur und Aufgabenplan erstellen', dependsOn: [c.task.id] }]);
  if (j.feasible === false) await updateProject(c.env, c.project.id, { status: 'blocked', pause_reason: `Der Master Manager hält den Auftrag so nicht für umsetzbar: ${str(j.feasibility, 400)}` });
  return { text: md, provider: r.provider, model: r.model };
};

const plan: Step = async (c) => {
  await updateProject(c.env, c.project.id, { phase: 3 });
  const m = await getMemory(c.env, c.project.id);
  const r = await askJson(c, { extra: P.TECH, user: `${context(c, m)}\n\n${P.PLAN}`, wantOut: 8000, minOut: 2000 });
  const j = r.json;
  const packages = (Array.isArray(j.packages) ? j.packages : []).slice(0, 5).map((p: any) => ({
    title: str(p?.title, 120) || 'Entwicklung', agent: (p?.agent === 'designer' ? 'designer' : 'developer') as AgentId, description: str(p?.description, 6000),
    files: strList(p?.files, 30, 120).map((f) => f.replace(/^\.?\//, '')).filter((f) => !checkPath(f)),
  })).filter((p: any) => p.description);
  if (!packages.length) throw new Error('Der Plan enthält keine Arbeitspakete.');
  if (!packages.some((p: any) => p.files.includes('index.html'))) packages[0].files.unshift('index.html');
  // Der Designer darf kein JavaScript schreiben. Gemischte Pakete gehen an den Entwickler.
  for (const p of packages) if (p.agent === 'designer' && p.files.some((f: string) => /\.m?js$/.test(f))) p.agent = 'developer';
  const decisions = strList(j.decisions);
  const list = (Array.isArray(j.files) ? j.files : []).slice(0, 40).map((f: any) => `- ${str(f?.path, 120)}: ${str(f?.purpose, 200)}`);
  const md = [str(j.architecture, 4000), '## Entscheidungen', ...decisions.map((d) => `- ${d}`), '## Dateien', ...list, '## Arbeitspakete', ...packages.map((p: any, i: number) => `${i + 1}. ${p.title} (${AGENTS[p.agent as AgentId].name}): ${p.files.join(', ')}`)].join('\n');
  await setMemory(c.env, c.project.id, 'architecture', md, 'manager');

  const design: NewTask[] = [];
  if (j.needs_game_design === true || /^game|simulation/.test(c.project.type)) design.push({ kind: 'game_design', agent: 'game', title: 'Spielregeln und Werte festlegen', dependsOn: [c.task.id] });
  design.push({ kind: 'ui_design', agent: 'designer', title: 'Gestaltung festlegen', dependsOn: [c.task.id] });
  let deps = await addTasks(c.env, c.project.id, design);
  for (const p of packages) {
    const [id] = await addTasks(c.env, c.project.id, [{ kind: 'code', agent: p.agent, title: p.title, description: p.description, payload: { files: p.files }, dependsOn: deps }]);
    deps = [id];
  }
  await addTasks(c.env, c.project.id, [{ kind: 'test', agent: 'tester', title: 'App prüfen', dependsOn: deps }]);
  return { text: md, provider: r.provider, model: r.model };
};

const document = (kind: 'game_design' | 'ui_design', prompt: string): Step => async (c) => {
  const m = await getMemory(c.env, c.project.id);
  const r = await ask(c, { extra: P.TECH, user: `${context(c, m)}\n\n${prompt}`, wantOut: 7000, minOut: 1800, temperature: 0.7 });
  if (r.text.length < 200) throw new Error('Das Konzept ist zu kurz.');
  await setMemory(c.env, c.project.id, kind, r.text, c.task.agent);
  return { text: r.text, provider: r.provider, model: r.model };
};

const code: Step = async (c) => {
  const fixing = c.task.kind === 'fix';
  await updateProject(c.env, c.project.id, { phase: fixing ? 6 : 4 });
  const [m, files] = [await getMemory(c.env, c.project.id), await loadFiles(c.env, c.project.id)];
  const focus: string[] = c.input.files ?? [];
  const r = await ask(c, {
    route: 'code', extra: `${P.TECH}\n\n${P.FILE_FORMAT}`,
    user: [context(c, m), files.length ? `AKTUELLER STAND:\n${filesForPrompt(files, focus, CODE_CHARS)}` : 'Es gibt noch keine Dateien.',
      `DEINE AUFGABE: ${c.task.title}\n${c.task.description}`, !fixing && focus.length ? `Zu liefernde Dateien: ${focus.join(', ')}` : '',
      fixing ? 'Behebe die Ursache, nicht nur das Symptom. Nutze EDIT für kleine Änderungen. Lass Funktionierendes unverändert.' : '', c.input.note ?? ''].filter(Boolean).join('\n\n'),
    wantOut: 32_000, minOut: 4000, temperature: 0.3,
  });
  const { ops, complete } = parseFileOps(r.text);
  const known = new Map(files.filter((f) => f.encoding === 'utf8').map((f) => [f.path, f.content]));
  const { changed, problems } = applyOps(c.task.agent, known, ops);
  if (!changed.size) { await dropCache(c); throw new Error(r.truncated || !complete ? 'Antwort abgeschnitten, keine vollständige Datei erhalten.' : `Keine verwertbare Datei erhalten. ${problems.join('; ')}`); }
  await storeChanges(c.env, c.project.id, c.task.agent, c.task.id, changed, new Set(known.keys()));
  for (const p of problems) await logEvent(c.env, 'warn', `Änderung übersprungen: ${p}`, { project: c.project.id, task: c.task.id, agent: c.task.agent });
  const names = [...changed].map(([p, v]) => (v === null ? `${p} (gelöscht)` : p));
  const missing = focus.filter((f) => !changed.has(f) && !known.has(f));
  if ((r.truncated || !complete || missing.length) && !fixing && c.task.attempts < c.task.max_attempts && missing.length) {
    return { text: `Teilergebnis gespeichert (${names.join(', ')}). Es fehlen noch: ${missing.join(', ')}`, provider: r.provider, model: r.model,
      again: { payload: { ...c.input, note: `Bereits fertig: ${names.join(', ')}. Liefere jetzt nur die fehlenden Dateien: ${missing.join(', ')}.` } } };
  }
  return { text: `Geändert: ${names.join(', ')}${problems.length ? `\nÜbersprungen: ${problems.join('; ')}` : ''}`, provider: r.provider, model: r.model };
};

export async function saveTests(env: Env, projectId: string, taskId: string | null, tests: TestResult[]): Promise<number> {
  const row = await env.DB.prepare('SELECT COALESCE(MAX(run_no), 0) AS n FROM test_runs WHERE project_id = ?').bind(projectId).first<{ n: number }>();
  const n = (row?.n ?? 0) + 1;
  await env.DB.batch(tests.map((t) => env.DB.prepare('INSERT INTO test_runs (project_id,task_id,run_no,suite,name,status,severity,detail,created_at) VALUES (?,?,?,?,?,?,?,?,?)')
    .bind(projectId, taskId, n, t.suite, t.name, t.status, t.severity, (t.detail ?? '').slice(0, 3000), now())));
  return n;
}
const REPEATABLE = "('Codeprüfung','Mobil','Leistung','Browser')";
async function regressions(env: Env, projectId: string, tests: TestResult[]): Promise<TestResult[]> {
  const prev = (await env.DB.prepare(`SELECT suite, name, status FROM test_runs WHERE project_id = ?1 AND suite IN ${REPEATABLE} AND run_no = (SELECT MAX(run_no) FROM test_runs WHERE project_id = ?1 AND suite = 'Codeprüfung')`).bind(projectId).all<TestResult>()).results;
  if (!prev.length) return [];
  const good = new Set(prev.filter((p) => p.status === 'passed').map((p) => p.suite + p.name));
  const broke = tests.filter((t) => t.status === 'failed' && good.has(t.suite + t.name)).map((t) => t.name);
  return [{ suite: 'Regression', name: 'Bisher bestandene Prüfungen bestehen weiter', status: broke.length ? 'failed' : 'passed', severity: broke.length ? 'blocker' : 'info', detail: broke.join(', ') || `${good.size} Prüfungen verglichen` }];
}

export const problemText = (list: TestResult[]) => list.map((t, i) => `${i + 1}. [${t.suite}] ${t.name}\n${t.detail ?? ''}`).join('\n\n');
/** Schickt Fehler an den zuständigen Agenten zurück und prüft danach erneut. */
export async function sendBack(env: Env, project: Project, problems: TestResult[], maxRounds: number, after: string[]): Promise<boolean> {
  if (project.fix_round >= maxRounds) {
    await updateProject(env, project.id, { status: 'blocked', phase: 6, pause_reason: `Nach ${maxRounds} Korrekturrunden bleiben Fehler: ${problems.map((p) => p.name).slice(0, 4).join(', ')}. Du kannst weiter korrigieren lassen oder den Stand annehmen.` });
    return false;
  }
  const files = [...new Set(problems.flatMap((p) => [...(p.detail ?? '').matchAll(/[\w./-]+\.(?:m?js|css|html|json|svg)\b/g)].map((x) => x[0])))];
  const agent: AgentId = files.length && files.every((f) => f.endsWith('.css')) ? 'designer' : 'developer';
  const n = project.fix_round + 1;
  const [fix] = await addTasks(env, project.id, [{ kind: 'fix', agent, title: `Fehler beheben, Runde ${n}`, description: `Diese Prüfungen sind fehlgeschlagen:\n\n${problemText(problems)}`, payload: { files }, dependsOn: after, priority: 60 }]);
  await addTasks(env, project.id, [{ kind: 'test', agent: 'tester', title: `Erneut prüfen, Runde ${n}`, dependsOn: [fix], priority: 60 }]);
  await updateProject(env, project.id, { fix_round: n, phase: 6 });
  return true;
}
const lines = (t: TestResult[]) => t.map((x) => `${{ passed: 'bestanden', failed: x.severity === 'blocker' ? 'FEHLER' : 'Hinweis', skipped: 'nicht ausgeführt' }[x.status]} · ${x.suite}: ${x.name}${x.status !== 'passed' && x.detail ? ` (${x.detail.replace(/\n/g, ' · ')})` : ''}`).join('\n');
const blockers = (t: TestResult[]) => t.filter((x) => x.status === 'failed' && x.severity === 'blocker');

const test: Step = async (c) => {
  await updateProject(c.env, c.project.id, { phase: 5 });
  const files = await loadFiles(c.env, c.project.id);
  let tests = staticTests(files);
  let model: { provider?: ProviderId; model?: string } = {};
  // Erst billige Prüfungen. Kaputter Code geht direkt zurück und verbraucht weder Browserzeit noch KI-Kontingent.
  if (!blockers(tests).length) tests = [...tests, ...(await browserTests(c.env, c.settings.origin, c.project.preview_token))];
  if (!blockers(tests).length) {
    const m = await getMemory(c.env, c.project.id);
    const r = await askJson(c, { user: [P.note('Anforderungen', m.requirements), filesForPrompt(files, [], CODE_CHARS), P.REVIEW].join('\n\n'), wantOut: 8000, minOut: 1500 });
    model = r;
    for (const k of (Array.isArray(r.json.criteria) ? r.json.criteria : []).slice(0, 12)) if (k?.text) tests.push({ suite: 'Kriterien (KI-Durchsicht)', name: str(k.text, 160), status: k.met ? 'passed' : 'failed', severity: k.met ? 'info' : 'normal', detail: str(k.reason, 300) });
    tests.push(...verifyFindings('Funktion (KI-Durchsicht)', r.json.bugs, files));
  }
  tests.push(...(await regressions(c.env, c.project.id, tests)));
  await saveTests(c.env, c.project.id, c.task.id, tests);
  const bad = blockers(tests);
  if (bad.length) await sendBack(c.env, c.project, bad, c.settings.maxFixRounds, [c.task.id]);
  else await addTasks(c.env, c.project.id, [{ kind: 'audit', agent: 'auditor', title: 'Sicherheit und Datenschutz prüfen', dependsOn: [c.task.id] }]);
  return { text: lines(tests), provider: model.provider, model: model.model };
};

const audit: Step = async (c) => {
  await updateProject(c.env, c.project.id, { phase: 7 });
  const files = await loadFiles(c.env, c.project.id);
  let tests = [...securityTests(files), ...(await dependencyTests(files))];
  let model: { provider?: ProviderId; model?: string } = {};
  if (!blockers(tests).length) {
    const r = await askJson(c, { user: [filesForPrompt(files, [], CODE_CHARS), `Ergebnis der automatischen Prüfung:\n${lines(tests)}`, P.AUDIT].join('\n\n'), wantOut: 8000, minOut: 1500 });
    model = r;
    tests = [...tests, ...verifyFindings('Sicherheit (KI-Durchsicht)', r.json.findings, files)];
    await setMemory(c.env, c.project.id, 'audit', [str(r.json.privacy) && `Datenschutz: ${str(r.json.privacy)}`, str(r.json.quality) && `Codequalität: ${str(r.json.quality)}`].filter(Boolean).join('\n'), 'auditor');
  }
  await saveTests(c.env, c.project.id, c.task.id, tests);
  const bad = blockers(tests);
  if (bad.length) await sendBack(c.env, c.project, bad, c.settings.maxFixRounds, [c.task.id]);
  else await addTasks(c.env, c.project.id, [{ kind: 'save', agent: 'manager', title: 'In GitHub speichern', dependsOn: [c.task.id] }]);
  return { text: lines(tests), provider: model.provider, model: model.model };
};

export function readme(p: Project, m: Record<string, string>): string {
  return `# ${p.name}\n\n${m.requirements ?? p.description}\n\n---\n\n## Technik\n\n${m.architecture ?? ''}\n\n${m.audit ? `## Prüfung\n\n${m.audit}\n\n` : ''}Erstellt mit FREDDY AI HUB. Start: \`index.html\` über einen Webserver öffnen.\n`;
}
const save: Step = async (c) => {
  await updateProject(c.env, c.project.id, { phase: 8 });
  const next: NewTask = { kind: 'finish', agent: 'manager', title: 'Ergebnis zusammenfassen', dependsOn: [c.task.id] };
  const { repo, branch } = c.settings.github;
  if (!repo || !hasKey(c.env.GITHUB_TOKEN)) {
    await addTasks(c.env, c.project.id, [next]);
    return { text: 'Nicht in GitHub gespeichert: Es ist kein Repository verbunden. Die Dateien liegen in der Datenbank des Hubs.' };
  }
  const files = await loadFiles(c.env, c.project.id), m = await getMemory(c.env, c.project.id);
  const doc = readme(c.project, m);
  const withDoc = files.some((f) => f.path === 'README.md') ? files : [...files, { project_id: c.project.id, path: 'README.md', content: doc, encoding: 'utf8', size: doc.length, origin: 'agent', updated_by: 'manager', updated_at: now() } as FileRow];
  const r = await commitFolder(c.env, repo, branch, `projekte/${c.project.slug}`, withDoc, `${c.project.name}: Stand ${c.project.round}`);
  await updateProject(c.env, c.project.id, { commit_sha: r.sha, commit_url: r.url });
  await addTasks(c.env, c.project.id, [next]);
  return { text: r.changed ? `Commit ${r.sha.slice(0, 7)} in ${repo}` : 'GitHub war bereits auf diesem Stand.' };
};

export async function requestPublish(env: Env, project: Project, pagesRepo: string) {
  const open = await env.DB.prepare("SELECT id FROM approvals WHERE project_id = ? AND kind = 'publish' AND status = 'pending'").bind(project.id).first();
  if (open) return;
  await env.DB.prepare("INSERT INTO approvals (id, project_id, kind, title, detail, created_at) VALUES (?,?,'publish',?,?,?)")
    .bind(newId(), project.id, `„${project.name}“ veröffentlichen?`, `Alle Projektdateien werden öffentlich: im Repository ${pagesRepo} und unter ${pagesUrl(pagesRepo, project.slug)}`, now()).run();
  await updateProject(env, project.id, { publish_state: 'requested' });
}

const finish: Step = async (c) => {
  const { env, project } = c;
  const [m, files, tests, project2] = [await getMemory(env, project.id), await loadFiles(env, project.id),
    (await env.DB.prepare(`SELECT * FROM test_runs WHERE project_id = ?1 AND run_no >= (SELECT MAX(run_no) FROM test_runs WHERE project_id = ?1 AND suite = 'Codeprüfung')`).bind(project.id).all<TestResult>()).results, project];
  const count = (s: string) => tests.filter((t) => t.status === s).length;
  const hints = tests.filter((t) => t.status === 'failed'), skippedTests = tests.filter((t) => t.status === 'skipped');
  const limits: string[] = (() => { try { return JSON.parse(m.limitations ?? '[]'); } catch { return []; } })();
  const md = [`${files.length} Dateien, ${count('passed')} Prüfungen bestanden, ${hints.length} offene Hinweise, ${skippedTests.length} nicht ausgeführt.`,
    `**Speicherung:** ${project2.commit_sha ? `GitHub, Commit ${project2.commit_sha.slice(0, 7)}` : 'nur im Hub, GitHub ist nicht verbunden'}`,
    hints.length ? `**Offene Hinweise**\n${hints.slice(0, 10).map((t) => `- ${t.name}`).join('\n')}` : '',
    skippedTests.length ? `**Nicht geprüft**\n${skippedTests.map((t) => `- ${t.name}: ${t.detail}`).join('\n')}` : '',
    limits.length ? `**Bekannte Einschränkungen**\n${limits.map((l) => `- ${l}`).join('\n')}` : ''].filter(Boolean).join('\n\n');
  if (hints.length) await setMemory(env, project.id, 'known_issues', hints.slice(0, 15).map((t) => `- ${t.name}: ${(t.detail ?? '').slice(0, 200)}`).join('\n'), 'tester');
  else await env.DB.prepare("DELETE FROM memory WHERE project_id = ? AND kind = 'known_issues'").bind(project.id).run();
  await updateProject(env, project.id, { summary: md, status: 'done', phase: 10, pause_reason: null });
  if (c.settings.github.pagesRepo && hasKey(env.GITHUB_TOKEN)) await requestPublish(env, project, c.settings.github.pagesRepo);
  return { text: md };
};

const publish: Step = async (c) => {
  const repo = c.settings.github.pagesRepo;
  if (!repo) throw new Error('Kein Repository für Veröffentlichungen eingetragen.');
  // Die Freigabe wird hier ein zweites Mal geprüft, nicht nur beim Anlegen der Aufgabe.
  const okd = await c.env.DB.prepare("SELECT id FROM approvals WHERE id = ? AND project_id = ? AND kind = 'publish' AND status = 'approved'").bind(c.input.approval ?? '', c.project.id).first();
  if (!okd) throw new Error('Veröffentlichung ohne Freigabe gesperrt.');
  await updateProject(c.env, c.project.id, { phase: 9, publish_state: 'publishing' });
  const r = await commitFolder(c.env, repo, 'main', c.project.slug, await loadFiles(c.env, c.project.id), `${c.project.name} veröffentlichen`);
  const url = pagesUrl(repo, c.project.slug);
  await updateProject(c.env, c.project.id, { published_url: url });
  await addTasks(c.env, c.project.id, [{ kind: 'verify_publish', agent: 'tester', title: 'Veröffentlichte Seite aufrufen', dependsOn: [c.task.id], notBefore: now() + 75_000, maxAttempts: 6 }]);
  return { text: `Übertragen (Commit ${r.sha.slice(0, 7)}). Adresse: ${url}` };
};
const verify_publish: Step = async (c) => {
  const url = c.project.published_url!;
  const r = await fetch(url, { signal: AbortSignal.timeout(20_000), redirect: 'follow', headers: { 'cache-control': 'no-cache', 'user-agent': 'freddy-ai-hub' } }).catch(() => null);
  await r?.body?.cancel();
  if (r?.ok) {
    await updateProject(c.env, c.project.id, { publish_state: 'live', phase: 10, status: 'done', pause_reason: null });
    return { text: `Erreichbar: ${url} (HTTP ${r.status})` };
  }
  if (c.task.attempts < c.task.max_attempts) return { text: `Noch nicht erreichbar (${r ? `HTTP ${r.status}` : 'keine Antwort'}), neuer Versuch in 60 Sekunden.`, again: { payload: c.input, delay: 60_000 } };
  await updateProject(c.env, c.project.id, { publish_state: 'unverified', phase: 10, status: 'done', pause_reason: null });
  return { text: `Die Dateien sind übertragen, aber ${url} antwortet nicht. Prüfe im Repository unter Settings > Pages, ob „Deploy from a branch: main“ aktiv ist.` };
};

export const STEPS: Record<TaskKind, Step> = {
  analyze, plan, game_design: document('game_design', P.GAME_DESIGN), ui_design: document('ui_design', P.UI_DESIGN), code, fix: code, test, audit, save, finish, publish, verify_publish,
};
