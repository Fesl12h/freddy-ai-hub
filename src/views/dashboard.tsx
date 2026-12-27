import { ago, clock, nf, useData } from '../api';
import { AgentMark } from '../ui/icons';
import { ApprovalCard, Button, Empty, Loading, Notice, Page, ProjectRow, PROVIDER, Section, Tag } from '../ui/kit';

export const providerTone = (p: any): { tone: 'good' | 'warn' | 'bad' | 'soft'; text: string } => ({
  ready: { tone: 'good' as const, text: 'Bereit' }, cooldown: { tone: 'warn' as const, text: `Pause bis ${clock(p.cooldown_until)}` }, confirm: { tone: 'warn' as const, text: 'Bestätigung fehlt' },
  missing: { tone: 'soft' as const, text: 'Kein Schlüssel' }, off: { tone: 'soft' as const, text: 'Abgeschaltet' }, error: { tone: 'bad' as const, text: 'Fehler' }, empty: { tone: 'warn' as const, text: 'Kein Modell frei' },
}[p.status as string] ?? { tone: 'soft', text: p.status });

export function QuotaBar({ q }: { q: any }) {
  if (q.limit === null) return <p className="text-sm text-soft">{q.label}. Heute {nf(q.used ?? 0)} Anfragen.</p>;
  const left = Math.max(0, Math.min(1, (q.remaining ?? 0) / q.limit));
  return <div><div className="flex justify-between gap-3 text-sm text-soft"><span className="truncate">{q.label}</span><span className="num shrink-0"><b className="font-semibold text-ink">{nf(q.remaining ?? 0)}</b> von {nf(q.limit)} übrig, {q.source}</span></div>
    <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-line"><div className={`h-full ${left < 0.15 ? 'bg-bad' : 'bg-accent'}`} style={{ width: `${left * 100}%` }} /></div></div>;
}

export function Dashboard() {
  const { data: d, error, reload } = useData('/overview', 4000);
  if (!d) return <Page title="Dashboard">{error ? <Notice>{error}</Notice> : <Loading />}</Page>;
  const c = d.counts, busy = d.agents.filter((a: any) => a.current), ready = d.providers.filter((p: any) => p.status === 'ready');
  const lead = busy.length ? <>{busy[0].name} arbeitet: <span className="text-ink">{busy[0].current.title}</span></> : c.active ? 'Es wird gerade auf Kontingent oder den nächsten Schritt gewartet.' : c.blocked ? `${c.blocked === 1 ? 'Ein Projekt braucht' : `${c.blocked} Projekte brauchen`} deine Entscheidung.` : 'Alle Agenten sind frei.';
  return <Page title="Dashboard" lead={lead}>
    {error && <Notice>{error}</Notice>}
    {d.approvals.map((a: any) => <ApprovalCard key={a.id} a={a} done={reload} />)}
    {!ready.length && <div className="panel p-5"><h2>Noch ein Schritt bis zum Start</h2><p className="mt-1 mb-4 text-soft">Es ist kein kostenloses KI-Modell freigegeben. Bestätige einen Gratis-Tarif oder hinterlege einen Schlüssel.</p><a href="#/modelle" className="inline-flex min-h-12 items-center rounded-[10px] bg-accent px-4 font-semibold text-black">Modelle einrichten</a></div>}
    <dl className="panel grid grid-cols-3 overflow-hidden [&>*]:px-3.5 [&>*]:py-3.5 [&>*:nth-child(-n+3)]:border-b [&>*:not(:nth-child(3n))]:border-r [&>*]:border-line">
      {[['Aktive Projekte', c.active], ['Laufende Agenten', busy.length], ['Wartend', c.waiting], ['Erledigt', c.done], ['Gescheitert', c.failed, c.failed > 0], ['Anbieter bereit', ready.length]].map(([l, n, bad]) =>
        <div key={l as string} className="flex flex-col-reverse justify-end"><dt className="text-[13px] leading-tight text-soft">{l}</dt><dd className={`num text-2xl font-semibold [font-stretch:112%] ${bad ? 'text-bad' : ''}`}>{n}</dd></div>)}</dl>
    <Section title="Projekte" side={d.projects.length ? <a href="#/projekte" className="py-2 text-accent">Alle ansehen</a> : null}>
      {d.projects.length ? <div className="panel rows overflow-hidden">{d.projects.map((p: any) => <ProjectRow key={p.id} p={p} />)}</div> : <Empty action={<a href="#/neu" className="inline-flex min-h-12 items-center rounded-[10px] bg-accent px-5 font-semibold text-black">Erstes Projekt starten</a>}>Beschreibe, was du bauen willst. Die Agenten planen, programmieren und prüfen es.</Empty>}</Section>
    <Section title="Agenten" side={<a href="#/agenten" className="py-2 text-accent">Einzelheiten</a>}><div className="grid grid-cols-3 gap-2 md:grid-cols-6">{d.agents.map((a: any) => <a key={a.id} href={`#/agenten/${a.id}`} className={`panel grid justify-items-start gap-2 p-3 active:bg-raised ${a.current ? 'border-accent/70' : ''}`}><AgentMark id={a.id} active={!!a.current} size={28} /><span className="text-[13px] leading-tight">{a.role}<br /><span className={a.current ? 'text-accent' : a.status === 'Fehler' ? 'text-bad' : 'text-soft'}>{a.status}</span></span></a>)}</div></Section>
    <Section title="KI-Anbieter" side={<a href="#/verbrauch" className="py-2 text-accent">Verbrauch</a>}><div className="panel rows">{d.providers.map((p: any) => { const t = providerTone(p); return <div key={p.id} className="grid gap-2 px-4 py-3.5"><div className="flex items-center justify-between gap-3"><span className="font-medium">{PROVIDER[p.id as 'gemini']}</span><Tag tone={t.tone}>{t.text}</Tag></div>{p.configured && p.enabled && <QuotaBar q={p.quotas[0]} />}</div>; })}</div></Section>
    {d.errors.length > 0 && <Section title="Fehler der letzten 24 Stunden"><div className="panel rows">{d.errors.map((e: any) => <a key={e.id} href={e.project_id ? `#/projekte/${e.project_id}` : '#/aufgaben'} className="block px-4 py-3 text-[15px] active:bg-raised"><span className="line-clamp-3 break-words">{e.message}</span><span className="text-sm text-soft">{ago(e.created_at)}</span></a>)}</div></Section>}
    {!d.github && <div className="flex items-center justify-between gap-4 text-[15px] text-soft"><p>GitHub ist nicht verbunden. Projekte liegen nur in der Datenbank.</p><Button onClick={() => { location.hash = '/einstellungen'; }}>Verbinden</Button></div>}
  </Page>;
}
