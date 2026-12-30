import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import type { Chat, ChatMessage } from '../types'
import type { ThreadView } from './threadModel'

const queuedMessages: Record<string, Array<{ id: string; text: string; taskRoute?: { taskId?: string | null } }>> = {}
vi.mock('../hooks/useChats', () => ({
  useChats: () => ({
    state: { queuedMessages },
    sendMessage: async () => {},
    createThread: async () => 't-new',
    stopChat: () => {},
    removeQueuedMessage: () => {},
  }),
}))

import { ThreadPanel } from './ThreadPanel'

const msg = (id: string, role: 'user' | 'assistant', content: string, taskId?: string, extra: Partial<ChatMessage> = {}): ChatMessage =>
  ({ id, role, content, timestamp: 1, isComplete: true, ...(taskId ? { taskId } : {}), ...extra })

const chat: Chat = {
  id: 'c', title: 'Chat', workspaceName: 'main', selection: { type: 'none' }, createdAt: 1, updatedAt: 1,
  tasks: [{ id: 't1', title: 'Why a queue?', anchorMessageId: 'a1', createdAt: 1, updatedAt: 1 }],
  messages: [
    msg('u1', 'user', 'Plan it'), msg('a1', 'assistant', 'Use a queue'),
    msg('u2', 'user', 'MAIN ONLY'), msg('a2', 'assistant', 'Built'),
    msg('t-u1', 'user', 'Why a queue?', 't1'), msg('t-a1', 'assistant', 'Because order matters', 't1'),
  ],
}

const render = (view: ThreadView | null, extra: Partial<React.ComponentProps<typeof ThreadPanel>> = {}, of: Chat = chat) =>
  renderToStaticMarkup(React.createElement(ThreadPanel, {
    chat: of, view, onViewChange: () => {}, runningBranch: undefined, statusLabel: '',
    identity: { agent: 'claude-code', model: 'small' }, isGatewayRunning: true, coreFailed: false,
    renderLiveActivity: () => null, onShowInChat: () => {}, ...extra,
  }))

describe('ThreadPanel', () => {
  it('shows the reply it branched from, then only its own messages', () => {
    const html = render({ kind: 'thread', threadId: 't1' })
    expect(html).toContain('From the main chat')
    expect(html).toContain('Use a queue')
    expect(html).toContain('Because order matters')
    expect(html).not.toContain('MAIN ONLY')
    expect(html).toContain('2 messages')
    expect(html).toContain('Runs on claude-code · small')
    expect(html).toContain('Reply in this thread')
  })

  it('opens a new thread ready to type in, before anything is saved', () => {
    const html = render({ kind: 'draft', anchorMessageId: 'a2' })
    expect(html).toContain('New thread')
    expect(html).toContain('Not started yet')
    expect(html).toContain('Built')
    expect(html).toContain('Ask anything about the reply above')
    expect(html).not.toContain('Because order matters')
  })

  it('lists the chat\'s threads when none is open', () => {
    const html = render(null)
    expect(html).toContain('Why a queue?')
    expect(html).toContain('2 messages · Because order matters')
    expect(render(null, {}, { ...chat, tasks: undefined })).toContain('Double-click a reply')
  })

  it('offers Stop only while this thread is the one working', () => {
    expect(render({ kind: 'thread', threadId: 't1' }, { runningBranch: 't1', statusLabel: 'Thinking…' })).toContain('Stop this thread')
    const waiting = render({ kind: 'thread', threadId: 't1' }, { runningBranch: null })
    expect(waiting).not.toContain('Stop this thread')
    expect(waiting).toContain('The main chat is working. What you send here waits for it.')
    expect(waiting).toContain('Queue the next message')
  })

  it('shows what is waiting to be sent in this thread, and nothing from the main chat', () => {
    queuedMessages.c = [{ id: 'q1', text: 'MAIN QUEUED' }, { id: 'q2', text: 'THREAD QUEUED', taskRoute: { taskId: 't1' } }]
    const html = render({ kind: 'thread', threadId: 't1' }, { runningBranch: null })
    delete queuedMessages.c
    expect(html).toContain('THREAD QUEUED')
    expect(html).not.toContain('MAIN QUEUED')
  })
})
