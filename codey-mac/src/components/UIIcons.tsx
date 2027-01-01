import React from 'react'

export type IconName =
  | 'phone' | 'activity' | 'add' | 'alert' | 'archive' | 'bell' | 'book' | 'bot' | 'chat' | 'check' | 'chevron' | 'close' | 'disclosure'
  | 'clock' | 'code' | 'copy' | 'edit' | 'file' | 'folder' | 'folder-open' | 'key' | 'link' | 'mic' | 'more' | 'panel' | 'panel-left' | 'panel-bottom' | 'panel-right' | 'play' | 'plus'
  | 'waveform' | 'git-branch' | 'git-merge' | 'pull-request' | 'globe' | 'match-case' | 'overview' | 'refresh' | 'search' | 'server' | 'settings' | 'sparkle' | 'split' | 'star' | 'terminal' | 'tools' | 'trash' | 'users' | 'workspace'
  | 'telegram' | 'discord' | 'imessage' | 'undo' | 'download' | 'download-all' | 'thread'

interface Props {
  name: IconName
  size?: number
  strokeWidth?: number
  filled?: boolean
  color?: string
}

/** Small, neutral SVG icons used by the app shell. Keeping them in one place
 * avoids the inconsistent emoji rendering that made navigation harder to scan. */
interface Stroke { fill: string; stroke: string; strokeWidth: number; strokeLinecap: 'round'; strokeLinejoin: 'round' }

/** Drawn on demand: a long chat shows thousands of icons, and building every
 *  one of these for each of them was a large part of a keystroke's cost. */
const PATHS: Record<IconName, (common: Stroke, filled: boolean) => React.ReactNode> = {
  activity: (common, filled) => <><path {...common} d="M3 12h4l3-7 4 14 3-7h4" /></>,
  add: (common, filled) => <><circle {...common} cx="12" cy="12" r="9" /><path {...common} d="M12 8v8M8 12h8" /></>,
  alert: (common, filled) => <><path {...common} d="M12 4.5L21 19.5H3L12 4.5z" /><path {...common} d="M12 10v4M12 17h.01" /></>,
  archive: (common, filled) => <><path {...common} d="M4 7h16v13H4zM3 4h18v3H3zM9 12h6" /></>,
  bell: (common, filled) => <><path {...common} d="M18 9a6 6 0 00-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9" /><path {...common} d="M10 21h4" /></>,
  book: (common, filled) => <><path {...common} d="M4 19.5A2.5 2.5 0 016.5 17H20" /><path {...common} d="M6.5 2H20v20H6.5A2.5 2.5 0 014 19.5v-15A2.5 2.5 0 016.5 2z" /></>,
  bot: (common, filled) => <><rect {...common} x="4" y="7" width="16" height="13" rx="3" /><path {...common} d="M12 3v4M9 13h.01M15 13h.01M8 17h8" /><circle fill="currentColor" cx="9" cy="13" r="1" /><circle fill="currentColor" cx="15" cy="13" r="1" /></>,
  chat: (common, filled) => <><path {...common} d="M20 11.5a7.5 7.5 0 01-8 7.5 8.7 8.7 0 01-3.3-.65L4 20l1.55-3.9A7.3 7.3 0 014 11.5 7.5 7.5 0 0112 4a7.5 7.5 0 018 7.5z" /></>,
  check: (common, filled) => <path {...common} d="M5 12.5l4.2 4.2L19 7" />,
  chevron: (common, filled) => <path {...common} d="M9 18l6-6-6-6" />,
  clock: (common, filled) => <><circle {...common} cx="12" cy="12" r="9" /><path {...common} d="M12 7.5V12l3.2 2.2" /></>,
  close: (common, filled) => <path {...common} d="M6 6l12 12M18 6L6 18" />,
  // Arrow into a tray: the update glyph everywhere, and unmistakable next to
  // a version number even at 14px.
  download: (common, filled) => <><path {...common} d="M12 4v10" /><path {...common} d="M8 11l4 4 4-4" /><path {...common} d="M5 19h14" /></>,
  // `download` with a second arrow: the same action, aimed at every agent.
  // The two arrows are grouped and class-named so a caller can make them
  // fall into the tray while the updater runs (see `codey-fall-*`).
  'download-all': (common, filled) => <>
      <g className="codey-fall-a"><path {...common} d="M8 4v8" /><path {...common} d="M5 9.5l3 3 3-3" /></g>
      <g className="codey-fall-b"><path {...common} d="M16 4v8" /><path {...common} d="M13 9.5l3 3 3-3" /></g>
      <path {...common} d="M5 19h14" />
    </>,
  disclosure: (common, filled) => <path fill="currentColor" stroke="none" d="M9 6.5L16 12l-7 5.5z" />,
  code: (common, filled) => <><path {...common} d="M8 9l-3 3 3 3M16 9l3 3-3 3M14 6l-4 12" /></>,
  copy: (common, filled) => <><rect {...common} x="9" y="9" width="11" height="11" rx="2" /><path {...common} d="M5 15V5a2 2 0 012-2h10" /></>,
  edit: (common, filled) => <><path {...common} d="M4 20h4l10.5-10.5a2.12 2.12 0 00-3-3L5 17v3z" /><path {...common} d="M13.5 6.5l4 4" /></>,
  folder: (common, filled) => <path {...common} d="M3 7a2 2 0 012-2h5l2 2h7a2 2 0 012 2v8a2 2 0 01-2 2H5a2 2 0 01-2-2V7z" />,
  file: (common, filled) => <><path {...common} d="M14 3H7a2 2 0 00-2 2v14a2 2 0 002 2h10a2 2 0 002-2V8l-5-5z" /><path {...common} d="M14 3v5h5" /></>,
  'folder-open': (common, filled) => <><path {...common} d="M3 18V7a2 2 0 012-2h5l2 2h7a2 2 0 012 2v1" /><path {...common} d="M3.2 19h15.2a2 2 0 001.94-1.51l1.25-5A2 2 0 0019.65 10H8l-2 3H3" /></>,
  'git-branch': (common, filled) => <><circle {...common} cx="6" cy="5" r="2" /><circle {...common} cx="6" cy="19" r="2" /><circle {...common} cx="18" cy="7" r="2" /><path {...common} d="M6 7v10M8 13h3a7 7 0 007-4" /></>,
  // GitHub-style branch topology makes PR delivery states recognizable even
  // without relying on color (unlike the generic link/check glyphs).
  'git-merge': (common, filled) => <><circle {...common} cx="6" cy="5" r="2" /><circle {...common} cx="6" cy="19" r="2" /><circle {...common} cx="18" cy="19" r="2" /><path {...common} d="M6 7v10M8 5h2a8 8 0 018 8v4" /></>,
  'pull-request': (common, filled) => <><circle {...common} cx="6" cy="5" r="2" /><circle {...common} cx="6" cy="19" r="2" /><circle {...common} cx="18" cy="19" r="2" /><path {...common} d="M6 7v10M18 17V9M14 9l4-4 4 4" /></>,
  globe: (common, filled) => <><circle {...common} cx="12" cy="12" r="9" /><path {...common} d="M3 12h18M12 3a14 14 0 010 18M12 3a14 14 0 000 18" /></>,
  key: (common, filled) => <><circle {...common} cx="7.5" cy="15.5" r="3.5" /><path {...common} d="M10 13l8-8M15 6l3 3M13 8l3 3" /></>,
  link: (common, filled) => <><path {...common} d="M10 13a5 5 0 007.07.07l2-2a5 5 0 00-7.07-7.07l-1.15 1.15" /><path {...common} d="M14 11a5 5 0 00-7.07-.07l-2 2A5 5 0 0012 20l1.15-1.15" /></>,
  mic: (common, filled) => <><rect {...common} x="8" y="3" width="8" height="12" rx="4" /><path {...common} d="M5 11a7 7 0 0014 0M12 18v3M8 21h8" /></>,
  // Symmetric bars rising toward the centre — reads as sound at 16px, where
  // a literal sine wave collapses into a smudge.
  waveform: (common, filled) => <><path {...common} d="M3 11v2M7 8v8M11 4v16M15 7v10M19 10v4" /></>,
  phone: (common, filled) => <><rect {...common} x="6" y="2" width="12" height="20" rx="3" /><path {...common} d="M10 5h4M11 19h2" /></>,
  more: (common, filled) => <><circle fill="currentColor" cx="5" cy="12" r="1.5" /><circle fill="currentColor" cx="12" cy="12" r="1.5" /><circle fill="currentColor" cx="19" cy="12" r="1.5" /></>,
  overview: (common, filled) => <><rect {...common} x="3" y="4" width="18" height="16" rx="2" /><path {...common} d="M3 10h18M10 10v10" /><path {...common} d="M7 7h.01M13 14h5M13 17h3" /></>,
  panel: (common, filled) => <><rect {...common} x="3" y="3" width="18" height="18" rx="2" /><path {...common} d="M15 3v18" />{filled && <path fill="currentColor" stroke="none" d="M15 3h6v18h-6z" />}</>,
  // Mirror of `panel`: the divider and the open-state fill sit on the left,
  // so the left sidebar toggle points at its own side.
  'panel-left': (common, filled) => <><rect {...common} x="3" y="3" width="18" height="18" rx="2" /><path {...common} d="M9 3v18" />{filled && <path fill="currentColor" stroke="none" d="M3 3h6v18H3z" />}</>,
  'panel-bottom': (common, filled) => <><rect {...common} x="3" y="3" width="18" height="18" rx="2" /><path {...common} d="M3 15h18" /><path {...common} d="M9 9l3 3 3-3" /></>,
  'panel-right': (common, filled) => <><rect {...common} x="3" y="3" width="18" height="18" rx="2" /><path {...common} d="M15 3v18" /><path {...common} d="M9 8l3 4-3 4" /></>,
  play: (common, filled) => <path {...common} d="M8 5l11 7-11 7z" />,
  plus: (common, filled) => <path {...common} d="M12 5v14M5 12h14" />,
  refresh: (common, filled) => <><path {...common} d="M20 11a8 8 0 00-14.7-4.4L3 9" /><path {...common} d="M3 4v5h5M4 13a8 8 0 0014.7 4.4L21 15" /><path {...common} d="M21 20v-5h-5" /></>,
  search: (common, filled) => <><circle {...common} cx="11" cy="11" r="7" /><path {...common} d="M16.5 16.5L21 21" /></>,
  // The familiar curved-back arrow. Distinct from `refresh`, which is a
  // closed loop and reads as "do it again" rather than "put it back".
  undo: (common, filled) => <><path {...common} d="M9 14L4 9l5-5" /><path {...common} d="M4 9h10.5A5.5 5.5 0 0 1 20 14.5v0A5.5 5.5 0 0 1 14.5 20H11" /></>,
  // "Aa" — the familiar match-case glyph from editor search bars.
  'match-case': (common, filled) => <><path {...common} d="M2.5 17.5L7 6.5l4.5 11M4.3 14h5.4" /><circle {...common} cx="17" cy="14" r="3.4" /><path {...common} d="M20.4 10.2v7.3" /></>,
  star: (common, filled) => <path {...common} fill={filled ? 'currentColor' : 'none'} d="M12 3.5l2.6 5.4 5.9.8-4.3 4.1 1 5.9-5.2-2.8-5.2 2.8 1-5.9-4.3-4.1 5.9-.8z" />,
  server: (common, filled) => <><rect {...common} x="3" y="4" width="18" height="6" rx="2" /><rect {...common} x="3" y="14" width="18" height="6" rx="2" /><path {...common} d="M7 7h.01M7 17h.01" /></>,
  settings: (common, filled) => <><path {...common} d="M12.22 2h-.44a2 2 0 00-2 2v.18a2 2 0 01-1 1.73l-.43.25a2 2 0 01-2 0l-.15-.08a2 2 0 00-2.73.73l-.22.38a2 2 0 00.73 2.73l.15.09a2 2 0 011 1.74v.5a2 2 0 01-1 1.74l-.15.09a2 2 0 00-.73 2.73l.22.38a2 2 0 002.73.73l.15-.08a2 2 0 012 0l.43.25a2 2 0 011 1.73V20a2 2 0 002 2h.44a2 2 0 002-2v-.18a2 2 0 011-1.73l.43-.25a2 2 0 012 0l.15.08a2 2 0 002.73-.73l.22-.38a2 2 0 00-.73-2.73l-.15-.09a2 2 0 01-1-1.74v-.5a2 2 0 011-1.74l.15-.09a2 2 0 00.73-2.73l-.22-.38a2 2 0 00-2.73-.73l-.15.08a2 2 0 01-2 0l-.43-.25a2 2 0 01-1-1.73V4a2 2 0 00-2-2z" /><circle {...common} cx="12" cy="12" r="3" /></>,
  sparkle: (common, filled) => <path {...common} d="M12 3l1.5 5.5L19 10l-5.5 1.5L12 17l-1.5-5.5L5 10l5.5-1.5L12 3zM19 16l.7 2.3L22 19l-2.3.7L19 22l-.7-2.3L16 19l2.3-.7L19 16z" />,
  // A reply branching off a message: the elbow is the branch, the lines are
  // what was said there.
  thread: (common, filled) => <><path {...common} d="M5 4v7a3 3 0 003 3h3" /><path {...common} d="M14 11h6M14 14h6M14 17h4" /></>,
  split: (common, filled) => <><rect {...common} x="3" y="4" width="18" height="16" rx="2" /><path {...common} d="M12 4v16" /></>,
  terminal: (common, filled) => <><rect {...common} x="3" y="4" width="18" height="16" rx="2" /><path {...common} d="M7 9l3 3-3 3M12.5 15H17" /></>,
  tools: (common, filled) => <path {...common} d="M14.7 6.3a1 1 0 000 1.4l1.6 1.6a1 1 0 001.4 0l3.77-3.77a6 6 0 01-7.94 7.94l-6.91 6.91a2.12 2.12 0 01-3-3l6.91-6.91a6 6 0 017.94-7.94z" />,
  trash: (common, filled) => <><path {...common} d="M4 7h16M10 11v5M14 11v5M9 7l1-3h4l1 3M6 7l1 13h10l1-13" /></>,
  users: (common, filled) => <><path {...common} d="M16 20v-1.5a4.5 4.5 0 00-4.5-4.5h-4A4.5 4.5 0 003 18.5V20M9.5 10a3.5 3.5 0 100-7 3.5 3.5 0 000 7zM17 11a3 3 0 000-6M21 20v-1.5A4.5 4.5 0 0017.5 14" /></>,
  workspace: (common, filled) => <><rect {...common} x="3" y="4" width="18" height="16" rx="2" /><path {...common} d="M3 9h18M8 14h3" /></>,
  telegram: (common, filled) => <><path {...common} d="M22 3L11 14M22 3l-7 18-4-8-8-4 19-6z" /></>,
  discord: (common, filled) => <><rect {...common} x="2.5" y="7.5" width="19" height="9" rx="4.5" /><circle fill="currentColor" cx="8.5" cy="12" r="1.15" /><circle fill="currentColor" cx="15.5" cy="12" r="1.15" /></>,
  imessage: (common, filled) => <><path {...common} d="M12 4.5c-4.7 0-8.5 3-8.5 6.7 0 2 1.1 3.8 2.9 5-.2 1.2-.8 2.3-1.7 3.3 1.7-.2 3.2-.9 4.4-1.8.9.2 1.9.3 2.9.3 4.7 0 8.5-3 8.5-6.8s-3.8-6.7-8.5-6.7z" /></>,
}

export const UIIcon: React.FC<Props> = ({ name, size = 16, strokeWidth = 1.8, filled = false, color }) => {
  const common: Stroke = { fill: 'none', stroke: 'currentColor', strokeWidth, strokeLinecap: 'round', strokeLinejoin: 'round' }
  return <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" style={color ? { color } : undefined}>{PATHS[name](common, filled)}</svg>
}
