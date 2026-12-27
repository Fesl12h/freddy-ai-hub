import { ago, clock, nf, useData } from '../api';
import { AgentMark } from '../ui/icons';
import { Empty, Loading, Notice, Page, PROVIDER, Section, Tag } from '../ui/kit';
import { TaskRow } from './projects';

const tone = (s: string) => (s === 'Fehler' ? 'bad' : s === 'Pausiert' ? 'warn' : s === 'Abgeschlossen' ? 'good' : s === 'Wartend' ? 'soft' : 'accent') as 'soft';
export function Agents() {
  const { data, error } = useData<any[]>('/agents', 4000);
  return <Page title="KI-Agenten" lead="Der Status zeigt nur echte Arbeit aus der Warteschlange.">{error && <Notice>{error}</Notice>}{!data ? !error && <Loading /> : <div className="panel rows overflow-hidden">{data.map((a) => <a key={a.id} href={`#/agenten/${a.id}`} className="flex gap-4 px-4 py-4 active:bg-raised"><AgentMark id={a.id} active={!!a.current} size={36} /><div className="min-w-0 grow"><div className="flex items-baseline justify-between gap-3"><h2 className="text-base">{a.name}</h2><Tag tone={tone(a.status)}>{a.status}</Tag></div><p className="mt-0.5 text-[15px] text-soft">{a.current ? <span className="text-ink">{a.current.title}, {a.current.project}</span> : a.description}</p><p className="mt-1.5 text-sm break-words text-soft">{a.open} offen, {a.done} erledigt{a.model ? `, zuletzt mit ${a.model}` : ''}</p></div></a>)}</div>}</Page>;
}
export function AgentView({ id }: { id: string }) {
  const { data: d, error } = useData(`/agents/${id}`, 5000);
  if (!d) return <Page title="Agent" back="/agenten">{error ? <Notice>{error}</Notice> : <Loading />}</Page>;
  const a = d.agent;
  return <Page title={a.name} back="/agenten" lead={a.description} action={<AgentMark id={a.id} active={!!a.current} size={44} />}>
    <dl className="panel rows text-[15px] [&>div]:flex [&>div]:justify-between [&>div]:gap-4 [&>div]:px-4 [&>div]:py-3 [&_dt]:text-soft [&_dd]:text-right [&_dd]:break-words"><div><dt>Status</dt><dd><Tag tone={tone(a.status)}>{a.status}</Tag></dd></div><div><dt>Zuletzt genutztes Modell</dt><dd className="min-w-0">{a.model ? `${a.model} (${PROVIDER[a.provider as 'groq']})` : 'noch keins'}</dd></div><div><dt>Rechte</dt><dd>{a.mayWrite ? 'Darf Projektdateien schreiben' : 'Nur lesen'}</dd></div></dl>
    <Section title="Aufgaben und Ergebnisse">{d.tasks.length ? <div className="panel rows overflow-hidden">{d.tasks.map((t: any) => <TaskRow key={t.id} t={{ ...t, agent: id, attempts: 0, max_attempts: 3 }} project />)}</div> : <Empty>Dieser Agent hatte noch nichts zu tun.</Empty>}</Section>
    <Section title="Modellaufrufe">{d.runs.length ? <div className="panel rows">{d.runs.map((r: any) => <div key={r.id} className="px-4 py-3 text-[15px]"><div className="flex justify-between gap-3"><span className="min-w-0 break-words">{r.model}</span><Tag tone={r.status === 'ok' ? 'good' : 'bad'}>{r.status === 'ok' ? 'Erfolg' : 'Fehler'}</Tag></div><p className="num text-sm break-words text-soft">{clock(r.created_at)}, {(r.ms / 1000).toFixed(1).replace('.', ',')} s{r.status === 'ok' ? `, ${nf(r.tokens_in)} rein, ${nf(r.tokens_out)} raus (${r.measured ? 'gemessen' : 'geschätzt'})` : `: ${r.error}`}</p></div>)}</div> : <Empty>Noch keine Aufrufe.</Empty>}</Section>
    {d.errors.length > 0 && <Section title="Fehlerprotokoll"><div className="panel rows">{d.errors.map((e: any) => <div key={e.id} className="px-4 py-3 text-[15px]"><p className="break-words">{e.message}</p><p className="text-sm text-soft">{ago(e.created_at)}</p></div>)}</div></Section>}
  </Page>;
}
