import { useCallback, useEffect, useRef, useState } from 'react';
import { PHASES } from '../../shared/types';
import { ago, call, clock, exportProject, useData } from '../api';
import { AgentMark } from '../ui/icons';
import { ApprovalCard, Button, Empty, Loading, Md, Notice, Page, ProjectRow, projectState, Rail, Section, Sheet, Tag } from '../ui/kit';

export function ProjectList() {
  const { data, error } = useData<any[]>('/projects', 6000);
  return <Page title="Meine Projekte">{error && <Notice>{error}</Notice>}{!data ? !error && <Loading /> : data.length ? <div className="panel rows overflow-hidden">{data.map((p) => <ProjectRow key={p.id} p={p} />)}</div> : <Empty action={<a href="#/neu" className="inline-flex min-h-12 items-center rounded-[10px] bg-accent px-5 font-semibold text-black">Projekt starten</a>}>Hier erscheinen deine Projekte.</Empty>}</Page>;
}

const TASK: Record<string, { tone: 'accent' | 'good' | 'warn' | 'bad' | 'soft'; text: string }> = { running: { tone: 'accent', text: 'Läuft' }, done: { tone: 'good', text: 'Erledigt' }, waiting: { tone: 'warn', text: 'Pause' }, queued: { tone: 'soft', text: 'Wartet' }, failed: { tone: 'bad', text: 'Fehler' }, cancelled: { tone: 'soft', text: 'Abgebrochen' } };
export function TaskRow({ t, project }: { t: any; project?: boolean }) {
  const [open, set] = useState(false), s = TASK[t.status];
  const body = t.error || t.result;
  return <div><button onClick={() => set(!open)} aria-expanded={open} className="flex w-full items-start gap-3 px-4 py-3.5 text-left active:bg-raised"><AgentMark id={t.agent} active={t.status === 'running'} size={26} />
    <span className="min-w-0 grow"><span className="block break-words">{t.title}</span><span className="block text-sm break-words text-soft">{project ? `${t.project_name}, ` : ''}{t.status === 'waiting' ? `weiter ${clock(t.not_before)}` : t.model ? t.model : t.finished_at ? ago(t.finished_at) : `Versuch ${Math.min(t.attempts + 1, t.max_attempts)} von ${t.max_attempts}`}</span></span><Tag tone={s.tone}>{s.text}</Tag></button>
    {open && <div className="px-4 pb-4 pl-[54px]">{t.error && <p className="mb-2 text-[15px] break-words text-[#ffb3ac]">{t.error}</p>}{t.result ? <Md text={t.result} /> : !body && <p className="text-[15px] text-soft">Noch kein Ergebnis.</p>}{project && <a className="mt-2 inline-block py-2 text-accent" href={`#/projekte/${t.project_id}`}>Zum Projekt</a>}</div>}</div>;
}

const TABS = [['ablauf', 'Ablauf'], ['vorschau', 'Vorschau'], ['tests', 'Prüfungen'], ['plan', 'Gedächtnis'], ['log', 'Protokoll']] as const;
const MEM: Record<string, string> = { requirements: 'Anforderungen', architecture: 'Architektur und Entscheidungen', game_design: 'Spielkonzept', ui_design: 'Gestaltung', audit: 'Datenschutz und Qualität', known_issues: 'Bekannte Hinweise' };

export function ProjectView({ id }: { id: string }) {
  const { data: d, error, reload } = useData(`/projects/${id}`, 4000);
  const [tab, setTab] = useState<string>('ablauf'), [change, setChange] = useState(false), [err, setErr] = useState('');
  const closeChange = useCallback(() => setChange(false), []);
  if (!d) return <Page title="Projekt" back="/projekte">{error ? <Notice>{error}</Notice> : <Loading />}</Page>;
  const p = d.project, s = projectState(p);
  const act = async (a: string, body: unknown = {}) => { setErr(''); try { await call(`/projects/${id}/${a}`, body); await reload(); } catch (e) { setErr((e as Error).message); } };
  const ask = async (kind: string) => { setErr(''); try { await call('/approvals', { kind, project_id: id }); await reload(); scrollTo({ top: 0, behavior: 'smooth' }); } catch (e) { setErr((e as Error).message); } };
  const hasIndex = d.files.some((f: any) => f.path === 'index.html');
  const canAccept = p.status === 'blocked' && /Korrekturrunden/.test(p.pause_reason ?? '');
  return <Page title={p.name} back="/projekte" lead={<Tag tone={s.tone}>{s.text}</Tag>}>
    <div className="grid gap-4"><div><Rail phase={p.phase} status={p.status} /><p className="mt-2 text-sm text-soft">Phase {p.phase} von 10: {PHASES[p.phase - 1]}. {p.tasks_done} von {p.tasks_total} Aufgaben erledigt.</p></div>
      {p.pause_reason && p.status !== 'done' && <Notice tone={p.status === 'blocked' ? 'bad' : 'warn'}>{p.pause_reason}</Notice>}
      {p.status === 'active' && p.waiting_until > Date.now() && <Notice tone="warn">Die kostenlosen Limits sind gerade erreicht. Es geht {clock(p.waiting_until)} automatisch weiter.</Notice>}
      {err && <Notice>{err}</Notice>}{error && <Notice>{error}</Notice>}
      {d.approvals.map((a: any) => <ApprovalCard key={a.id} a={a} done={reload} />)}
      <div className="flex flex-wrap gap-2.5">
        {p.status === 'active' && <Button onClick={() => act('pause')}>Pausieren</Button>}
        {(p.status === 'paused' || p.status === 'blocked') && <Button kind="main" onClick={() => act('resume')}>{canAccept ? 'Weiter korrigieren' : 'Fortsetzen'}</Button>}
        {canAccept && <Button onClick={() => act('accept')}>Trotzdem annehmen</Button>}
        {p.status === 'done' && <Button kind="main" onClick={() => setChange(true)}>Änderung beauftragen</Button>}
        {p.status === 'done' && !d.approvals.some((a: any) => a.kind === 'publish') && <Button onClick={() => ask('publish')}>{p.publish_state === 'live' ? 'Neu veröffentlichen' : 'Veröffentlichen'}</Button>}
      </div>
      {(p.published_url || p.commit_url) && <div className="grid gap-1 text-[15px]">{p.published_url && <a className="py-1 break-all text-accent" href={p.published_url} target="_blank" rel="noopener">{p.published_url.replace('https://', '')}{p.publish_state === 'publishing' ? ' (wird geprüft)' : p.publish_state === 'unverified' ? ' (noch nicht erreichbar)' : ''}</a>}{p.commit_url && <a className="py-1 text-accent" href={p.commit_url} target="_blank" rel="noopener">Stand in GitHub, Commit {p.commit_sha.slice(0, 7)}</a>}</div>}</div>
    <div className="-mb-3 -mx-4 overflow-x-auto px-4 [scrollbar-width:none]"><div role="tablist" className="flex min-w-max gap-5 border-b border-line">{TABS.map(([k, l]) => <button key={k} role="tab" aria-selected={tab === k} onClick={() => setTab(k)} className={`-mb-px min-h-12 border-b-2 ${tab === k ? 'border-accent text-ink' : 'border-transparent text-soft'}`}>{l}</button>)}</div></div>
    {tab === 'ablauf' && <>{p.summary && p.status === 'done' && <div className="panel p-4"><h2 className="mb-2">Ergebnis</h2><Md text={p.summary} /></div>}<div className="panel rows overflow-hidden">{[...d.tasks].reverse().map((t: any) => <TaskRow key={t.id} t={t} />)}</div></>}
    {tab === 'vorschau' && (hasIndex ? <Preview p={p} reload={reload} act={act} /> : <Empty>Sobald der Entwickler die erste Seite geschrieben hat, siehst du sie hier.</Empty>)}
    {tab === 'tests' && <Tests tests={d.tests} />}
    {tab === 'plan' && <div className="grid gap-3"><details className="panel p-4"><summary className="min-h-6 font-medium">Dein Auftrag</summary><p className="mt-3 text-[15px] break-words whitespace-pre-wrap text-soft">{p.description}</p></details>{Object.entries(MEM).filter(([k]) => d.memory[k]).map(([k, l]) => <details key={k} className="panel p-4"><summary className="min-h-6 font-medium">{l}</summary><div className="mt-3"><Md text={d.memory[k]} /></div></details>)}</div>}
    {tab === 'log' && <div className="panel rows">{d.events.map((e: any) => <div key={e.id} className="px-4 py-3 text-[15px]"><p className={`break-words ${e.level === 'error' ? 'text-[#ffb3ac]' : e.level === 'warn' ? 'text-[#f7d997]' : ''}`}>{e.message}</p><p className="num text-sm text-soft">{clock(e.created_at)}</p></div>)}</div>}
    <Section title="Verwalten"><div className="flex flex-wrap gap-2.5"><a href={`#/dateien/${id}`} className="inline-flex min-h-12 items-center rounded-[10px] border border-line bg-raised px-4">{d.files.length} Dateien</a><Button onClick={() => exportProject(id)}>Als ZIP sichern</Button><Button kind="danger" onClick={() => ask('delete_project')}>Projekt löschen</Button></div></Section>
    {change && <Change onClose={closeChange} send={async (text) => { await act('change', { text }); closeChange(); }} />}
  </Page>;
}
function Change({ onClose, send }: { onClose: () => void; send: (t: string) => unknown }) {
  const [t, set] = useState('');
  return <Sheet title="Änderung beauftragen" onClose={onClose}><div className="grid gap-3"><textarea autoFocus aria-label="Was soll anders werden?" className="field min-h-36" value={t} onChange={(e) => set(e.target.value)} placeholder="Was soll anders werden?" /><p className="text-sm text-soft">Danach laufen alle Prüfungen erneut.</p><Button kind="main" wide disabled={t.trim().length < 5} onClick={() => send(t)}>Auftrag senden</Button></div></Sheet>;
}

const Mark = ({ s, sev }: { s: string; sev: string }) => <span className={`mt-0.5 grid size-5 shrink-0 place-items-center rounded-full text-xs font-bold ${s === 'passed' ? 'bg-good/20 text-good' : s === 'skipped' ? 'bg-line text-soft' : sev === 'blocker' ? 'bg-bad/20 text-bad' : 'bg-warn/20 text-warn'}`}>{s === 'passed' ? '✓' : s === 'skipped' ? '–' : '!'}</span>;
function Tests({ tests }: { tests: any[] }) {
  const runs = [...new Set(tests.map((t) => t.run_no))];
  if (!runs.length) return <Empty>Noch wurde nichts geprüft.</Empty>;
  return <div className="grid gap-6">{runs.map((n, i) => { const l = tests.filter((t) => t.run_no === n), k = (s: string) => l.filter((t) => t.status === s).length; return <details key={n} open={i === 0}><summary className="mb-2 min-h-8 font-medium">Durchlauf {n}: <span className="font-normal text-soft">{k('passed')} bestanden, {k('failed')} auffällig, {k('skipped')} nicht ausgeführt</span></summary>
    <div className="panel rows">{l.sort((a, b) => ({ failed: 0, skipped: 1, passed: 2 } as any)[a.status] - ({ failed: 0, skipped: 1, passed: 2 } as any)[b.status]).map((t) => <div key={t.id} className="flex gap-3 px-4 py-3"><Mark s={t.status} sev={t.severity} /><div className="min-w-0"><p className="break-words">{t.name}</p><p className="text-sm break-words whitespace-pre-line text-soft">{t.suite}{t.status === 'failed' && t.severity !== 'blocker' ? ', Hinweis' : t.status === 'skipped' ? ', nicht ausgeführt' : ''}{t.detail ? `\n${t.detail}` : ''}</p></div></div>)}</div></details>; })}</div>;
}

function Preview({ p, reload, act }: { p: any; reload: () => unknown; act: (a: string) => unknown }) {
  const ref = useRef<HTMLIFrameElement>(null), [mode, setMode] = useState<'view' | 'test'>('view'), [key, setKey] = useState(0), [state, setState] = useState<{ text: string; bad?: boolean; tone: 'good' | 'bad' | 'warn' } | null>(null);
  useEffect(() => {
    if (mode !== 'test') return;
    const fin = (x: typeof state) => { setState(x); setMode('view'); setKey((k) => k + 1); };
    // Nur Nachrichten aus genau diesem Rahmen zählen.
    const on = async (e: MessageEvent) => { if (e.source !== ref.current?.contentWindow || !e.data?.freddyReport) return;
      try { const { tests } = await call(`/projects/${p.id}/device-test`, { report: e.data.freddyReport }); const bad = tests.filter((t: any) => t.status === 'failed'); await reload(); fin(bad.length ? { tone: bad.some((t: any) => t.severity === 'blocker') ? 'bad' : 'warn', bad: true, text: `Auffällig: ${bad.map((t: any) => t.name).join(', ')}` } : { tone: 'good', text: 'Alle Prüfungen auf diesem Gerät bestanden.' }); } catch (x) { fin({ tone: 'bad', text: (x as Error).message }); } };
    addEventListener('message', on); const t = setTimeout(() => fin({ tone: 'warn', text: 'Der Test hat nach 20 Sekunden kein Ergebnis geliefert. Vermutlich blockiert die App den Browser.' }), 20_000);
    return () => { removeEventListener('message', on); clearTimeout(t); };
  }, [mode, p.id, reload]);
  const url = `/p/${p.preview_token}/`;
  return <div className="grid gap-3"><div className="mx-auto w-full max-w-[430px] overflow-hidden rounded-[18px] border border-line bg-black"><iframe ref={ref} key={`${mode}${key}`} title={`Vorschau ${p.name}`} src={mode === 'test' ? `${url}?freddytest=1` : url} sandbox="allow-scripts allow-forms allow-pointer-lock" className="block h-[72dvh] w-full bg-white" /></div>
    {state && <Notice tone={state.tone}>{state.text}</Notice>}
    <div className="flex flex-wrap gap-2.5"><Button kind="main" disabled={mode === 'test'} onClick={() => { setState(null); setMode('test'); }}>{mode === 'test' ? 'Test läuft …' : 'Auf diesem Gerät testen'}</Button>{state?.bad && p.status === 'done' && <Button onClick={() => act('fix-device')}>Fehler beheben lassen</Button>}<Button onClick={() => setKey(key + 1)}>Neu laden</Button><a className="inline-flex min-h-12 items-center px-2 text-accent" href={url} target="_blank" rel="noopener">Im Vollbild öffnen</a></div>
    <p className="text-sm text-soft">Die Vorschau ist vom Hub abgeschottet. Gespeicherte Daten bleiben dort nur bis zum Neuladen erhalten.</p></div>;
}
