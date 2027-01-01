import { describe, expect, it } from 'vitest'
import { chatTurnKey, turnKeyChatId } from '../../../packages/core/src/chat-tasks'
import { reducer, type State } from './useChats'
import { readyDeliveries } from './messageQueue'
import type { Chat, ChatMessage } from '../types'

// What the chat store takes for granted, attacked with random but repeatable
// event orders: a main turn, two threads, a second chat, refreshes that arrive
// late, stops, errors and queued prompts. `INVARIANT_RUNS=2000` digs deeper.
const RUNS = Number(process.env.INVARIANT_RUNS) || 60
const random = (seed: number) => () => {
  seed = (seed + 0x6d2b79f5) | 0
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296
}
const row = (id: string, role: 'user' | 'assistant', taskId?: string): ChatMessage => ({ id, role, content: id, timestamp: 1, isComplete: true, taskId })

function run(seed: number): void {
  const next = random(seed)
  const pick = <T,>(items: T[]) => items[Math.floor(next() * items.length)]
  const tasks = ['t1', 't2'].map(id => ({ id, title: id, anchorMessageId: 'a0', createdAt: 1, updatedAt: 1 }))
  // The gateway's side: what it has saved, and which prompts are being worked on.
  const saved: Record<string, Chat> = Object.fromEntries(['c1', 'c2'].map(id => [id, {
    id, title: id, workspaceName: 'w', selection: { type: 'none' }, createdAt: 1, updatedAt: 1, tasks, messages: [row('u0', 'user'), row('a0', 'assistant')],
  } as Chat]))
  let s: State = {
    chats: { ...saved }, order: ['c1', 'c2'], selectedChatId: 'c1', inFlight: {}, collapsedWorkspaces: {}, workspaces: ['w'],
    pendingRestores: {}, unreadChats: {}, pendingPermissions: {}, queuedMessages: {}, pausedQueues: {},
  }
  let n = 0
  const sent = new Set<string>()
  const accounted = new Set<string>()
  const split = (lane: string) => { const chatId = turnKeyChatId(lane); return { chatId, threadId: lane === chatId ? undefined : lane.slice(chatId.length + 1) } }
  const start = (lane: string, text: string) => {
    const { chatId, threadId } = split(lane)
    const user = { ...row(`u${++n}`, 'user', threadId), content: text }
    s = reducer(s, { type: 'startSend', chatId, threadId, userMessage: user, assistantMessageId: `a${n}` })
    accounted.add(text)
    // The gateway saves a prompt a moment later, or only after a refresh.
    if (next() < 0.7) saved[chatId] = { ...saved[chatId], messages: [...saved[chatId].messages, user] }
  }
  const save = (chatId: string, messages: ChatMessage[]) => { saved[chatId] = { ...saved[chatId], messages: [...saved[chatId].messages.filter(m => !messages.some(x => x.id === m.id)), ...messages] } }
  const refresh = (chatId: string) => {
    s = reducer(s, { type: 'upsert', chat: saved[chatId] })
    const known = new Set(saved[chatId].messages.map(m => m.id))
    const idle = s.chats[chatId].messages.filter(m => !known.has(m.id) && !s.inFlight[chatTurnKey(chatId, m.taskId)])
    expect(idle.map(m => m.id), `seed ${seed}: an idle conversation shows what the gateway saved`).toEqual([])
  }
  const ops: Record<string, () => void> = {
    send: () => {
      const lane = chatTurnKey(pick(['c1', 'c2']), pick([undefined, 't1', 't2']))
      const text = `p${++n}`
      sent.add(text)
      const { chatId, threadId } = split(lane)
      if (s.pausedQueues[lane]) s = reducer(s, { type: 'resumeQueue', chatId, threadId })
      if (s.inFlight[lane] || s.queuedMessages[lane]?.length) s = reducer(s, { type: 'enqueueMessage', chatId, threadId, message: { id: text, text } })
      else start(lane, text)
    },
    token: () => { const lane = pick(Object.keys(s.inFlight)); if (lane) s = reducer(s, { type: 'streamToken', ...split(lane), token: 'x' }) },
    tool: () => { const lane = pick(Object.keys(s.inFlight)); if (lane) s = reducer(s, { type: 'toolCall', ...split(lane), entry: { id: `tc${++n}`, type: 'tool_start', message: '' }, status: 'working' }) },
    done: () => {
      const lane = pick(Object.keys(s.inFlight)); if (!lane) return
      const { chatId, threadId } = split(lane); const turn = s.inFlight[lane]
      const user = s.chats[chatId].messages.find(m => m.id === turn.userMessageId)
      // A turn this window did not start is saved under the gateway's own id,
      // and the window asks for the saved chat once it ends.
      const adopted = turn.assistantMessageId.startsWith('ad')
      save(chatId, [...(user ? [user] : []), row(adopted ? `srv${++n}` : turn.assistantMessageId, 'assistant', threadId)])
      s = reducer(s, { type: 'completeSend', chatId, threadId, assistantMessageId: turn.assistantMessageId, content: 'reply', taskId: threadId ?? null, pendingTeam: null })
      if (adopted) refresh(chatId)
    },
    error: () => {
      const lane = pick(Object.keys(s.inFlight)); if (!lane) return
      const { chatId, threadId } = split(lane); const turn = s.inFlight[lane]
      const user = s.chats[chatId].messages.find(m => m.id === turn.userMessageId)
      save(chatId, [...(user ? [user] : []), row(turn.assistantMessageId, 'assistant', threadId)])
      s = reducer(s, { type: 'errorSend', chatId, threadId, assistantMessageId: turn.assistantMessageId, error: 'boom' })
    },
    stop: () => {
      const lane = pick(Object.keys(s.inFlight)); if (!lane) return
      const { chatId, threadId } = split(lane); const turn = s.inFlight[lane]
      const text = s.chats[chatId].messages.find(m => m.id === turn.userMessageId)?.content ?? ''
      saved[chatId] = { ...saved[chatId], messages: saved[chatId].messages.filter(m => m.id !== turn.userMessageId) }
      s = reducer(s, { type: 'stoppedSend', chatId, threadId, text })
      expect(s.pendingRestores[lane]).toBe(text)
      expect(readyDeliveries(s.queuedMessages, s.inFlight, new Set(), s.pausedQueues).map(d => d.chatId), 'a stop holds the queue behind it').not.toContain(lane)
      s = reducer(s, { type: 'clearRestore', chatId, threadId })
    },
    refresh: () => refresh(pick(['c1', 'c2'])),
    reloadAll: () => { s = reducer(s, { type: 'loaded', chats: Object.values(saved) }) },
    adopt: () => {
      const chatId = pick(['c1', 'c2']); const threadId = pick([undefined, 't1']); const lane = chatTurnKey(chatId, threadId)
      if (s.inFlight[lane]) return
      save(chatId, [row(`x${++n}`, 'user', threadId)])
      s = reducer(s, { type: 'adoptInFlight', chat: saved[chatId], threadId, assistantMessageId: `ad${n}` })
    },
    dropQueued: () => { const lane = pick(Object.keys(s.queuedMessages)); if (lane) { const m = pick(s.queuedMessages[lane]); accounted.add(m.text); s = reducer(s, { type: 'removeQueuedMessage', ...split(lane), id: m.id }) } },
    drain: () => { for (const { chatId: lane, message } of readyDeliveries(s.queuedMessages, s.inFlight, new Set(), s.pausedQueues)) { s = reducer(s, { type: 'dequeueMessage', ...split(lane) }); start(lane, message.text) } },
    select: () => { s = reducer(s, { type: 'select', chatId: pick(['c1', 'c2']) }) },
  }
  const trail: string[] = []
  for (let step = 0; step < 60; step++) {
    const op = pick(Object.keys(ops)); trail.push(op); ops[op]()
    const where = `seed ${seed} after ${trail.slice(-7).join(', ')}`
    for (const chat of Object.values(s.chats)) {
      const ids = chat.messages.map(m => m.id)
      expect(new Set(ids).size, `${where}: a message shows once`).toBe(ids.length)
    }
    for (const [lane, turn] of Object.entries(s.inFlight)) {
      const { chatId, threadId } = split(lane)
      const reply = s.chats[chatId].messages.find(m => m.id === turn.assistantMessageId)
      expect(reply, `${where}: a running turn has its reply on screen`).toBeTruthy()
      expect(reply!.taskId, `${where}: in its own conversation`).toBe(threadId)
    }
    for (const chat of Object.values(s.chats)) {
      const live = new Set(Object.values(s.inFlight).map(t => t.assistantMessageId))
      expect(chat.messages.filter(m => m.isComplete === false && !live.has(m.id)).map(m => m.id), `${where}: nothing spins without a turn`).toEqual([])
    }
    const waiting = new Set(Object.values(s.queuedMessages).flat().map(m => m.text))
    expect([...sent].filter(text => !accounted.has(text) && !waiting.has(text)), `${where}: no prompt is lost`).toEqual([])
    for (const lane of Object.keys(s.pausedQueues)) expect(s.queuedMessages[lane]?.length, `${where}: a pause holds something`).toBeTruthy()
    expect(Object.keys(s.chats).sort(), where).toEqual([...s.order].sort())
  }
}

describe('the chat store', () => {
  it(`holds its rules through ${RUNS} random event orders`, () => { for (let seed = 1; seed <= RUNS; seed++) run(seed) })
})
