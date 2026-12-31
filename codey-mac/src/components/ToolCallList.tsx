import React from 'react'
import { C } from '../theme'
import { ToolDetail, formatHeadline } from './toolFormat'
import type { ToolCallEntry } from '../types'
import { UIIcon } from './UIIcons'

export type ToolCallRow =
  | { kind: 'call'; id: string; tool?: string; input?: Record<string, unknown>; output?: string; done: boolean; failed?: boolean; callId?: string; message: string }
  | { kind: 'info'; id: string; message: string }

/** Chats saved before `failed` was recorded only say it in the message. */
function isFailedCall(end: ToolCallEntry): boolean {
  return end.failed ?? (end.message === `${end.tool}: failed` || end.message === `${end.tool} failed`)
}

/**
 * One row per call. A start and its end arrive as two entries. They carry the
 * agent's own call id when it gave one; without it an end closes the oldest
 * call of the same tool still open.
 */
export function toolCallRows(toolCalls: ToolCallEntry[]): ToolCallRow[] {
  const rows: ToolCallRow[] = []
  const open: Array<Extract<ToolCallRow, { kind: 'call' }>> = []
  for (const tc of toolCalls) {
    if (tc.type === 'info') {
      rows.push({ kind: 'info', id: tc.id, message: tc.message })
      continue
    }
    if (tc.type === 'tool_start') {
      const row = {
        kind: 'call' as const, id: tc.id, tool: tc.tool, input: tc.input, done: false, callId: tc.callId,
        message: tc.tool && tc.input ? formatHeadline(tc.tool, tc.input) || tc.message : tc.message,
      }
      rows.push(row)
      open.push(row)
      continue
    }
    const at = tc.callId
      ? open.findIndex(row => row.callId === tc.callId)
      : open.findIndex(row => row.tool === tc.tool)
    const failed = isFailedCall(tc)
    if (at < 0) {
      rows.push({ kind: 'call', id: tc.id, tool: tc.tool, output: tc.output, done: true, failed, message: tc.message })
      continue
    }
    const [row] = open.splice(at, 1)
    row.done = true
    row.failed = failed
    if (tc.output) row.output = tc.output
  }
  return rows
}

/**
 * Renders a stream of ToolCallEntry items as an expandable timeline.
 * Shared by the single-agent TOOLS tab (`ToolTimeline`) and the team run-flow
 * bot drawer, so both surfaces present tool calls identically.
 *
 * Returns null when there are no rows and no `emptyHint` is given (matches the
 * single-agent panel, which hides the section entirely when empty).
 */
export const ToolCallList: React.FC<{ toolCalls: ToolCallEntry[]; emptyHint?: string; minimal?: boolean
  /** Newest call on top, for a list that is watched while it grows. */
  newestFirst?: boolean
  /** Rows shown before "Show more". */
  limit?: number
  /** The turn is over: a call with no recorded end is not running any more. */
  settled?: boolean
}> = ({ toolCalls, emptyHint, minimal, newestFirst, limit, settled }) => {
  const [showAll, setShowAll] = React.useState(false)
  const [expanded, setExpanded] = React.useState<Set<string>>(new Set())

  const rows = toolCallRows(toolCalls)

  if (rows.length === 0) return emptyHint ? <div style={timelineStyles.emptyHint}>{emptyHint}</div> : null
  if (newestFirst) rows.reverse()
  const hidden = limit && !showAll ? Math.max(0, rows.length - limit) : 0
  return (
    <div style={timelineStyles.list}>
      {(hidden ? rows.slice(0, limit) : rows).map(r => {
        if (r.kind === 'info') {
          return (
            <div key={r.id} style={timelineStyles.infoRow}>
              {!minimal && <span style={timelineStyles.iconInfo}>ⓘ</span>}
              <span>{r.message}</span>
            </div>
          )
        }
        const isOpen = expanded.has(r.id)
        const hasDetail = !!r.input || !!r.output
        const toggle = () => setExpanded(prev => {
          const next = new Set(prev)
          if (next.has(r.id)) next.delete(r.id); else next.add(r.id)
          return next
        })
        return (
          <div key={r.id}>
            <div
              style={{ ...timelineStyles.callRow, cursor: hasDetail ? 'pointer' : 'default' }}
              onClick={hasDetail ? toggle : undefined}
            >
              {minimal ? (
                // Clean variant: drop the colored status icon and the redundant
                // tool label (the message already reads "Read(foo.ts)"); keep a
                // subtle chevron only when there's detail to expand.
                <>
                  <span style={timelineStyles.chevron}>
                    {hasDetail && (
                      <span style={{ ...timelineStyles.chevronIcon, transform: isOpen ? 'rotate(90deg)' : 'rotate(0deg)' }}>
                        <UIIcon name="disclosure" size={12} />
                      </span>
                    )}
                  </span>
                  <span style={{ ...timelineStyles.callMsg, ...(r.done || settled ? null : { color: C.fg }) }}>{r.message || r.tool}</span>
                  {!r.done && !settled && <span style={timelineStyles.running} title="Running" aria-label="Running" />}
                  {r.failed && <span style={timelineStyles.failed}>Failed</span>}
                </>
              ) : (
                <>
                  <span style={r.failed ? timelineStyles.iconFailed : r.done ? timelineStyles.iconDone : timelineStyles.iconRunning}>
                    <span style={{ ...timelineStyles.chevronIcon, transform: isOpen ? 'rotate(90deg)' : 'rotate(0deg)' }}>
                      <UIIcon name="disclosure" size={12} />
                    </span>
                  </span>
                  <span style={timelineStyles.callMsg}>{r.message || r.tool || '(tool)'}</span>
                  {r.failed && <span style={timelineStyles.failed}>Failed</span>}
                </>
              )}
            </div>
            {hasDetail && isOpen && (
              <div className="tool-detail" style={timelineStyles.detail}>
                <ToolDetail rawTool={r.tool} input={r.input ?? {}} output={r.output} />
                {!r.done && !r.output && (
                  <div style={timelineStyles.detailLabel}>(no result yet)</div>
                )}
                {r.done && !r.output && !r.input && (
                  <div style={timelineStyles.detailLabel}>(no result)</div>
                )}
              </div>
            )}
          </div>
        )
      })}
      {!!limit && rows.length > limit && (
        <button type="button" style={timelineStyles.more} onClick={() => setShowAll(v => !v)}>
          {hidden ? `Show ${hidden} more` : 'Show less'}
        </button>
      )}
    </div>
  )
}

const timelineStyles: Record<string, React.CSSProperties> = {
  list: { display: 'flex', flexDirection: 'column', gap: 4 },
  emptyHint: { color: C.fg3, fontSize: 12 },
  infoRow: {
    display: 'flex', alignItems: 'flex-start', gap: 6,
    color: C.fg3, fontSize: 12, fontStyle: 'italic',
  },
  callRow: {
    display: 'flex', alignItems: 'flex-start', gap: 6,
    fontSize: 12, fontFamily: 'Menlo, Monaco, "Courier New", monospace',
    padding: '2px 0',
  },
  chevron: { color: C.fg2, width: 12, height: 16, flexShrink: 0, display: 'inline-flex', alignItems: 'center' },
  chevronIcon: {
    width: 12, height: 12, display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
    transformOrigin: 'center', transition: 'transform 0.15s ease',
  },
  callMsg: { color: C.fg2, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
  iconRunning: { color: C.accent, width: 12, height: 16, flexShrink: 0, display: 'inline-flex', alignItems: 'center' },
  iconDone: { color: C.green, width: 12, height: 16, flexShrink: 0, display: 'inline-flex', alignItems: 'center' },
  iconFailed: { color: C.red, width: 12, height: 16, flexShrink: 0, display: 'inline-flex', alignItems: 'center' },
  failed: { color: C.red, fontFamily: 'inherit', fontSize: 11, flexShrink: 0, marginLeft: 'auto' },
  iconInfo: { color: C.fg3, width: 12, flexShrink: 0 },
  detail: {
    marginLeft: 18, marginTop: 4, marginBottom: 6,
    padding: 9, background: C.surface3,
    border: `1px solid ${C.border2}`, borderRadius: 8,
    maxHeight: 280, overflowY: 'auto',
  },
  more: { alignSelf: 'flex-start', border: 'none', background: 'transparent', padding: '2px 0', color: C.accent, fontSize: 12, cursor: 'pointer' },
  running: { width: 6, height: 6, borderRadius: 3, background: C.accent, flexShrink: 0, alignSelf: 'center' },
  detailLabel: { color: C.fg2, fontSize: 11, fontWeight: 600, textTransform: 'uppercase', letterSpacing: 0.5, marginTop: 5 },
}
