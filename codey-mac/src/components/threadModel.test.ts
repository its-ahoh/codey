import { describe, expect, it } from 'vitest'
import type { Chat, ChatMessage } from '../types'
import { branchMessages, branchOfMessage, canStartThread, queuedForBranch, resolveThreadView, threadInfos, threadTitleFor, threadViewForMessage, threadViewKey } from './threadModel'

const msg = (id: string, role: 'user' | 'assistant', taskId?: string, extra: Partial<ChatMessage> = {}): ChatMessage =>
  ({ id, role, content: `${id} text`, timestamp: 1, isComplete: true, ...(taskId ? { taskId } : {}), ...extra })

const chat: Chat = {
  id: 'c', title: 'Chat', workspaceName: 'main', selection: { type: 'none' }, createdAt: 1, updatedAt: 1,
  tasks: [{ id: 't1', title: 'Why a queue?', anchorMessageId: 'a1', createdAt: 1, updatedAt: 1 }],
  messages: [
    msg('u1', 'user'), msg('a1', 'assistant'), msg('u2', 'user'),
    msg('t-u1', 'user', 't1'), msg('a2', 'assistant'), msg('t-a1', 'assistant', 't1'),
  ],
}
const plain: Chat = { ...chat, tasks: undefined, messages: [msg('u1', 'user'), msg('a1', 'assistant')] }
const ids = (messages: ChatMessage[]) => messages.map(m => m.id)

describe('branch views', () => {
  it('keeps thread messages out of the main chat', () => {
    expect(ids(branchMessages(chat, null))).toEqual(['u1', 'a1', 'u2', 'a2'])
  })
  it('hands a chat without threads back untouched', () => {
    expect(branchMessages(plain, null)).toBe(plain.messages)
  })
  it('shows a thread as the message it branched from, then its replies', () => {
    expect(ids(branchMessages(chat, { kind: 'thread', threadId: 't1' }))).toEqual(['a1', 't-u1', 't-a1'])
  })
  it('shows a thread not yet written in as its branch point alone', () => {
    expect(ids(branchMessages(chat, { kind: 'draft', anchorMessageId: 'a2' }))).toEqual(['a2'])
  })
  it('returns to the main chat when the thread or branch point is gone', () => {
    expect(resolveThreadView(chat, { kind: 'thread', threadId: 't1' })).toEqual({ kind: 'thread', threadId: 't1' })
    expect(resolveThreadView(chat, { kind: 'thread', threadId: 'gone' })).toBeNull()
    expect(resolveThreadView(chat, { kind: 'draft', anchorMessageId: 'gone' })).toBeNull()
    expect(resolveThreadView(chat, null)).toBeNull()
  })
  it('knows which branch a message is on', () => {
    expect(branchOfMessage(chat, 't-a1')).toBe('t1')
    expect(branchOfMessage(chat, 'a2')).toBeNull()
    expect(branchOfMessage(chat, undefined)).toBeNull()
  })
})

describe('thread summaries', () => {
  it('counts the thread\'s own messages and previews its last reply', () => {
    expect(threadInfos(chat)).toEqual([{
      id: 't1', title: 'Why a queue?', anchorMessageId: 'a1', messageCount: 2, lastReply: 't-a1 text', lastReplyAt: 1,
    }])
    expect(threadInfos(plain)).toEqual([])
  })
  it('names a thread after the first thing asked in it', () => {
    expect(threadTitleFor('\n  Why a queue?\nmore')).toBe('Why a queue?')
    expect(threadTitleFor('x'.repeat(80))).toHaveLength(60)
    expect(threadTitleFor('   ')).toBe('Thread')
  })
})

describe('where a thread can start', () => {
  it('offers it on a finished reply in the main chat only', () => {
    expect(canStartThread(chat, chat.messages[1])).toBe(true)
    expect(canStartThread(chat, chat.messages[0])).toBe(false) // a user message
    expect(canStartThread(chat, chat.messages[5])).toBe(false) // already in a thread
    expect(canStartThread(chat, msg('s', 'assistant', undefined, { isComplete: false }))).toBe(false)
    expect(canStartThread(chat, msg('f', 'assistant', undefined, { failed: true }))).toBe(false)
  })
  it('is not offered in team chats', () => {
    expect(canStartThread({ ...chat, selection: { type: 'team', name: 'crew' } }, chat.messages[1])).toBe(false)
  })
})

describe('opening a thread from a message', () => {
  const at = (id: string) => chat.messages.find(m => m.id === id)!
  it('returns to the thread a reply already has', () => {
    expect(threadViewForMessage(chat, at('a1'))).toEqual({ kind: 'thread', threadId: 't1' })
  })
  it('opens the newest one when a reply has several', () => {
    const two: Chat = { ...chat, tasks: [...chat.tasks!, { id: 't2', title: 'Again', anchorMessageId: 'a1', createdAt: 2, updatedAt: 2 }] }
    expect(threadViewForMessage(two, at('a1'))).toEqual({ kind: 'thread', threadId: 't2' })
  })
  it('offers a new thread on a reply that has none', () => {
    expect(threadViewForMessage(chat, at('a2'))).toEqual({ kind: 'draft', anchorMessageId: 'a2' })
  })
  it('opens nothing on a message that cannot branch', () => {
    expect(threadViewForMessage(chat, at('u1'))).toBeNull()
    expect(threadViewForMessage(chat, at('t-a1'))).toBeNull()
    expect(threadViewForMessage({ ...chat, selection: { type: 'team', name: 'crew' } }, at('a2'))).toBeNull()
  })
  it('names each view, so a draft and a thread never share state', () => {
    expect(threadViewKey(null)).toBe('')
    expect(threadViewKey({ kind: 'thread', threadId: 't1' })).toBe('t1')
    expect(threadViewKey({ kind: 'draft', anchorMessageId: 'a2' })).toBe('draft:a2')
  })
})

describe('the shared queue', () => {
  const queued = [
    { id: 'q1', text: 'main' },
    { id: 'q2', text: 'thread', taskRoute: { taskId: 't1' } },
    { id: 'q3', text: 'main retry', taskRoute: { taskId: null } },
    { id: 'q4', text: 'gone', taskRoute: { taskId: 'deleted' } },
  ]
  it('shows each composer only its own waiting prompts', () => {
    expect(queuedForBranch(queued, chat, 't1').map(q => q.id)).toEqual(['q2'])
    // Anything not bound to a live thread belongs to the main chat.
    expect(queuedForBranch(queued, chat, null).map(q => q.id)).toEqual(['q1', 'q3', 'q4'])
  })
})
