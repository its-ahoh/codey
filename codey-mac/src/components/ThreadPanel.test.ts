import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import type { Chat, ChatMessage } from '../types'
import type { ThreadView } from './threadModel'

const state: {
  queuedMessages: Record<string, Array<{ id: string; text: string }>>
  pausedQueues: Record<string, true>
  inFlight: Record<string, unknown>
  pendingRestores: Record<string, string>
} = { queuedMessages: {}, pausedQueues: {}, inFlight: {}, pendingRestores: {} }
vi.mock('../hooks/useChats', () => ({
  useChats: () => ({
    state,
    sendMessage: async () => {},
    createThread: async () => 't-new',
    renameThread: async () => {},
    deleteThread: async () => {},
    stopChat: () => {},
    removeQueuedMessage: () => {},
    resumeQueue: () => {},
    clearRestore: () => {},
  }),
}))

import { ThreadPanel } from './ThreadPanel'
import { __resetDrafts, setDraft } from './chatDrafts'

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
    chat: of, view, onViewChange: () => {}, runningThreads: new Set<string>(), statusLabel: '',
    identity: { agent: 'claude-code', model: 'small' }, isGatewayRunning: true, coreFailed: false,
    renderLiveActivity: () => null, onShowInChat: () => {},
    onFolderChanged: () => {}, botIdentity: message => ({ avatar: null, label: message.bot!.toUpperCase() }), ...extra,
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
    // Quick questions have a tab of their own.
    expect(html).not.toContain('Quick questions')
  })

  it('offers Stop only while this thread is the one working', () => {
    expect(render({ kind: 'thread', threadId: 't1' }, { runningThreads: new Set(['t1']), statusLabel: 'Thinking…' })).toContain('Stop this thread')
    // The main chat working does not hold this thread back.
    state.inFlight.c = {}
    const idle = render({ kind: 'thread', threadId: 't1' })
    delete state.inFlight.c
    expect(idle).not.toContain('Stop this thread')
    expect(idle).not.toContain('waits for it')
    expect(idle).toContain('Reply in this thread')
  })

  it('shows what is waiting to be sent in this thread, and nothing from the main chat', () => {
    state.queuedMessages.c = [{ id: 'q1', text: 'MAIN QUEUED' }]
    state.queuedMessages['c#t1'] = [{ id: 'q2', text: 'THREAD QUEUED' }]
    state.pausedQueues['c#t1'] = true
    const html = render({ kind: 'thread', threadId: 't1' })
    state.queuedMessages = {}
    state.pausedQueues = {}
    expect(html).toContain('THREAD QUEUED')
    expect(html).not.toContain('MAIN QUEUED')
    expect(html).toContain('Resume')
  })

  it('lets a thread be renamed and deleted, but not deleted while the chat works', () => {
    const idle = render({ kind: 'thread', threadId: 't1' })
    expect(idle).toContain('Click to rename')
    expect(idle).toContain('title="Delete this thread"')
    expect(render({ kind: 'thread', threadId: 't1' }, { runningThreads: new Set(['t1']) })).toContain('Wait until this chat is done working')
    // A thread that does not exist yet has nothing to delete.
    expect(render({ kind: 'draft', anchorMessageId: 'a2' })).not.toContain('Delete this thread')
  })

  it('shows a permission request under the thread\'s last reply', () => {
    const html = render({ kind: 'thread', threadId: 't1' }, { permissionCard: React.createElement('div', null, 'ALLOW TOOLS?') })
    expect(html).toContain('ALLOW TOOLS?')
  })

  it('says who answered in a team, hides members without a turn, and shows why one failed', () => {
    const member = (bot: string, botStatus: ChatMessage['botStatus'], content: string, extra: Partial<ChatMessage> = {}) =>
      msg(bot, 'assistant', content, 't1', { teamTurnId: 'tt', teamName: 'duo', bot, botStatus, ...extra })
    const team = { ...chat, messages: [...chat.messages, member('alice', 'done', 'Mine is done'), member('ben', 'pending', ''), member('carl', 'failed', '', { botFailureReason: 'NO KEY' })] }
    const html = render({ kind: 'thread', threadId: 't1' }, {}, team)
    expect(html).toContain('ALICE')
    expect(html).toContain('NO KEY')
    expect(html).not.toContain('BEN')
  })

  it('offers the way out when the folder is gone', () => {
    const broken = (extra: Partial<ChatMessage>) => render({ kind: 'thread', threadId: 't1' }, {}, { ...chat, messages: [...chat.messages, msg('e', 'assistant', 'RAW ERROR', 't1', { failed: true, ...extra })] })
    expect(broken({ folderMissing: { workingDir: '/gone' } } as Partial<ChatMessage>)).toContain('Choose folder')
  })

  it('keeps a half-typed text when the panel is mounted again', () => {
    setDraft('c#t1', { text: 'half a question', attachments: [] })
    expect(render({ kind: 'thread', threadId: 't1' })).toContain('half a question')
    expect(render({ kind: 'draft', anchorMessageId: 'a2' })).not.toContain('half a question')
    __resetDrafts()
  })

  it('shows an image in a reply, and marks turns undone from the main chat', () => {
    const image = { ...chat, messages: [...chat.messages, msg('t-a2', 'assistant', '![chart](</repo/.codey/uploads/outputs/1-ab-chart.png>)', 't1', { undone: true })] }
    const html = render({ kind: 'thread', threadId: 't1' }, {}, image)
    expect(html).toMatch(/<img[^>]*chart/)
    expect(html).toContain('Undone from the main chat')
  })
})
