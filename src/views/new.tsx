import { useState } from 'react';
import { call, go, readUploads, size } from '../api';
import { Button, Notice, Page } from '../ui/kit';

const TYPES = [['app', 'Web-App'], ['game2d', '2D-Spiel'], ['game3d', '3D-Spiel'], ['audio', 'Musik & Audio'], ['tool', 'Werkzeug'], ['dashboard', 'Dashboard'], ['simulation', 'Simulation']];
export function NewProject() {
  const [name, setName] = useState(''), [description, setDesc] = useState(() => { try { return localStorage.getItem('entwurf') ?? ''; } catch { return ''; } }), [type, setType] = useState('app'), [files, setFiles] = useState<File[]>([]), [err, setErr] = useState('');
  const desc = (v: string) => { setDesc(v); try { localStorage.setItem('entwurf', v); } catch { /* privater Modus */ } };
  const start = async () => {
    setErr('');
    try { const { id } = await call('/projects', { name: name.trim() || undefined, description, type, files: await readUploads(files) }); try { localStorage.removeItem('entwurf'); } catch { /* egal */ } go(`/projekte/${id}`); }
    catch (e) { setErr((e as Error).message); }
  };
  return <Page title="Neues Projekt" lead="Beschreibe Ziel, wichtigste Funktionen und Stil. Je genauer, desto weniger Korrekturrunden.">
    <div className="grid gap-5">
      <label className="grid gap-2 font-medium">Dein Auftrag<textarea className="field min-h-52 font-normal" value={description} onChange={(e) => desc(e.target.value)} placeholder="Zum Beispiel: Ein Intervall-Timer für mein Training mit großen Ziffern, Ton bei jedem Wechsel und gespeicherten Programmen." /></label>
      <fieldset><legend className="mb-2 font-medium">Art</legend><div className="flex flex-wrap gap-2">{TYPES.map(([v, l]) => <button key={v} type="button" aria-pressed={type === v} onClick={() => setType(v)} className={`min-h-11 rounded-[10px] border px-3.5 ${type === v ? 'border-accent bg-ember text-ink' : 'border-line text-soft'}`}>{l}</button>)}</div></fieldset>
      <label className="grid gap-2 font-medium"><span>Name <span className="font-normal text-soft">(sonst schlägt der Manager einen vor)</span></span><input className="field font-normal" maxLength={60} value={name} onChange={(e) => setName(e.target.value)} /></label>
      <div><label className="flex min-h-12 items-center justify-center rounded-[10px] border border-dashed border-line px-4 py-3 text-center text-soft active:bg-raised">Dateien hinzufügen: Bilder, Töne, Texte, 3D-Modelle (GLB)<input type="file" multiple className="sr-only" onChange={(e) => { const add = Array.from(e.target.files ?? []); setFiles((f) => [...f, ...add].slice(0, 12)); e.target.value = ''; }} /></label>
        {files.length > 0 && <ul className="rows panel mt-2">{files.map((f, i) => <li key={i} className="flex items-center justify-between gap-3 pl-4"><span className="truncate">{f.name} <span className="num text-sm text-soft">{size(f.size)}</span></span><Button kind="quiet" onClick={() => setFiles(files.filter((_, j) => j !== i))}>Entfernen</Button></li>)}</ul>}</div>
      {err && <Notice>{err}</Notice>}
      <Button kind="main" wide disabled={description.trim().length < 10} onClick={start}>Projekt starten</Button>
      <p className="text-sm text-soft">Dein Text und die Dateien gehen an die kostenlosen KI-Anbieter. Google darf Eingaben aus dem Gratis-Tarif zur Verbesserung seiner Produkte nutzen. Schreibe also nichts Vertrauliches hinein.</p>
    </div></Page>;
}
