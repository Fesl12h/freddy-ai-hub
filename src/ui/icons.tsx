import type { AgentId } from '../../shared/types';
const S = ({ d, size = 22, children }: { d?: string; size?: number; children?: React.ReactNode }) => (
  <svg viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="square" aria-hidden="true">{d && <path d={d} />}{children}</svg>
);
export const Icon = {
  home: () => <S d="M4 4h7v9H4zM13 4h7v5h-7zM13 11h7v9h-7zM4 15h7v5H4z" />,
  plus: ({ size }: { size?: number }) => <S size={size} d="M12 5v14M5 12h14" />,
  projects: () => <S d="M4 7h6l2 2h8v10H4z" />,
  agents: () => <S d="M12 8V5M6 16l-2 3M18 16l2 3"><circle cx="12" cy="12.5" r="4.5" /><circle cx="12" cy="3.5" r="1.5" /></S>,
  models: () => <S d="M7 7h10v10H7zM10 3v4M14 3v4M10 17v4M14 17v4M3 10h4M3 14h4M17 10h4M17 14h4" />,
  queue: () => <S d="M4 6h16M4 12h11M4 18h7M18 15v6M15 18h6" />,
  files: () => <S d="M7 3h7l4 4v14H7zM14 3v4h4" />,
  code: () => <S d="M9 7l-5 5 5 5M15 7l5 5-5 5" />,
  usage: () => <S d="M4 20V10M10 20V4M16 20v-7M21 20H3" />,
  settings: () => <S d="M4 7h9M17 7h3M4 17h3M11 17h9"><circle cx="15" cy="7" r="2" /><circle cx="9" cy="17" r="2" /></S>,
  more: () => <S d="M5 7h14M5 12h14M5 17h14" />,
  back: () => <S d="M14 6l-6 6 6 6" />,
  chevron: () => <S size={18} d="M10 7l5 5-5 5" />,
  close: () => <S d="M6 6l12 12M18 6L6 18" />,
};
/** Sechs Symbole nach einer Regel: ein Knoten (gefüllt) und die Bahn, auf der er arbeitet. */
const A: Record<AgentId, React.ReactNode> = {
  manager: <><path d="M16 16L6 7M16 16l10-9M16 16v11" /><circle cx="6" cy="7" r="2.5" /><circle cx="26" cy="7" r="2.5" /><circle cx="16" cy="27" r="2.5" /><circle className="dot" cx="16" cy="16" r="4.5" /></>,
  developer: <><path d="M11 8l-7 8 7 8M21 8l7 8-7 8" /><circle className="dot" cx="16" cy="16" r="3.5" /></>,
  designer: <><path d="M5 25C5 12 13 5 27 5" /><path d="M5 25h8M27 5v8" /><circle className="dot" cx="11.5" cy="11.5" r="3.5" /></>,
  game: <><path d="M12 5h8v7h7v8h-7v7h-8v-7H5v-8h7z" /><circle className="dot" cx="16" cy="16" r="3.5" /></>,
  tester: <><circle cx="14" cy="14" r="9" /><path d="M21 21l7 7" /><circle className="dot" cx="14" cy="14" r="3.5" /></>,
  auditor: <><path d="M16 4l11 4v8c0 6-4 10-11 13C9 26 5 22 5 16V8z" /><circle className="dot" cx="16" cy="15" r="3.5" /></>,
};
export const AgentMark = ({ id, active, size = 32 }: { id: AgentId; active?: boolean; size?: number }) => (
  <svg viewBox="0 0 32 32" width={size} height={size} fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true" className={active ? 'text-ink [&_.dot]:fill-accent [&_.dot]:stroke-accent' : 'text-soft [&_.dot]:fill-soft'}>{A[id]}</svg>
);
