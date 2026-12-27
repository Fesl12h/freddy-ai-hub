import { useEffect, useState, type ReactNode } from 'react';
import { PHASES, type Approval, type ProviderId } from '../../shared/types';
import { ago, call, go } from '../api';
import { Icon } from './icons';

export const PROVIDER: Record<ProviderId, string> = { gemini: 'Google Gemini', groq: 'Groq', openrouter: 'OpenRouter', workersai: 'Cloudflare Workers AI' };

export function Button({ children, onClick, kind = 'plain', disabled, wide, type = 'button' }: { children: ReactNode; onClick?: () => unknown; kind?: 'main' | 'plain' | 'danger' | 'quiet'; disabled?: boolean; wide?: boolean; type?: 'button' | 'submit' }) {
  const [busy, set] = useState(false);
  const look = { main: 'bg-accent text-black font-semibold active:bg-[#e2660c]', plain: 'bg-raised text-ink border border-line active:bg-line', danger: 'bg-transparent text-bad border border-bad/50 active:bg-bad/10', quiet: 'text-soft active:text-ink px-2' }[kind];
  return <button type={type} disabled={disabled || busy} onClick={async () => { if (!onClick) return; set(true); try { await onClick(); } finally { set(false); } }}
    className={`min-h-12 rounded-[10px] px-4 transition-colors disabled:opacity-45 ${wide ? 'w-full' : ''} ${look}`}>{children}</button>;
}
export const Page = ({ title, back, lead, action, children }: { title: string; back?: string; lead?: ReactNode; action?: ReactNode; children: ReactNode }) => (
  <main className="mx-auto w-full max-w-3xl px-4 pt-[calc(env(safe-area-inset-top)+18px)] pb-[calc(env(safe-area-inset-bottom)+110px)] md:pb-16">
    <header className="mb-5 flex items-start gap-2">
      {back && <a href={`#${back}`} aria-label="Zurück" className="-ml-3 grid size-11 shrink-0 place-items-center text-soft"><Icon.back /></a>}
      <div className="min-w-0 grow"><h1 className="pt-1.5 break-words">{title}</h1>{lead && <div className="mt-1.5 text-soft">{lead}</div>}</div>{action}
    </header>
    <div className="grid grid-cols-[minmax(0,1fr)] gap-7">{children}</div>
  </main>
);
export const Section = ({ title, side, children }: { title: string; side?: ReactNode; children: ReactNode }) => (
  <section><div className="mb-2.5 flex items-end justify-between gap-3"><h2>{title}</h2>{side && <div className="text-sm text-soft">{side}</div>}</div>{children}</section>
);
export const Empty = ({ children, action }: { children: ReactNode; action?: ReactNode }) => <div className="panel px-5 py-8 text-center text-soft"><p className="mx-auto max-w-sm">{children}</p>{action && <div className="mt-4">{action}</div>}</div>;
export const Loading = () => <p className="py-10 text-center text-soft" role="status">Lädt …</p>;
export const Notice = ({ tone = 'bad', children }: { tone?: 'bad' | 'warn' | 'good'; children: ReactNode }) => <div role={tone === 'bad' ? 'alert' : undefined} className={`rounded-[10px] px-4 py-3 text-[15px] ${{ bad: 'bg-bad/12 text-[#ffb3ac]', warn: 'bg-warn/12 text-[#f7d997]', good: 'bg-good/12 text-[#b4e3c5]' }[tone]}`}>{children}</div>;

export const Tag = ({ tone = 'soft', children }: { tone?: 'soft' | 'accent' | 'good' | 'bad' | 'warn'; children: ReactNode }) => (
  <span className={`inline-flex shrink-0 items-center gap-1.5 text-sm whitespace-nowrap ${{ soft: 'text-soft', accent: 'text-accent', good: 'text-good', bad: 'text-bad', warn: 'text-warn' }[tone]}`}><i className="size-1.5 rounded-full bg-current" />{children}</span>
);
export function Switch({ on, onChange, label, disabled }: { on: boolean; onChange: (v: boolean) => unknown; label: string; disabled?: boolean }) {
  return <button role="switch" aria-checked={on} aria-label={label} disabled={disabled} onClick={() => onChange(!on)} className="grid h-11 w-14 shrink-0 place-items-center disabled:opacity-40">
    <span className={`flex h-7 w-12 items-center rounded-full p-0.5 transition-colors ${on ? 'bg-accent' : 'bg-line'}`}><span className={`size-6 rounded-full bg-ink transition-transform ${on ? 'translate-x-5' : ''}`} /></span></button>;
}
export function Rail({ phase, status }: { phase: number; status: string }) {
  return <div className="rail" role="img" aria-label={`Phase ${phase} von 10: ${PHASES[phase - 1]}`}>
    {PHASES.map((p, i) => <i key={p} className={status === 'done' || i + 1 < phase ? 'full' : i + 1 === phase ? (status === 'active' ? 'run' : 'stop') : ''} />)}</div>;
}
export const projectState = (p: any): { tone: 'accent' | 'good' | 'warn' | 'bad' | 'soft'; text: string } =>
  p.status === 'done' ? { tone: 'good', text: p.publish_state === 'live' ? 'Veröffentlicht' : 'Fertig' } : p.status === 'paused' ? { tone: 'soft', text: 'Pausiert' } : p.status === 'blocked' ? { tone: 'bad', text: 'Braucht dich' }
    : p.waiting_until > Date.now() ? { tone: 'warn', text: 'Wartet auf Kontingent' } : { tone: 'accent', text: PHASES[p.phase - 1] };
export function ProjectRow({ p }: { p: any }) {
  const s = projectState(p);
  return <a href={`#/projekte/${p.id}`} className="block px-4 py-4 active:bg-raised">
    <div className="flex items-baseline justify-between gap-3"><h3 className="truncate text-base">{p.name}</h3><Tag tone={s.tone}>{s.text}</Tag></div>
    <p className="mt-0.5 mb-3 truncate text-sm text-soft">{p.status === 'blocked' ? p.pause_reason : p.running_title ?? `${p.tasks_done} von ${p.tasks_total} Aufgaben erledigt, ${ago(p.updated_at)}`}</p>
    <Rail phase={p.phase} status={p.status} /></a>;
}

export function Sheet({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  useEffect(() => { const k = (e: KeyboardEvent) => e.key === 'Escape' && onClose(); addEventListener('keydown', k); document.body.style.overflow = 'hidden'; return () => { removeEventListener('keydown', k); document.body.style.overflow = ''; }; }, [onClose]);
  return <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/65 md:items-center" onClick={(e) => e.target === e.currentTarget && onClose()}>
    <div role="dialog" aria-modal="true" aria-label={title} className="sheet max-h-[88dvh] w-full max-w-xl overflow-y-auto rounded-t-[20px] border border-line bg-panel px-5 pt-4 pb-[calc(env(safe-area-inset-bottom)+20px)] md:rounded-[20px]">
      <div className="mb-3 flex items-center justify-between gap-3"><h2 className="text-xl">{title}</h2><button aria-label="Schließen" onClick={onClose} className="-mr-2 grid size-11 place-items-center text-soft"><Icon.close /></button></div>{children}</div></div>;
}
export function ApprovalCard({ a, done }: { a: Approval; done: () => unknown }) {
  const [err, setErr] = useState('');
  const decide = async (approve: boolean) => { try { await call(`/approvals/${a.id}`, { approve }); if (approve && a.kind === 'delete_project') go('/projekte'); await done(); } catch (e) { setErr((e as Error).message); } };
  return <div className="rounded-[14px] border border-accent/60 bg-ember/40 p-4"><h3 className="text-base">{a.title}</h3><p className="mt-1 mb-4 text-[15px] break-words whitespace-pre-line text-soft">{a.detail}</p>{err && <div className="mb-3"><Notice>{err}</Notice></div>}
    <div className="grid grid-cols-2 gap-2.5"><Button onClick={() => decide(false)}>Ablehnen</Button><Button kind={a.kind === 'delete_project' ? 'danger' : 'main'} onClick={() => decide(true)}>{{ delete_project: 'Löschen', publish: 'Veröffentlichen', change_access: 'Zugriff ändern' }[a.kind]}</Button></div></div>;
}

const inline = (s: string): ReactNode[] => s.split(/(\*\*[^*]+\*\*|`[^`]+`)/g).map((x, i) => x.startsWith('**') ? <strong key={i} className="font-semibold text-ink">{x.slice(2, -2)}</strong> : x.startsWith('`') && x.length > 2 ? <code key={i} className="font-mono text-[.9em] text-ink">{x.slice(1, -1)}</code> : x);
/** Markdown ohne HTML-Einbettung: Text der Modelle kann hier nichts ausführen. */
export function Md({ text }: { text: string }) {
  const out: ReactNode[] = []; const L = text.split('\n');
  for (let i = 0; i < L.length; i++) {
    const l = L[i];
    if (/^```/.test(l)) { const b = []; while (++i < L.length && !/^```/.test(L[i])) b.push(L[i]); out.push(<pre key={i} className="overflow-x-auto rounded-lg bg-bg p-3 font-mono text-[13px]">{b.join('\n')}</pre>); }
    else if (/^\|/.test(l)) { const b = [l]; while (L[i + 1]?.startsWith('|')) b.push(L[++i]); const r = b.filter((x) => !/^\|[\s:|-]+\|?$/.test(x)).map((x) => x.replace(/^\||\|\s*$/g, '').split('|')); out.push(<div key={i} className="overflow-x-auto"><table className="text-sm"><tbody>{r.map((c, j) => <tr key={j} className="border-b border-line">{c.map((d, k) => <td key={k} className={`py-1.5 pr-4 align-top ${j ? '' : 'font-semibold text-ink'}`}>{inline(d.trim())}</td>)}</tr>)}</tbody></table></div>); }
    else if (/^#{1,6}\s/.test(l)) out.push(<h3 key={i} className="pt-2 text-base text-ink">{inline(l.replace(/^#+\s/, ''))}</h3>);
    else if (/^\s*([-*•]|\d+\.)\s/.test(l)) out.push(<div key={i} className="grid grid-cols-[1.4rem_minmax(0,1fr)]"><span className="num text-accent">{l.match(/\d+\./)?.[0] && /^\s*\d/.test(l) ? l.match(/\d+/)![0] : '–'}</span><span>{inline(l.replace(/^\s*([-*•]|\d+\.)\s/, ''))}</span></div>);
    else if (l.trim()) out.push(<p key={i}>{inline(l)}</p>);
  }
  return <div className="grid grid-cols-[minmax(0,1fr)] gap-2 text-[15px] break-words text-soft">{out}</div>;
}
