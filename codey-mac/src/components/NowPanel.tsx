import React from 'react'
import { C } from '../theme'
import type { Chat, ChatMessage, FileAttachment, ToolCallEntry } from '../types'
import { ToolCallList } from './ToolCallList'
import { UIIcon } from './UIIcons'
import { checklistWindow, currentChecklistItem } from './checklistView'
import { formatAgo, isTaskBriefStale } from './taskHudView'
import { nowAsk, nowProgress } from './nowPanelModel'
import { PanelEmpty, PanelSection, panel } from './panelAtoms'

interface Props {
  /** The main conversation. */
  chat: Chat
  selectedTurnId: string | null
  followLatest: boolean
  onFollowLatest: () => void
  /** Settings switch for the brief the Aide writes. The agent's own plan and
   *  tool calls show either way. */
  briefEnabled: boolean
  briefLoading: boolean
  /** A turn of the main conversation is running. */
  running: boolean
  /** The page came on screen: refresh a stale brief. */
  onShown: () => void
  /** Focus the composer, on the reply that asked when there is one. */
  onAnswer: (messageId?: string) => void
}

/** Rows shown before "Show more". */
const EARLIER_COLLAPSED = 4

const clamp = (lines: number): React.CSSProperties => ({
  display: '-webkit-box', WebkitLineClamp: lines, WebkitBoxOrient: 'vertical', overflow: 'hidden',
})

/**
 * The Now tab: what the task is and how far it is, what needs the user, what
 * the agent is doing, and what happened before, on one page.
 */
export const NowPanel: React.FC<Props> = ({
  chat, selectedTurnId, followLatest, onFollowLatest, briefEnabled, briefLoading, running, onShown, onAnswer,
}) => {
  React.useEffect(() => { onShown() }, []) // eslint-disable-line react-hooks/exhaustive-deps

  const brief = briefEnabled ? chat.taskBrief : undefined
  const progress = nowProgress(chat.checklist, brief, running && isTaskBriefStale(chat))
  const ask = nowAsk(chat, brief, running)
  const turnIndex = selectedTurnId ? chat.messages.findIndex(m => m.id === selectedTurnId && m.role === 'assistant') : -1
  const turn = turnIndex >= 0 ? chat.messages[turnIndex] : undefined
  // The prompt that produced this turn: its files are part of what it works on.
  const prompt = turn ? chat.messages.slice(0, turnIndex).reverse().find(m => m.role === 'user') : undefined
  const whiteboard = turn?.teamTurnId
    ? [...chat.messages].reverse().find(m => m.teamTurnId === turn.teamTurnId && m.teamBlackboard)?.teamBlackboard
    : undefined

  if (!turn && !brief && !progress && !ask) {
    return (
      <div style={panel.page}>
        <PanelEmpty>{briefLoading ? 'Reading the chat…' : 'Send a message to see what the agent is doing.'}</PanelEmpty>
      </div>
    )
  }

  return (
    <div style={panel.page}>
      {(brief || progress) && (
        <section style={panel.section}>
          {brief && <div style={{ fontSize: 14, fontWeight: 600, lineHeight: 1.4, ...clamp(2) }}>{brief.goal}</div>}
          {progress && (
            <>
              {progress.percent !== undefined && <div
                role="progressbar" aria-label="Task progress" aria-valuemin={0} aria-valuemax={100} aria-valuenow={progress.percent}
                style={{ height: 4, borderRadius: 2, overflow: 'hidden', background: C.surface3, margin: brief ? '9px 0 6px' : '0 0 6px' }}
              >
                <div style={{ height: '100%', width: `${progress.percent}%`, background: C.accent }} />
              </div>}
              <div style={{ ...panel.heading, marginBottom: 0 }}>
                <span style={panel.rowText}>{progress.label}</span>
                <span>{briefLoading ? 'Updating…' : progress.percent !== undefined ? `${progress.percent}%` : ''}</span>
              </div>
            </>
          )}
        </section>
      )}

      {ask && (
        <PanelSection title={ask.waiting ? 'Needs you' : 'Next'} attention={ask.waiting}>
          <div style={{ display: 'flex', alignItems: 'flex-start', gap: 10 }}>
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={clamp(4)}>{ask.text}</div>
              {ask.detail && <div style={{ color: C.fg2, fontSize: 12, marginTop: 3, ...clamp(2) }}>{ask.detail}</div>}
            </div>
            {ask.waiting && <button style={styles.answer} onClick={() => onAnswer(ask.messageId)}>Answer</button>}
          </div>
        </PanelSection>
      )}

      {!!chat.checklist?.length && <Plan items={chat.checklist} />}

      {turn && (
        <TurnSection
          key={turn.id}
          turn={turn}
          attachments={prompt?.attachments}
          followLatest={followLatest}
          onFollowLatest={onFollowLatest}
        />
      )}
      {turn?.teamTurnId && whiteboard && <Whiteboard board={whiteboard} />}

      {!!brief?.timeline.length && <Earlier events={brief.timeline} />}
    </div>
  )
}

const Plan: React.FC<{ items: NonNullable<Chat['checklist']> }> = ({ items }) => {
  const window = checklistWindow(items)
  const current = currentChecklistItem(items)
  return (
    <PanelSection title="Plan" meta={`${items.length} steps`}>
      {window.hiddenBefore > 0 && <div style={panel.meta}>{window.hiddenBefore} earlier</div>}
      {window.shown.map((item, i) => {
        const done = item.status === 'completed'
        // Only the agent's own "in progress" is marked; a guess is not.
        const active = current?.item === item && !current.inferred
        return (
          <div key={`${i}-${item.text}`} style={panel.row}>
            <span style={{ ...styles.mark, color: active ? C.accent : C.fg3 }}>{done ? '✓' : active ? '●' : '○'}</span>
            <span style={{ ...panel.rowText, whiteSpace: 'normal', color: done ? C.fg3 : C.fg }}>{item.text}</span>
          </div>
        )
      })}
      {window.hiddenAfter > 0 && <div style={panel.meta}>{window.hiddenAfter} more</div>}
    </PanelSection>
  )
}

const TurnSection: React.FC<{
  turn: ChatMessage
  attachments?: FileAttachment[]
  followLatest: boolean
  onFollowLatest: () => void
}> = ({ turn, attachments, followLatest, onFollowLatest }) => {
  const calls: ToolCallEntry[] = turn.toolCalls ?? []
  const steps = calls.filter(c => c.type === 'tool_start').length
  return (
    <PanelSection
      title={followLatest ? 'This turn' : 'Selected turn'}
      meta={followLatest
        ? steps > 0 ? `${steps} ${steps === 1 ? 'step' : 'steps'}` : undefined
        : <button style={panel.link} onClick={onFollowLatest} title="Follow live updates">Back to latest</button>}
    >
      {calls.length > 0
        ? <ToolCallList toolCalls={calls} minimal newestFirst limit={6} settled={turn.isComplete !== false} />
        : <div style={{ color: C.fg3 }}>No tools used.</div>}
      {!!attachments?.length && (
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 8 }}>
          {attachments.map(a => a.mimeType.startsWith('image/')
            ? <img key={a.id} src={`codey-asset://file/${encodeURIComponent(a.path)}`} alt={a.name} title={a.name} style={styles.image} onClick={() => window.codey?.openPath?.(a.path)} />
            : (
              <button key={a.id} style={styles.file} title={a.name} onClick={() => window.codey?.openPath?.(a.path)}>
                <UIIcon name="file" size={13} />
                <span style={panel.rowText}>{a.name}</span>
              </button>
            ))}
        </div>
      )}
    </PanelSection>
  )
}

const Whiteboard: React.FC<{ board: NonNullable<ChatMessage['teamBlackboard']> }> = ({ board }) => {
  const groups = [
    { label: 'Decisions', entries: board.decisions },
    { label: 'Open questions', entries: board.open },
    { label: 'Facts', entries: board.facts },
    { label: 'Handoffs', entries: board.handoffs },
  ].filter(g => g.entries.length > 0)
  if (groups.length === 0) return null
  return (
    <PanelSection title="Team notes">
      {groups.map(group => (
        <div key={group.label} style={{ marginBottom: 8 }}>
          <div style={{ color: C.fg2, fontSize: 12, fontWeight: 600 }}>{group.label}</div>
          {group.entries.map((entry, i) => (
            <div key={`${entry.bot}-${entry.step}-${i}`} style={panel.row}>
              <span style={{ flex: 1, minWidth: 0, overflowWrap: 'anywhere' }}>{entry.text}</span>
              <span style={panel.meta} title={`Step ${entry.step}`}>{entry.bot}</span>
            </div>
          ))}
        </div>
      ))}
    </PanelSection>
  )
}

const Earlier: React.FC<{ events: NonNullable<Chat['taskBrief']>['timeline'] }> = ({ events }) => {
  const [all, setAll] = React.useState(false)
  const shown = all ? events : events.slice(0, EARLIER_COLLAPSED)
  return (
    <PanelSection title="Earlier">
      {shown.map((event, i) => (
        <div key={i} style={{ padding: '3px 0' }}>
          <div style={{ display: 'flex', alignItems: 'baseline', gap: 8 }}>
            <span style={{ flex: 1, minWidth: 0, ...clamp(2), ...(event.kind === 'dropped' ? { color: C.fg3, textDecoration: 'line-through' } : null) }}>{event.text}</span>
            {event.when && <span style={panel.meta}>{formatAgo(event.when)}</span>}
          </div>
          {event.why && <div style={{ color: C.fg3, fontSize: 12, ...clamp(2) }}>{event.why}</div>}
          {i === 0 && event.detail?.map((line, n) => (
            <div key={n} style={{ color: C.fg2, fontSize: 12, marginTop: 2, ...clamp(2) }}>{line}</div>
          ))}
        </div>
      ))}
      {events.length > EARLIER_COLLAPSED && (
        <button style={{ ...panel.link, marginTop: 4 }} onClick={() => setAll(v => !v)}>
          {all ? 'Show less' : `Show ${events.length - EARLIER_COLLAPSED} more`}
        </button>
      )}
    </PanelSection>
  )
}

const styles: Record<string, React.CSSProperties> = {
  answer: {
    flexShrink: 0, border: 'none', borderRadius: 6, padding: '4px 12px', cursor: 'pointer',
    background: C.accent, color: C.onAccent, fontSize: 12, fontWeight: 600,
  },
  mark: { width: 12, flexShrink: 0, textAlign: 'center', fontSize: 11 },
  image: { width: 56, height: 56, objectFit: 'cover', borderRadius: 6, border: `1px solid ${C.border2}`, cursor: 'pointer' },
  file: {
    display: 'flex', alignItems: 'center', gap: 5, maxWidth: 220, minWidth: 0, padding: '3px 8px', cursor: 'pointer',
    border: `1px solid ${C.border2}`, borderRadius: 6, background: 'transparent', color: C.fg2, fontSize: 12,
  },
}
