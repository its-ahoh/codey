import React from 'react'
import type { BrowserLoginWaitEvent } from '../codey-api'
import { C } from '../theme'
import { BrowserPanel } from './BrowserPanel'
import { TerminalPanel } from './TerminalPanel'
import { UIIcon, type IconName } from './UIIcons'

/** The four pages about this chat are tabs; the two tools are icons. */
export type WorkspaceDockTool = 'now' | 'files' | 'threads' | 'quick' | 'terminal' | 'browser'

interface Props {
  tool: WorkspaceDockTool
  width: number
  /** The page of the open tab; not used for Terminal and Browser. */
  page: React.ReactNode
  /** Files this chat changed, shown on the Files tab. */
  fileCount?: number
  threadCount?: number
  /** Tabs whose page has something running, marked with a dot. */
  busy?: { threads?: boolean; quick?: boolean }
  chatId: string
  workingDir?: string
  loginWait?: BrowserLoginWaitEvent | null
  onConfirmLoginWait?: (event: BrowserLoginWaitEvent) => void
  onDismissLoginWait?: () => void
  onSelectTool: (tool: WorkspaceDockTool) => void
  onClose: () => void
  onResize: (width: number) => void
  onDockTerminalBottom: () => void
  overlay?: boolean
}

export const WorkspaceDock: React.FC<Props> = ({
  tool, width, page, fileCount = 0, threadCount = 0, busy, chatId, workingDir, loginWait, onConfirmLoginWait, onDismissLoginWait,
  onSelectTool, onClose, onResize, onDockTerminalBottom, overlay = false,
}) => {
  const tight = width < COUNTS_FROM
  const startResize = (event: React.PointerEvent<HTMLDivElement>) => {
    event.preventDefault()
    const startX = event.clientX
    const startWidth = width
    const move = (next: PointerEvent) => {
      const max = Math.max(320, window.innerWidth - 500)
      onResize(Math.max(320, Math.min(max, startWidth + startX - next.clientX)))
    }
    const up = (next: PointerEvent) => {
      move(next)
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
      document.body.style.cursor = ''
      document.body.style.userSelect = ''
    }
    document.body.style.cursor = 'col-resize'
    document.body.style.userSelect = 'none'
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
  }

  return (
    <aside style={{ ...styles.root, width, ...(overlay ? styles.rootOverlay : null) }} aria-label="Chat workspace panel">
      <div style={styles.resizer} onPointerDown={startResize} title="Resize right panel" />
      <div style={styles.toolbar}>
        <div style={styles.tabs} role="tablist" aria-label="About this chat">
          <Tab tool="now" active={tool === 'now'} label="Now" tight={tight} onSelect={onSelectTool} />
          <Tab tool="files" active={tool === 'files'} label="Files" count={fileCount} tight={tight} onSelect={onSelectTool} />
          <Tab tool="threads" active={tool === 'threads'} label="Threads" count={threadCount} busy={busy?.threads} tight={tight} onSelect={onSelectTool} />
          <Tab
            tool="quick" active={tool === 'quick'} label="Quick questions" short={width < FULL_LABELS_FROM ? 'Quick' : undefined}
            busy={busy?.quick} tight={tight} onSelect={onSelectTool}
          />
        </div>
        <ToolButton tool="terminal" active={tool === 'terminal'} icon="terminal" label="Terminal" onSelect={onSelectTool} />
        <ToolButton tool="browser" active={tool === 'browser'} icon="globe" label="Browser" onSelect={onSelectTool} />
        {tool === 'terminal' && (
          <button style={styles.iconButton} onClick={onDockTerminalBottom} title="Move Terminal to bottom" aria-label="Move Terminal to bottom">
            <UIIcon name="panel-bottom" size={15} />
          </button>
        )}
        <button style={styles.iconButton} onClick={onClose} title="Close right panel" aria-label="Close right panel">
          <UIIcon name="close" size={15} />
        </button>
      </div>

      <div style={styles.content}>
        {tool !== 'terminal' && tool !== 'browser' ? page : tool === 'browser' ? (
          <BrowserPanel
            chatId={chatId}
            embedded
            loginWait={loginWait}
            onConfirmLoginWait={onConfirmLoginWait}
            onDismissLoginWait={onDismissLoginWait}
            onClose={onClose}
          />
        ) : workingDir ? (
          <TerminalPanel
            key={`${chatId}:${workingDir}`}
            chatId={chatId}
            workingDir={workingDir}
            placement="right"
            onMove={() => onDockTerminalBottom()}
            onClose={onClose}
          />
        ) : (
          <div style={styles.unavailable}>Resolving workspace directory…</div>
        )}
      </div>
    </aside>
  )
}

/** Below this width four full labels and the tool icons do not fit one row. */
const FULL_LABELS_FROM = 420
/** Below this one the counts do not fit either; the pages still show them. */
const COUNTS_FROM = 370

const Tab: React.FC<{
  tool: WorkspaceDockTool
  active: boolean
  label: string
  /** Drawn instead of the label when the panel is narrow. */
  short?: string
  /** Shown after the label; nothing is drawn for 0. */
  count?: number
  busy?: boolean
  tight?: boolean
  onSelect: (tool: WorkspaceDockTool) => void
}> = ({ tool, active, label, short, count = 0, busy, tight, onSelect }) => (
  <button
    type="button"
    role="tab"
    title={short && label}
    aria-selected={active}
    onClick={() => onSelect(tool)}
    style={{ ...styles.tab, ...(tight ? { padding: '0 6px' } : null), ...(tool === 'quick' ? { flexShrink: 1 } : null), ...(active ? styles.tabActive : null) }}
  >
    {short ?? label}{count > 0 && !tight && <span style={styles.count}>{count}</span>}
    {busy && <span style={styles.busy} role="img" aria-label="Working" />}
  </button>
)

const ToolButton: React.FC<{
  tool: WorkspaceDockTool
  active: boolean
  icon: IconName
  label: string
  onSelect: (tool: WorkspaceDockTool) => void
}> = ({ tool, active, icon, label, onSelect }) => (
  <button
    type="button"
    title={label}
    aria-label={label}
    aria-pressed={active}
    onClick={() => onSelect(tool)}
    style={{ ...styles.toolButton, ...(active ? styles.toolButtonActive : null) }}
  >
    <UIIcon name={icon} size={16} />
  </button>
)

const styles: Record<string, React.CSSProperties> = {
  root: {
    position: 'relative', height: '100%', minWidth: 0, flexShrink: 0,
    display: 'flex', flexDirection: 'column', overflow: 'hidden',
    background: C.surface, borderLeft: `1px solid ${C.border2}`,
  },
  rootOverlay: { position: 'absolute', top: 0, right: 0, bottom: 0, zIndex: 35, boxShadow: '-16px 0 36px rgba(0,0,0,0.28)' },
  resizer: { position: 'absolute', left: -7, top: 0, bottom: 0, width: 14, cursor: 'col-resize', zIndex: 20 },
  toolbar: {
    minHeight: 43, flexShrink: 0, display: 'flex', alignItems: 'center', gap: 4,
    padding: '6px 8px', background: C.surface, borderBottom: `1px solid ${C.border}`,
  },
  toolButton: {
    width: 28, height: 28, display: 'grid', placeItems: 'center', flexShrink: 0,
    padding: 0, color: C.fg2, background: 'transparent', border: 'none',
    borderRadius: 6, cursor: 'pointer',
  },
  toolButtonActive: { color: C.fg, background: C.surface3 },
  tabs: { flex: 1, minWidth: 0, display: 'flex', gap: 2 },
  // Only the longest label gives way when counts grow.
  tab: {
    position: 'relative', flexShrink: 0, minWidth: 0, height: 28, padding: '0 7px', border: 'none', borderRadius: 6, background: 'transparent',
    color: C.fg3, fontSize: 13, cursor: 'pointer',
    overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
  },
  tabActive: { color: C.fg, background: C.surface3, fontWeight: 600 },
  // In the corner, so a tab does not change its width when work starts.
  busy: { position: 'absolute', top: 3, right: 2, width: 6, height: 6, borderRadius: 3, background: C.accent },
  count: { marginLeft: 5, color: C.fg3, fontWeight: 400, fontVariantNumeric: 'tabular-nums' },
  iconButton: {
    width: 28, height: 28, display: 'grid', placeItems: 'center', padding: 0, flexShrink: 0,
    color: C.fg2, background: 'transparent', border: 'none', borderRadius: 6, cursor: 'pointer',
  },
  content: { flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column', overflow: 'hidden' },
  unavailable: { flex: 1, display: 'grid', placeItems: 'center', padding: 24, color: C.fg3, fontSize: 12 },
}
