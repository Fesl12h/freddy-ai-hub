import { useState } from 'react';
import { call, useData } from '../api';
import { Empty, Loading, Notice, Page, Section } from '../ui/kit';
import { TaskRow } from './projects';

export function Queue() {
  const { data, error, reload } = useData<any[]>('/tasks', 4000), [err, setErr] = useState('');
  if (!data) return <Page title="Aufgabenwarteschlange">{error ? <Notice>{error}</Notice> : <Loading />}</Page>;
  const g = (s: string[]) => data.filter((t) => s.includes(t.status)), open = g(['queued', 'waiting']);
  const prio = async (id: string, priority: number) => { try { await call(`/tasks/${id}/priority`, { priority }); await reload(); } catch (e) { setErr((e as Error).message); } };
  return <Page title="Aufgabenwarteschlange" lead="Es läuft immer eine Aufgabe zur Zeit. Das schont die kostenlosen Limits.">{(err || error) && <Notice>{err || error}</Notice>}
    <Section title="Läuft">{g(['running']).length ? <div className="panel rows overflow-hidden">{g(['running']).map((t) => <TaskRow key={t.id} t={t} project />)}</div> : <Empty>Gerade arbeitet kein Agent.</Empty>}</Section>
    {open.length > 0 && <Section title="Wartet" side={open.length}><div className="panel rows overflow-hidden">{open.map((t) => <div key={t.id}><TaskRow t={t} project /><div className="flex gap-1 px-4 pb-3 pl-[54px] text-sm" role="group" aria-label="Priorität">{([[80, 'Zuerst'], [50, 'Normal'], [20, 'Später']] as const).map(([v, l]) => { const on = v === 80 ? t.priority > 60 : v === 20 ? t.priority < 50 : t.priority >= 50 && t.priority <= 60; return <button key={v} aria-pressed={on} onClick={() => prio(t.id, v)} className={`min-h-11 rounded-lg px-3 ${on ? 'bg-raised text-ink' : 'text-soft'}`}>{l}</button>; })}</div></div>)}</div></Section>}
    {g(['failed']).length > 0 && <Section title="Gescheitert"><div className="panel rows overflow-hidden">{g(['failed']).map((t) => <TaskRow key={t.id} t={t} project />)}</div></Section>}
    {g(['done']).length > 0 && <Section title="Zuletzt erledigt"><div className="panel rows overflow-hidden">{g(['done']).slice(0, 40).map((t) => <TaskRow key={t.id} t={t} project />)}</div></Section>}
  </Page>;
}
