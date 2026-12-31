import React from 'react'
import { C } from '../theme'
import { UIIcon } from './UIIcons'
import type { ThreadInfo } from './threadModel'

const messagesLabel = (n: number) => (n === 1 ? '1 message' : `${n} messages`)

/**
 * Under a message in the main chat: the threads that branched from it. The
 * replies themselves are not in the main transcript, so this is their door:
 * clicking one opens that thread in the right panel.
 */
export const ThreadChips: React.FC<{
  threads: ThreadInfo[]
  /** Threads with a turn running right now. */
  running: ReadonlySet<string>
  /** Threads that wait for the user to allow a tool. */
  asking?: ReadonlySet<string>
  onOpen: (threadId: string) => void
}> = ({ threads, running, asking, onOpen }) => (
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
          {asking?.has(thread.id) ? 'Needs permission' : running.has(thread.id) ? 'Working…' : messagesLabel(thread.messageCount)}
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
