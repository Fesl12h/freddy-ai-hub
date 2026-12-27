import { useCallback, useEffect, useState } from 'react';
import { call, useRoute } from './api';
import { Icon } from './ui/icons';
import { Button, Loading, Notice, Sheet } from './ui/kit';
import { Dashboard } from './views/dashboard';
import { NewProject } from './views/new';
import { ProjectList, ProjectView } from './views/projects';
import { Agents, AgentView } from './views/agents';
import { Models } from './views/models';
import { Queue } from './views/queue';
import { CodeView, Files } from './views/files';
import { Usage } from './views/usage';
import { SettingsView } from './views/settings';

const NAV = [
  ['', 'Dashboard', Icon.home], ['neu', 'Neues Projekt', Icon.plus], ['projekte', 'Meine Projekte', Icon.projects], ['agenten', 'KI-Agenten', Icon.agents], ['modelle', 'Modellverwaltung', Icon.models],
  ['aufgaben', 'Aufgabenwarteschlange', Icon.queue], ['dateien', 'Projektdateien', Icon.files], ['code', 'Code-Übersicht', Icon.code], ['verbrauch', 'Verbrauch & Limits', Icon.usage], ['einstellungen', 'Einstellungen', Icon.settings],
] as const;

export function App() {
  const [session, setSession] = useState<{ ready: boolean; authed: boolean } | null>(null), [err, setErr] = useState('');
  const check = useCallback(() => call('/session').then((s) => { setSession(s); setErr(''); }).catch((e) => setErr(e.message)), []);
  useEffect(() => { check(); const out = () => setSession((s) => s && { ...s, authed: false }); addEventListener('freddy:logout', out); return () => removeEventListener('freddy:logout', out); }, [check]);
  if (err) return <div className="mx-auto max-w-sm px-5 pt-[30dvh] text-center"><Notice>{err}</Notice><div className="mt-4"><Button onClick={check}>Erneut versuchen</Button></div></div>;
  if (!session) return <div className="pt-[35dvh]"><Loading /></div>;
  return session.authed ? <Shell /> : <Login ready={session.ready} done={check} />;
}

const Logo = ({ big }: { big?: boolean }) => <div className={`flex items-center gap-3 ${big ? 'text-[2rem]' : 'text-lg'}`}><img src="/icon.svg" alt="" className={big ? 'size-14 rounded-xl border border-line' : 'size-9 rounded-lg border border-line'} /><span className="leading-none font-bold tracking-tight [font-stretch:118%]">FREDDY<br /><span className="font-medium text-soft">AI HUB</span></span></div>;

function Login({ ready, done }: { ready: boolean; done: () => unknown }) {
  const [password, set] = useState(''), [err, setErr] = useState('');
  return <main className="mx-auto flex min-h-dvh max-w-sm flex-col justify-center gap-8 px-5 py-10"><Logo big />
    {ready ? <form className="grid gap-3" onSubmit={async (e) => { e.preventDefault(); setErr(''); try { await call('/login', { password }); await done(); } catch (x) { setErr((x as Error).message); } }}>
      <label className="grid gap-2">Passwort<input className="field" type="password" autoComplete="current-password" value={password} onChange={(e) => set(e.target.value)} required /></label>
      {err && <Notice>{err}</Notice>}<Button kind="main" type="submit" wide>Anmelden</Button></form>
      : <div className="grid gap-4"><Notice tone="warn">Dein Hub läuft, aber es fehlt noch ein Passwort.</Notice><p className="text-soft">Öffne im Cloudflare-Dashboard <b className="text-ink">Workers &amp; Pages › freddy-ai-hub › Settings › Variables and Secrets</b>. Lege dort ein Secret mit dem Namen <code className="font-mono text-ink">APP_PASSWORD</code> und mindestens 12 Zeichen an.</p><Button onClick={done} kind="main" wide>Ich habe es angelegt</Button></div>}
  </main>;
}

function Shell() {
  const r = useRoute(), [more, setMore] = useState(false), at = r[0] ?? '';
  const close = useCallback(() => setMore(false), []);
  useEffect(close, [r.join('/'), close]);
  const view = (() => {
    switch (at) {
      case '': return <Dashboard />; case 'neu': return <NewProject />; case 'projekte': return r[1] ? <ProjectView key={r[1]} id={r[1]} /> : <ProjectList />;
      case 'agenten': return r[1] ? <AgentView id={r[1]} /> : <Agents />; case 'modelle': return <Models />; case 'aufgaben': return <Queue />;
      case 'dateien': return <Files id={r[1]} />; case 'code': return <CodeView id={r[1]} path={r.slice(2).map(decodeURIComponent).join('/')} />; case 'verbrauch': return <Usage />; case 'einstellungen': return <SettingsView />;
      default: return <Dashboard />;
    }
  })();
  const Item = ({ i, label }: { i: number; label: string }) => { const [path, , Ic] = NAV[i], on = at === path; return <a href={`#/${path}`} aria-current={on ? 'page' : undefined} className={`flex min-h-14 flex-col items-center justify-center gap-0.5 text-xs ${on ? 'text-accent' : 'text-soft'}`}><Ic />{label}</a>; };
  return <div className="md:grid md:grid-cols-[250px_minmax(0,1fr)]">
    <nav aria-label="Hauptmenü" className="sticky top-0 hidden h-dvh flex-col gap-1 overflow-y-auto border-r border-line p-4 md:flex"><div className="mb-6 px-2 pt-2"><Logo /></div>
      {NAV.map(([p, l, Ic]) => <a key={p} href={`#/${p}`} aria-current={at === p ? 'page' : undefined} className={`flex min-h-11 items-center gap-3 rounded-lg px-3 ${at === p ? 'bg-raised text-ink [&_svg]:text-accent' : 'text-soft'}`}><Ic />{l}</a>)}</nav>
    <div className="min-w-0">{view}</div>
    <nav aria-label="Hauptmenü" className="fixed inset-x-0 bottom-0 z-40 border-t border-line bg-bg/95 pb-[env(safe-area-inset-bottom)] backdrop-blur md:hidden"><div className="mx-auto grid max-w-lg grid-cols-5 items-center">
      <Item i={0} label="Dashboard" /><Item i={2} label="Projekte" />
      <a href="#/neu" aria-label="Neues Projekt" className="mx-auto grid size-12 place-items-center rounded-[14px] bg-accent text-black active:bg-[#e2660c]"><Icon.plus size={26} /></a>
      <Item i={3} label="Agenten" />
      <button onClick={() => setMore(true)} className={`flex min-h-14 flex-col items-center justify-center gap-0.5 text-xs ${['modelle', 'aufgaben', 'dateien', 'code', 'verbrauch', 'einstellungen'].includes(at) ? 'text-accent' : 'text-soft'}`}><Icon.more />Mehr</button></div></nav>
    {more && <Sheet title="Alle Bereiche" onClose={close}><div className="rows -mx-1">{NAV.map(([p, l, Ic]) => <a key={p} href={`#/${p}`} onClick={close} className={`flex min-h-13 items-center gap-4 px-1 ${at === p ? 'text-accent' : ''}`}><Ic />{l}</a>)}</div></Sheet>}
  </div>;
}
