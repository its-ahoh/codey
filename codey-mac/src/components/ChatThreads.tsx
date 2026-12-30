import React from 'react'
import { C } from '../theme'
import { UIIcon } from './UIIcons'
import type { ThreadInfo } from './threadModel'

const pulse: React.CSSProperties = {
  width: 6, height: 6, borderRadius: 3, background: C.accent, flexShrink: 0,
  animation: 'codey-thread-pulse 1.2s ease-in-out infinite',
}
const PULSE_CSS = '@keyframes codey-thread-pulse { 0%, 100% { opacity: 1 } 50% { opacity: 0.3 } }'

const messagesLabel = (n: number) => (n === 1 ? '1 message' : `${n} messages`)

/**
 * Under a message in the main chat: the threads that branched from it. The
 * replies themselves are not in the main transcript, so this is their door:
 * clicking one opens that thread in the right panel.
 */
export const ThreadChips: React.FC<{
  threads: ThreadInfo[]
  runningBranch: string | null | undefined
  onOpen: (threadId: string) => void
}> = ({ threads, runningBranch, onOpen }) => (
  <div style={{ display: 'flex', flexDirection: 'column', gap: 4, marginTop: 8, alignSelf: 'stretch' }}>
    {threads.map(thread => (
      <button
        key={thread.id}
        onClick={e => { e.stopPropagation(); onOpen(thread.id) }}
        onDoubleClick={e => e.stopPropagation()}
        title="Open this thread"
        style={{
          display: 'flex', alignItems: 'center', gap: 8, minWidth: 0, maxWidth: 560,
          padding: '6px 10px', borderRadius: 8, textAlign: 'left',
          border: `1px solid ${C.border}`, background: C.surface2,
          color: C.fg2, fontSize: 12, cursor: 'pointer',
        }}
      >
        <span style={{ color: C.accent, display: 'inline-flex' }}><UIIcon name="thread" size={14} /></span>
        <span style={{ color: C.accent, fontWeight: 600, flexShrink: 0 }}>
          {runningBranch === thread.id ? 'Working…' : messagesLabel(thread.messageCount)}
        </span>
        <span style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
          <span style={{ color: C.fg }}>{thread.title}</span>
          {thread.lastReply ? <span style={{ color: C.fg3 }}>{`  ·  ${thread.lastReply}`}</span> : null}
        </span>
        <span style={{ color: C.fg3, display: 'inline-flex', flexShrink: 0 }}><UIIcon name="chevron" size={13} /></span>
      </button>
    ))}
  </div>
)

/**
 * A chat runs one turn at a time across all its branches. While a thread
 * works the main chat looks idle, so say why a message sent there would wait.
 */
export const BranchBusyNote: React.FC<{ label: string; onView: () => void }> = ({ label, onView }) => (
  <div style={{ display: 'flex', alignItems: 'center', gap: 8, color: C.fg3, fontSize: 12 }}>
    <style>{PULSE_CSS}</style>
    <span style={pulse} />
    <span>{label} is working. A message sent here waits for it to finish.</span>
    <button
      onClick={onView}
      style={{ border: 'none', background: 'transparent', padding: 0, color: C.accent, fontSize: 12, fontWeight: 600, cursor: 'pointer' }}
    >View</button>
  </div>
)
