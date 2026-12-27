import { useMemo, useState } from 'react';
import { ago, call, exportProject, go, readUploads, size, useData } from '../api';
import { Button, Empty, Loading, Notice, Page, Section } from '../ui/kit';

function Picker({ id, base }: { id?: string; base: string }) {
  const { data } = useData<any[]>('/projects');
  if (!data) return <Loading />;
  if (!data.length) return <Empty>Lege zuerst ein Projekt an.</Empty>;
  return <label className="grid gap-2 text-sm text-soft">Projekt<select className="field text-ink" value={id ?? ''} onChange={(e) => go(`${base}/${e.target.value}`)}><option value="" disabled>Projekt wählen</option>{data.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>;
}
const who: Record<string, string> = { user: 'du', manager: 'Manager', developer: 'Developer', designer: 'Designer' };

export function Files({ id }: { id?: string }) {
  const { data: d, error, reload } = useData(id ? `/projects/${id}` : null), { data: h } = useData<any[]>(id ? `/projects/${id}/history` : null), [err, setErr] = useState('');
  const up = async (l: FileList | null) => { if (!l?.length) return; setErr(''); try { await call(`/projects/${id}/files`, { files: await readUploads(l) }); await reload(); } catch (e) { setErr((e as Error).message); } };
  return <Page title="Projektdateien"><Picker id={id} base="/dateien" />{(err || error) && <Notice>{err || error}</Notice>}
    {id && (!d ? !error && <Loading /> : <>
      <div className="flex flex-wrap gap-2.5"><label className="inline-flex min-h-12 items-center rounded-[10px] bg-accent px-4 font-semibold text-black active:bg-[#e2660c]">Datei hochladen<input type="file" multiple className="sr-only" onChange={(e) => { up(e.target.files); e.target.value = ''; }} /></label><Button disabled={!d.files.length} onClick={() => exportProject(id)}>Als ZIP sichern</Button></div>
      <Section title="Dateien" side={size(d.files.reduce((n: number, f: any) => n + f.size, 0))}>{d.files.length ? <div className="panel rows overflow-hidden">{d.files.map((f: any) => { const inner = <><span className="min-w-0 break-all">{f.path}</span><span className="num shrink-0 text-right text-sm text-soft">{size(f.size)}<br />{who[f.updated_by] ?? f.updated_by}, {ago(f.updated_at)}</span></>, cl = 'flex items-center justify-between gap-4 px-4 py-3'; return f.encoding === 'utf8' ? <a key={f.path} href={`#/code/${id}/${f.path.split('/').map(encodeURIComponent).join('/')}`} className={`${cl} active:bg-raised`}>{inner}</a> : <div key={f.path} className={cl}>{inner}</div>; })}</div> : <Empty>Noch keine Dateien.</Empty>}</Section>
      {!!h?.length && <Section title="Änderungsverlauf"><div className="panel rows">{h.slice(0, 60).map((x) => <div key={x.id} className="flex justify-between gap-4 px-4 py-2.5 text-[15px]"><span className="min-w-0 break-all">{x.path}</span><span className="shrink-0 text-right text-sm text-soft">{x.action}, {who[x.agent] ?? x.agent}<br />{ago(x.created_at)}</span></div>)}</div></Section>}
    </>)}</Page>;
}

const TOK = /(\/\*[\s\S]*?\*\/|<!--[\s\S]*?-->|\/\/[^\n]*)|("(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|`(?:\\.|[^`\\])*`)|\b(import|export|from|const|let|var|function|return|if|else|for|while|class|extends|new|async|await|try|catch|finally|throw|switch|case|break|continue|default|typeof|of|in|this|null|true|false|undefined)\b|(#[0-9a-fA-F]{3,8}\b|\b\d[\d.]*(?:px|rem|em|%|vh|dvh|s|ms|deg|fr)?\b)|(<\/?[a-zA-Z][\w-]*)/g;
const COL = ['', 'text-[#8a8f97]', 'text-[#a9d6b5]', 'text-accent', 'text-[#f0bd57]', 'text-[#9fc3e6]'];
function highlight(code: string) {
  if (code.length > 120_000) return code;
  const out: React.ReactNode[] = []; let last = 0;
  for (const m of code.matchAll(TOK)) { if (m.index > last) out.push(code.slice(last, m.index)); out.push(<span key={m.index} className={COL[[1, 2, 3, 4, 5].find((i) => m[i] !== undefined)!]}>{m[0]}</span>); last = m.index + m[0].length; }
  out.push(code.slice(last)); return out;
}
export function CodeView({ id, path }: { id?: string; path: string }) {
  const { data: d, error } = useData(id ? `/projects/${id}` : null);
  const files = d?.files.filter((f: any) => f.encoding === 'utf8') ?? [], cur = path || files.find((f: any) => f.path === 'index.html')?.path || files[0]?.path;
  const { data: f, error: e2 } = useData(id && cur ? `/projects/${id}/file?path=${encodeURIComponent(cur)}` : null), [wrap, setWrap] = useState(false), [copied, setCopied] = useState(false);
  const html = useMemo(() => (f ? highlight(f.content) : null), [f]), lines = f ? f.content.split('\n').length : 0;
  return <Page title="Code-Übersicht"><div className="grid gap-3"><Picker id={id} base="/code" />{(error || e2) && <Notice>{error || e2}</Notice>}
    {files.length > 0 && <label className="grid gap-2 text-sm text-soft">Datei<select className="field text-ink" value={cur} onChange={(e) => go(`/code/${id}/${e.target.value.split('/').map(encodeURIComponent).join('/')}`)}>{files.map((x: any) => <option key={x.path}>{x.path}</option>)}</select></label>}</div>
    {id && d && !files.length && <Empty>Dieses Projekt hat noch keinen Code.</Empty>}
    {f && <div><div className="mb-2 flex items-center justify-between gap-2 text-sm text-soft"><span className="num">{lines} Zeilen, {size(f.size)}</span><span className="flex"><Button kind="quiet" onClick={() => setWrap(!wrap)}>{wrap ? 'Nicht umbrechen' : 'Umbrechen'}</Button><Button kind="quiet" onClick={async () => { await navigator.clipboard.writeText(f.content); setCopied(true); setTimeout(() => setCopied(false), 1500); }}>{copied ? 'Kopiert' : 'Kopieren'}</Button></span></div>
      <div className="panel flex overflow-hidden font-mono text-[13px] leading-[1.55]">{!wrap && <pre aria-hidden="true" className="num shrink-0 border-r border-line px-2.5 py-3 text-right text-[#7d828a] select-none">{Array.from({ length: lines }, (_, i) => i + 1).join('\n')}</pre>}<pre className={`min-w-0 grow p-3 ${wrap ? 'break-words whitespace-pre-wrap' : 'overflow-x-auto'}`}><code>{html}</code></pre></div></div>}
  </Page>;
}
