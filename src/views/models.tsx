import { useState } from 'react';
import { ago, call, clock, nf, useData } from '../api';
import { Button, Loading, Notice, Page, PROVIDER, Section, Switch, Tag } from '../ui/kit';
import { providerTone } from './dashboard';

const HELP: Record<string, { key: string; url: string; site: string; confirm: string }> = {
  gemini: { key: 'GEMINI_API_KEY', url: 'https://aistudio.google.com/apikey', site: 'Google AI Studio', confirm: 'Mein Google-Projekt hat keine Abrechnung aktiviert' },
  groq: { key: 'GROQ_API_KEY', url: 'https://console.groq.com/keys', site: 'Groq Console', confirm: 'Ich nutze den kostenlosen Groq-Plan' },
  openrouter: { key: 'OPENROUTER_API_KEY', url: 'https://openrouter.ai/settings/keys', site: 'OpenRouter', confirm: '' },
  workersai: { key: '', url: '', site: '', confirm: 'Mein Cloudflare-Konto ist im Gratis-Tarif (Workers Free)' },
};
const ROUTES: Record<string, [string, string]> = { plan: ['Planung', 'Analyse und Aufgabenplan'], design: ['Konzept und Gestaltung', 'Spielregeln, Farben, Aufbau'], code: ['Programmierung', 'Code und Korrekturen'], review: ['Prüfung', 'Durchsicht und Sicherheit'] };
export function Models() {
  const { data: d, error, reload } = useData('/models', 15_000), [msg, setMsg] = useState<{ t: 'bad' | 'good'; m: string } | null>(null), [all, setAll] = useState(false);
  const run = async (path: string, body: unknown, ok?: string) => { try { await call(path, body); if (ok) setMsg({ t: 'good', m: ok }); await reload(); } catch (e) { setMsg({ t: 'bad', m: (e as Error).message }); } };
  if (!d) return <Page title="Modellverwaltung">{error ? <Notice>{error}</Notice> : <Loading />}</Page>;
  const free = d.models.filter((m: any) => m.free), usable = free.filter((m: any) => m.quality > 3);
  return <Page title="Modellverwaltung" lead="Es laufen ausschließlich kostenlose Modelle. Bezahlte kann der Hub nicht aufrufen.">
    {msg && <Notice tone={msg.t}>{msg.m}</Notice>}
    <Section title="Anbieter"><div className="grid gap-3">{d.providers.map((p: any) => { const h = HELP[p.id], t = providerTone(p); return <div key={p.id} className="panel p-4"><div className="flex items-center justify-between gap-3"><div className="min-w-0"><h3 className="text-base">{PROVIDER[p.id as 'groq']}</h3><Tag tone={t.tone}>{t.text}</Tag></div>{p.configured && <Switch on={p.enabled} label={`${PROVIDER[p.id as 'groq']} benutzen`} onChange={(v) => run(`/providers/${p.id}`, { enabled: v })} />}</div>
      {!p.configured ? <p className="mt-3 text-[15px] text-soft">{h.key ? <>Hole einen kostenlosen Schlüssel bei <a className="text-accent" href={h.url} target="_blank" rel="noopener">{h.site}</a> und lege ihn in Cloudflare als Secret <code className="font-mono text-[14px] text-ink">{h.key}</code> an.</> : 'Die Anbindung fehlt in dieser Installation.'}</p> : <>
        {h.confirm && p.enabled && <div className="mt-3 flex items-center justify-between gap-3 border-t border-line pt-2"><span className="text-[15px]">{h.confirm}</span><Switch on={p.freeConfirmed} label={h.confirm} onChange={(v) => run(`/providers/${p.id}`, { freeConfirmed: v })} /></div>}
        {p.id === 'openrouter' && <p className="mt-3 text-[15px] text-soft">Kostenlos wird technisch erzwungen: nur Modelle mit Preis 0, jede Anfrage mit Höchstpreis 0.</p>}
        {(p.status === 'error' || p.message) && <p className={`mt-2 text-sm break-words ${p.status === 'error' ? 'text-[#ffb3ac]' : 'text-soft'}`}>{p.message}{p.checked_at ? `, ${ago(p.checked_at)}` : ''}</p>}</>}</div>; })}
      <Button onClick={() => run('/models/refresh', {}, 'Modell-Listen neu geladen.')}>Modelle neu laden und Verbindung prüfen</Button></div></Section>
    <Section title="Zuordnung"><div className="panel rows">{Object.entries(d.routes).map(([k, r]: any) => <div key={k} className="grid gap-2.5 p-4"><div><h3 className="text-base">{ROUTES[k][0]}</h3><p className="text-sm text-soft">{ROUTES[k][1]}</p></div>
      <label className="grid gap-1.5 text-sm text-soft">Anbieter zuerst<select className="field text-ink" value={r.order[0]} onChange={(e) => run(`/routes/${k}`, { order: [e.target.value, ...r.order.filter((x: string) => x !== e.target.value)] })}>{r.order.slice().sort().map((o: string) => <option key={o} value={o}>{PROVIDER[o as 'groq']}</option>)}</select></label>
      <label className="grid gap-1.5 text-sm text-soft">Bevorzugtes Modell<select className="field text-ink" value={r.pinned ?? ''} onChange={(e) => run(`/routes/${k}`, { pinned: e.target.value })}><option value="">Automatisch wählen</option>{usable.map((m: any) => <option key={`${m.provider}|${m.id}`} value={`${m.provider}|${m.id}`}>{m.id}</option>)}</select></label></div>)}</div></Section>
    <Section title="Kostenlose Modelle" side={`${usable.length} nutzbar`}>{free.length ? <><div className="panel rows">{(all ? free : usable).slice(0, all ? 200 : 12).map((m: any) => <div key={`${m.provider}${m.id}`} className="flex items-center justify-between gap-2 py-2.5 pr-1.5 pl-4"><div className="min-w-0"><p className="break-words">{m.id}</p><p className="num text-sm text-soft">{PROVIDER[m.provider as 'groq']}, Qualität {String(m.quality).replace('.', ',')}/10, Kontext {nf(m.context / 1000)}k{m.cooldown_until > Date.now() ? <span className="text-warn">, Pause bis {clock(m.cooldown_until)}</span> : ''}</p></div><Switch on={!!m.enabled} label={`${m.id} benutzen`} onChange={(v) => run('/models/toggle', { provider: m.provider, id: m.id, enabled: v })} /></div>)}</div>{(free.length > usable.length || usable.length > 12) && <div className="mt-2"><Button kind="quiet" onClick={() => setAll(!all)}>{all ? 'Weniger zeigen' : `Alle ${free.length} zeigen`}</Button></div>}</> : <p className="text-soft">Noch keine Modelle geladen. Hinterlege einen Schlüssel und lade die Liste neu.</p>}</Section>
  </Page>;
}
