import { nf, useData } from '../api';
import { Empty, Loading, Notice, Page, PROVIDER, Section, Tag } from '../ui/kit';
import { providerTone, QuotaBar } from './dashboard';

export function Usage() {
  const { data: d, error } = useData('/usage', 15_000);
  if (!d) return <Page title="Verbrauch & Limits">{error ? <Notice>{error}</Notice> : <Loading />}</Page>;
  const days = [...new Set(d.days.map((x: any) => x.day))] as string[];
  return <Page title="Verbrauch & Limits" lead="Gemessen heißt: vom Anbieter gemeldet. Geschätzt heißt: vom Hub berechnet, weil der Anbieter nichts meldet.">
    <div className="panel flex items-center justify-between gap-4 p-4"><div><h2>Kosten</h2><p className="text-[15px] text-soft">Bezahlte Modelle sind gesperrt. Der Hub kann kein Guthaben kaufen.</p></div><span className="num text-2xl font-semibold whitespace-nowrap">0 €</span></div>
    <Section title="Heute" side="Tag nach UTC"><div className="grid gap-3">{d.providers.filter((p: any) => p.configured).map((p: any) => { const t = providerTone(p), u = p.usage; return <div key={p.id} className="panel grid gap-3 p-4"><div className="flex items-center justify-between gap-3"><h3 className="text-base">{PROVIDER[p.id as 'groq']}</h3><Tag tone={t.tone}>{t.text}</Tag></div>
      {p.quotas.map((q: any) => <QuotaBar key={q.label} q={q} />)}
      <dl className="num grid grid-cols-2 gap-x-4 gap-y-1 text-[15px] [&_dd]:text-right [&_dt]:text-soft"><dt>Anfragen</dt><dd>{nf(u.requests)}{u.errors ? `, davon ${nf(u.errors)} mit Fehler` : ''}</dd><dt>Token, gemessen</dt><dd>{nf(u.in_measured + u.out_measured)}</dd><dt>Token, geschätzt</dt><dd>{nf(u.in_estimated + u.out_estimated)}</dd></dl></div>; })}
      {!d.providers.some((p: any) => p.configured) && <Empty>Noch kein Anbieter eingerichtet.</Empty>}</div></Section>
    <Section title="Letzte 14 Tage">{days.length ? <div className="grid gap-4">{days.map((day) => <div key={day}><h3 className="mb-1.5 text-base">{new Date(`${day}T12:00:00Z`).toLocaleDateString('de-DE', { weekday: 'long', day: 'numeric', month: 'long' })}</h3><div className="panel rows">{d.days.filter((x: any) => x.day === day).map((x: any) => <div key={x.provider + x.model} className="flex justify-between gap-4 px-4 py-2.5 text-[15px]"><span className="min-w-0 break-words">{x.model}</span><span className="num shrink-0 text-right text-sm text-soft">{nf(x.requests)} Anfragen<br />{nf(x.in_measured + x.out_measured + x.in_estimated + x.out_estimated)} Token</span></div>)}</div></div>)}</div> : <Empty>Noch kein Verbrauch.</Empty>}</Section>
  </Page>;
}
