import type { AgentId, AgentInfo } from '../../shared/types';

export const AGENTS: Record<AgentId, AgentInfo> = {
  manager: { id: 'manager', name: 'Master Manager', role: 'Steuerung', route: 'plan', mayWrite: false, description: 'Analysiert deinen Auftrag, zerlegt ihn in Aufgaben, verteilt sie und führt die Ergebnisse zusammen.' },
  developer: { id: 'developer', name: 'Lead Developer', role: 'Entwicklung', route: 'code', mayWrite: true, description: 'Schreibt den Programmcode, verbindet die Bausteine und behebt gemeldete Fehler.' },
  designer: { id: 'designer', name: 'UI/UX Designer', role: 'Gestaltung', route: 'design', mayWrite: true, description: 'Legt Farben, Schrift, Aufbau und Bedienung fest und zeichnet Grafiken als SVG und CSS.' },
  game: { id: 'game', name: 'Game & Product Designer', role: 'Konzept', route: 'design', mayWrite: false, description: 'Macht aus Spielideen genaue Regeln, Werte und technische Anforderungen.' },
  tester: { id: 'tester', name: 'QA Tester', role: 'Prüfung', route: 'review', mayWrite: false, description: 'Prüft Code, startet die App im Browser, bedient sie und meldet Fehler zurück.' },
  auditor: { id: 'auditor', name: 'Security & Code Auditor', role: 'Sicherheit', route: 'review', mayWrite: false, description: 'Sucht Sicherheitslücken, unsichere Pakete, Zugangsdaten und Datenschutzprobleme.' },
};

const EXT = /\.(html|css|js|mjs|json|svg|md|txt|webmanifest|glsl|vert|frag)$/i;
/** Rechte je Agent: wer darf welche Dateien schreiben. Alle anderen lesen nur. */
export function mayWritePath(agent: AgentId, path: string): boolean {
  if (!AGENTS[agent].mayWrite) return false;
  return agent === 'developer' ? true : /\.(css|svg|html|json|webmanifest)$/i.test(path);
}
export function checkPath(path: string): string | null {
  if (!path || path.length > 120) return 'Pfad leer oder zu lang';
  if (!/^[A-Za-z0-9][A-Za-z0-9._\-/]*$/.test(path)) return 'Unerlaubte Zeichen im Pfad';
  if (path.split('/').some((p) => p === '' || p.startsWith('.'))) return 'Unerlaubter Ordner im Pfad';
  if (!EXT.test(path)) return 'Dateityp nicht erlaubt';
  return null;
}
