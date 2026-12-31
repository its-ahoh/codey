import { describe, it, expect } from 'vitest'
import { chatPermissions, reducer, shouldAdoptExternalTurn, type State } from './useChats'
import { readyDeliveries } from './messageQueue'
import type { Chat } from '../types'

const emptyState = (): State => ({
  chats: {}, order: [], selectedChatId: null, inFlight: {},
  collapsedWorkspaces: {}, workspaces: [], pendingRestores: {},
  unreadChats: {}, pendingPermissions: {}, queuedMessages: {}, pausedQueues: {},
})

// A chat as it exists server-side at turn start: the user message is already
// persisted (appendMessage in gateway.sendToChat), no assistant message yet.
const makeChat = (overrides: Partial<Chat> = {}): Chat => ({
  id: 'c1', title: 'Captured task', workspaceName: 'codey',
  selection: { type: 'none' }, createdAt: 1, updatedAt: 1,
  messages: [{ id: 'u1', role: 'user', content: 'do the thing', timestamp: 1, isComplete: true }],
  ...overrides,
})

function baseState(): State {
  return {
    chats: { c1: { id: 'c1', title: 't', workspaceName: 'ws', selection: { type: 'team', name: 'team' }, messages: [], createdAt: 0, updatedAt: 0 } },
    order: ['c1'], selectedChatId: 'c1',
    inFlight: { c1: { assistantMessageId: 'asst-x', userMessageId: 'u1', agentStatus: 'thinking' } },
    collapsedWorkspaces: {}, workspaces: ['ws'], pendingRestores: {}, unreadChats: {}, pendingPermissions: {}, queuedMessages: {}, pausedQueues: {},
  };
}

describe('team reducer routing', () => {
  it('teamStart exposes the full serial roster as pending and botStart promotes one card', () => {
    let s = baseState();
    s.chats.c1.messages = [{ id: 'asst-x', role: 'assistant', content: '', timestamp: 1, isComplete: false }]
    s = reducer(s, {
      type: 'teamStart', chatId: 'c1', teamTurnId: 'tt1', teamName: 'team', mode: 'auto',
      bots: [
        { messageId: 'w1', step: 1, bot: 'pm' },
        { messageId: 'w2', step: 2, bot: 'developer' },
      ],
    });
    expect(s.chats.c1.messages.map(message => [message.bot, message.botStatus])).toEqual([
      ['pm', 'pending'], ['developer', 'pending'],
    ]);

    s = reducer(s, { type: 'botStart', chatId: 'c1', teamTurnId: 'tt1', messageId: 'w1', step: 1, bot: 'pm', reason: 'kickoff' });
    expect(s.chats.c1.messages.find(message => message.id === 'w1')).toMatchObject({ botStatus: 'running', advisorReason: 'kickoff' });
    expect(s.chats.c1.messages).toHaveLength(2);
  });

  it('botStart appends a running bot message with the backend id', () => {
    let s = baseState();
    s.chats.c1.messages = [{ id: 'asst-x', role: 'assistant', content: '', timestamp: 1, isComplete: false }]
    s = reducer(s, { type: 'botStart', chatId: 'c1', teamTurnId: 'tt1', messageId: 'w1', step: 1, bot: 'pm', reason: 'kickoff', agent: 'codex', model: 'gpt-5' });
    const m = s.chats.c1.messages.find(x => x.id === 'w1')!;
    expect(m).toMatchObject({ id: 'w1', role: 'assistant', teamTurnId: 'tt1', bot: 'pm', botStatus: 'running', advisorReason: 'kickoff', agent: 'codex', model: 'gpt-5' });
    expect(s.chats.c1.messages.some(x => x.id === 'asst-x')).toBe(false)
  });

  it('streamToken/toolCall route to the event messageId, not the single inFlight id', () => {
    let s = baseState();
    s = reducer(s, { type: 'botStart', chatId: 'c1', teamTurnId: 'tt1', messageId: 'w1', step: 1, bot: 'a', reason: '' });
    s = reducer(s, { type: 'botStart', chatId: 'c1', teamTurnId: 'tt1', messageId: 'w2', step: 2, bot: 'b', reason: '' });
    s = reducer(s, { type: 'streamToken', chatId: 'c1', token: 'hi', messageId: 'w1' });
    s = reducer(s, { type: 'toolCall', chatId: 'c1', entry: { id: 't', type: 'tool_start', tool: 'Read', message: 'Read(a)' }, status: 'working', messageId: 'w2' });
    expect(s.chats.c1.messages.find(x => x.id === 'w1')!.content).toBe('hi');
    expect(s.chats.c1.messages.find(x => x.id === 'w2')!.toolCalls).toHaveLength(1);
    expect(s.chats.c1.messages.find(x => x.id === 'w1')!.toolCalls ?? []).toHaveLength(0);
  });

  it('botEnd sets status', () => {
    let s = baseState();
    s = reducer(s, { type: 'botStart', chatId: 'c1', teamTurnId: 'tt1', messageId: 'w1', step: 1, bot: 'a', reason: '' });
    s = reducer(s, { type: 'botEnd', chatId: 'c1', messageId: 'w1', step: 1, status: 'done' });
    expect(s.chats.c1.messages.find(x => x.id === 'w1')!.botStatus).toBe('done');
  });

  it('keeps rewritten media content and attachments on completed replies', () => {
    const attachment = { id: 'image', name: 'chart.png', path: '/snap/chart.png', mimeType: 'image/png', size: 1 }
    let s = baseState()
    s.chats.c1.messages = [{ id: 'a1', role: 'assistant', content: '', timestamp: 1 }]
    s = reducer(s, {
      type: 'completeSend',
      chatId: 'c1',
      assistantMessageId: 'a1',
      content: '![Chart](</snap/chart.png>)',
      attachments: [attachment],
    })
    expect(s.chats.c1.messages[0]).toMatchObject({
      content: '![Chart](</snap/chart.png>)',
      attachments: [attachment],
    })
  });

  it('stores live blackboard updates on the bot message', () => {
    let s = baseState();
    s = reducer(s, { type: 'botStart', chatId: 'c1', teamTurnId: 'tt1', messageId: 'w1', step: 1, bot: 'a', reason: '' });
    const blackboard = {
      facts: [{ bot: 'a', step: 1, text: 'The API is stable' }],
      decisions: [],
      handoffs: [],
      open: [],
    };
    s = reducer(s, { type: 'blackboardUpdate', chatId: 'c1', teamTurnId: 'tt1', messageId: 'w1', blackboard });
    expect(s.chats.c1.messages.find(message => message.id === 'w1')?.teamBlackboard).toEqual(blackboard);
  });

  it('attaches a terminal team summary only when teamEnd arrives', () => {
    let s = baseState();
    s = reducer(s, { type: 'botStart', chatId: 'c1', teamTurnId: 'tt1', messageId: 'w1', step: 1, bot: 'a', reason: '' });
    expect(s.chats.c1.messages.find(x => x.id === 'w1')!.teamSummary).toBeUndefined();
    const summary = {
      completed: [{ bot: 'a', step: 1, text: 'Implemented change' }],
      failures: [],
      nextUserActions: [],
      finalizedAt: 100,
    };
    const taskBrief = {
      goal: 'Implement change',
      state: { progress: 100, status: 'done' as const },
      timeline: [],
      generatedAt: 101,
    };
    s = reducer(s, { type: 'teamEnd', chatId: 'c1', teamTurnId: 'tt1', summary, taskBrief });
    expect(s.chats.c1.messages.find(x => x.id === 'w1')!.teamSummary).toEqual(summary);
    expect(s.chats.c1.taskBrief).toEqual(taskBrief);
  });

  it('concatenates thinking tokens without changing language or whitespace', () => {
    let s = baseState();
    const source = `\n\u4FDD\u7559\u539F\u6587\nEnglish text  `;
    s = reducer(s, { type: 'botStart', chatId: 'c1', teamTurnId: 'tt1', messageId: 'w1', step: 1, bot: 'a', reason: '' });
    s = reducer(s, { type: 'thinkingToken', chatId: 'c1', token: source.slice(0, 4), step: 1, messageId: 'w1' });
    s = reducer(s, { type: 'thinkingToken', chatId: 'c1', token: source.slice(4), step: 1, messageId: 'w1' });
    expect(s.chats.c1.messages.find(x => x.id === 'w1')!.thinkingByStep?.[1]).toBe(source);
  });

  it('stores a team completion as group metadata instead of a standalone bubble', () => {
    let s = baseState()
    s = reducer(s, { type: 'botStart', chatId: 'c1', teamTurnId: 'tt1', messageId: 'w1', step: 1, bot: 'a', reason: '' })
    s = reducer(s, { type: 'completeSend', chatId: 'c1', assistantMessageId: 'asst-x', content: '### 🧠 Team blackboard\n\n**Facts:**\n- useful', teamTurnId: 'tt1' })
    const footer = s.chats.c1.messages.find(x => x.id === 'asst-x')!
    expect(footer).toMatchObject({ teamTurnId: 'tt1', teamName: 'team', isComplete: true })
    expect(footer.bot).toBeUndefined()
    expect(s.inFlight.c1).toBeUndefined()
  })
});

// Regression: quick-capture (and paired-channel) turns are created + run in the
// main process, so the renderer has no inFlight entry and previously dropped
// every live event until 'done' — the chat was invisible until refresh and
// showed no "working" indicator. adoptInFlight is how the renderer adopts such
// turns on their first live event.
describe('reducer: adoptInFlight (externally-initiated turns)', () => {
  it('inserts the chat, appends an assistant stub, and opens an inFlight entry', () => {
    const chat = makeChat()
    const next = reducer(emptyState(), { type: 'adoptInFlight', chat, assistantMessageId: 'a1' })
    expect(next.chats['c1']).toBeDefined()
    expect(next.order).toContain('c1')
    const msgs = next.chats['c1'].messages
    expect(msgs).toHaveLength(2) // persisted user msg + new assistant stub
    expect(msgs[1]).toMatchObject({ id: 'a1', role: 'assistant', content: '', isComplete: false })
    expect(next.inFlight['c1']).toMatchObject({ assistantMessageId: 'a1', userMessageId: 'u1', agentStatus: 'thinking' })
  })

  it('lets subsequent live events render (streamToken appends to the stub)', () => {
    const chat = makeChat()
    let s = reducer(emptyState(), { type: 'adoptInFlight', chat, assistantMessageId: 'a1' })
    s = reducer(s, { type: 'streamToken', chatId: 'c1', token: 'Hello' })
    const stub = s.chats['c1'].messages.find(m => m.id === 'a1')
    expect(stub?.content).toBe('Hello')
    expect(s.inFlight['c1'].agentStatus).toBe('writing')
  })

  it('is a no-op when the chat is already in flight (no double adopt)', () => {
    const chat = makeChat()
    const s1 = reducer(emptyState(), { type: 'adoptInFlight', chat, assistantMessageId: 'a1' })
    const s2 = reducer(s1, { type: 'adoptInFlight', chat, assistantMessageId: 'a2' })
    expect(s2).toBe(s1) // unchanged reference
    expect(s2.chats['c1'].messages).toHaveLength(2) // not a second stub
  })

  it('does not adopt a post-run skill notice as a new turn', () => {
    expect(shouldAdoptExternalTurn(
      { type: 'info', chatId: 'c1', message: 'Save this skill?', skillNotice: true },
      false,
      false,
    )).toBe(false)
    expect(shouldAdoptExternalTurn(
      { type: 'stream', chatId: 'c1', token: 'hello' },
      false,
      false,
    )).toBe(true)
  })
})

describe('startSend seeds the turn header', () => {
  const userMessage = { id: 'u1', role: 'user' as const, content: 'go', timestamp: 1, isComplete: true }
  const sendState = (chat: Partial<Chat> = {}): State => ({
    ...emptyState(),
    chats: { c1: { id: 'c1', title: 't', workspaceName: 'ws', selection: { type: 'none' }, messages: [], createdAt: 0, updatedAt: 0, ...chat } },
    order: ['c1'], selectedChatId: 'c1',
  })

  it('puts the caller-resolved agent/model on the assistant stub', () => {
    const s = reducer(sendState(), { type: 'startSend', chatId: 'c1', userMessage, assistantMessageId: 'a1', agent: 'claude-code', model: 'claude-opus-5' })
    expect(s.chats.c1.messages.find(m => m.id === 'a1')).toMatchObject({
      agent: 'claude-code', model: 'claude-opus-5', isComplete: false,
    })
  })

  it("falls back to the chat's own overrides when the caller passes none", () => {
    const s = reducer(sendState({ agent: 'codex', model: 'gpt-5' }), { type: 'startSend', chatId: 'c1', userMessage, assistantMessageId: 'a1' })
    expect(s.chats.c1.messages.find(m => m.id === 'a1')).toMatchObject({ agent: 'codex', model: 'gpt-5' })
  })

  it('leaves the stub unidentified when nothing is known', () => {
    const s = reducer(sendState(), { type: 'startSend', chatId: 'c1', userMessage, assistantMessageId: 'a1' })
    const stub = s.chats.c1.messages.find(m => m.id === 'a1')!
    expect(stub.agent).toBeUndefined()
    expect(stub.model).toBeUndefined()
  })

  it('keeps the signed-out mark on a failed turn', () => {
    let s = reducer(sendState(), { type: 'startSend', chatId: 'c1', userMessage, assistantMessageId: 'a1' })
    s = reducer(s, { type: 'completeSend', chatId: 'c1', assistantMessageId: 'a1', content: 'Error: Not logged in', authRequired: { agent: 'claude-code' } })
    const message = s.chats.c1.messages.find(m => m.id === 'a1')!
    expect(message.authRequired).toEqual({ agent: 'claude-code' })
    expect(message.failed).toBe(true)
  })

  it('completeSend overwrites the provisional identity with what actually ran', () => {
    let s = reducer(sendState(), { type: 'startSend', chatId: 'c1', userMessage, assistantMessageId: 'a1', agent: 'claude-code', model: 'claude-opus-5' })
    s = reducer(s, { type: 'completeSend', chatId: 'c1', assistantMessageId: 'a1', content: 'done', agent: 'codex', model: 'gpt-5', tokens: 2100, durationSec: 60 })
    expect(s.chats.c1.messages.find(m => m.id === 'a1')).toMatchObject({
      agent: 'codex', model: 'gpt-5', tokens: 2100, durationSec: 60, isComplete: true,
    })
  })
})

describe('message queue', () => {
  const q = (text: string, id: string) => ({ type: 'enqueueMessage' as const, chatId: 'c1', message: { id, text } })

  it('enqueue appends in order', () => {
    let s = baseState()
    s = reducer(s, q('one', 'q1'))
    s = reducer(s, q('two', 'q2'))
    expect(s.queuedMessages.c1.map(m => m.text)).toEqual(['one', 'two'])
  })

  it('dequeue removes the head', () => {
    let s = baseState()
    s = reducer(s, q('one', 'q1'))
    s = reducer(s, q('two', 'q2'))
    s = reducer(s, { type: 'dequeueMessage', chatId: 'c1' })
    expect(s.queuedMessages.c1.map(m => m.text)).toEqual(['two'])
    s = reducer(s, { type: 'dequeueMessage', chatId: 'c1' })
    expect(s.queuedMessages.c1).toBeUndefined()
  })

  it('removeQueuedMessage drops one by id', () => {
    let s = baseState()
    s = reducer(s, q('one', 'q1'))
    s = reducer(s, q('two', 'q2'))
    s = reducer(s, { type: 'removeQueuedMessage', chatId: 'c1', id: 'q1' })
    expect(s.queuedMessages.c1.map(m => m.text)).toEqual(['two'])
  })

  it('stopping a turn pauses the queue so nothing fires after an interrupt', () => {
    let s = baseState()
    s.chats.c1.messages = [
      { id: 'u1', role: 'user', content: 'go', timestamp: 1, isComplete: true },
      { id: 'asst-x', role: 'assistant', content: '', timestamp: 1, isComplete: false },
    ]
    s = reducer(s, q('one', 'q1'))
    s = reducer(s, { type: 'stoppedSend', chatId: 'c1', text: 'go' })
    expect(s.queuedMessages.c1.map(m => m.text)).toEqual(['one'])
    expect(s.pausedQueues.c1).toBe(true)
    expect(readyDeliveries(s.queuedMessages, s.inFlight, new Set(), s.pausedQueues)).toEqual([])
  })

  it('resuming lets the paused queue drain again', () => {
    let s = baseState()
    s = reducer(s, q('one', 'q1'))
    s = reducer(s, { type: 'clearInFlight', chatId: 'c1' })
    expect(s.pausedQueues.c1).toBe(true)
    s = reducer(s, { type: 'resumeQueue', chatId: 'c1' })
    expect(s.pausedQueues.c1).toBeUndefined()
    expect(readyDeliveries(s.queuedMessages, s.inFlight, new Set(), s.pausedQueues).map(r => r.message.text)).toEqual(['one'])
  })

  it('dropping the last paused prompt ends the pause', () => {
    let s = baseState()
    s = reducer(s, q('one', 'q1'))
    s = reducer(s, { type: 'clearInFlight', chatId: 'c1' })
    s = reducer(s, { type: 'removeQueuedMessage', chatId: 'c1', id: 'q1' })
    expect(s.queuedMessages.c1).toBeUndefined()
    expect(s.pausedQueues.c1).toBeUndefined()
  })

  it('clearing a stale in-flight turn pauses the queue too', () => {
    let s = baseState()
    s = reducer(s, q('one', 'q1'))
    s = reducer(s, { type: 'clearInFlight', chatId: 'c1' })
    expect(s.queuedMessages.c1.map(m => m.text)).toEqual(['one'])
    expect(s.pausedQueues.c1).toBe(true)
  })

  it('deleting a chat drops its queue', () => {
    let s = baseState()
    s = reducer(s, q('one', 'q1'))
    s = reducer(s, { type: 'remove', chatId: 'c1' })
    expect(s.queuedMessages.c1).toBeUndefined()
  })
})

describe('member identity and failure delivery', () => {
  it('keeps the selected bot identity while streaming and receives terminal failure', () => {
    let s: State = { ...emptyState(), chats: { c1: makeChat({ selection: { type: 'bot', name: 'alice' } }) } }
    s = reducer(s, { type: 'startSend', chatId: 'c1', assistantMessageId: 'a', userMessage: { id: 'u2', role: 'user', content: 'go', timestamp: 2 } })
    expect(s.chats.c1.messages.at(-1)?.bot).toBe('alice')
    s = reducer(s, { type: 'completeSend', chatId: 'c1', assistantMessageId: 'a', content: 'Could not complete', bot: 'alice', botStatus: 'failed' })
    expect(s.chats.c1.messages.at(-1)?.botStatus).toBe('failed')
  })
  it('delivers bot failure details before history is reloaded', () => {
    let s = baseState()
    s = reducer(s, { type: 'botStart', chatId: 'c1', teamTurnId: 't', messageId: 'a', step: 1, bot: 'alice' })
    s = reducer(s, { type: 'botEnd', chatId: 'c1', messageId: 'a', step: 1, status: 'failed', failureReason: 'Missing permission', nextUserAction: { text: 'Grant access' } })
    expect(s.chats.c1.messages.find(m => m.id === 'a')).toMatchObject({ botStatus: 'failed', botFailureReason: 'Missing permission', botNextUserAction: { text: 'Grant access' } })
  })
  it('shows the fallback agent, model and warning on a bot bubble', () => {
    let s = baseState()
    s = reducer(s, { type: 'botStart', chatId: 'c1', teamTurnId: 't', messageId: 'a', step: 1, bot: 'alice', agent: 'claude-code', model: 'model-a' })
    const fallback = { from: 'claude-code(model-a)', to: 'codex(model-b)', reason: 'Rate limit reached' }
    s = reducer(s, { type: 'botEnd', chatId: 'c1', messageId: 'a', step: 1, status: 'done', agent: 'codex', model: 'model-b', fallback })
    expect(s.chats.c1.messages.find(m => m.id === 'a')).toMatchObject({ botStatus: 'done', agent: 'codex', model: 'model-b', fallback })
  })
  it('keeps the planned bot agent and model without a fallback', () => {
    let s = baseState()
    s = reducer(s, { type: 'botStart', chatId: 'c1', teamTurnId: 't', messageId: 'a', step: 1, bot: 'alice', agent: 'claude-code', model: 'model-a' })
    s = reducer(s, { type: 'botEnd', chatId: 'c1', messageId: 'a', step: 1, status: 'done' })
    const m = s.chats.c1.messages.find(x => x.id === 'a')
    expect(m).toMatchObject({ agent: 'claude-code', model: 'model-a' })
    expect(m?.fallback).toBeUndefined()
  })
})

 it('keeps terminal team errors after the generic stub has been removed', () => {
    let s = baseState()
    s = reducer(s, { type: 'botStart', chatId: 'c1', teamTurnId: 't', messageId: 'a', step: 1, bot: 'alice' })
    s = reducer(s, { type: 'errorSend', chatId: 'c1', assistantMessageId: 'asst-x', error: 'Team interrupted by an error' })
    expect(s.chats.c1.messages.at(-1)?.content).toBe('Team interrupted by an error')
    expect(s.inFlight.c1).toBeUndefined()
  })

describe('task identity through the conversation UI', () => {
  it('adopts the server-matched task for both messages and later replies', () => {
    let state: State = { ...emptyState(), chats: { c1: makeChat({ messages: [] }) }, order: ['c1'] }
    state = reducer(state, { type: 'startSend', chatId: 'c1', assistantMessageId: 'a1', userMessage: {
      id: 'u1', role: 'user', content: 'Build a homepage', timestamp: 1,
    } })
    const tasks = [{ id: 'website', title: 'Website', createdAt: 1, updatedAt: 1 }]
    state = reducer(state, { type: 'completeSend', chatId: 'c1', assistantMessageId: 'a1', content: 'Done', taskId: 'website', tasks })
    expect(state.chats.c1.messages.map(message => message.taskId)).toEqual(['website', 'website'])
    expect(state.chats.c1.tasks).toEqual(tasks)
  })
  it('keeps task identity on the streaming reply and queued delivery', () => {
    const chat = makeChat({ messages: [], selection: { type: 'none' } })
    let state: State = { ...emptyState(), chats: { c1: chat }, order: ['c1'] }
    state = reducer(state, { type: 'startSend', chatId: 'c1', assistantMessageId: 'a1', userMessage: {
      id: 'u1', role: 'user', content: 'Website', timestamp: 1, taskId: 'website',
    } })
    expect(state.chats.c1.messages[1].taskId).toBe('website')
    state = reducer(state, { type: 'enqueueMessage', chatId: 'c1', message: {
      id: 'q1', text: 'Icon', taskRoute: { taskId: 'icon' },
    } })
    state = reducer(state, { type: 'tasksUpdated', chatId: 'c1', tasks: [
      { id: 'website', title: 'Website', createdAt: 1, updatedAt: 1 },
      { id: 'icon', title: 'Icon', createdAt: 1, updatedAt: 1 },
    ] })
    expect(state.chats.c1.messages[1].isComplete).toBe(false)
    expect(state.inFlight.c1.assistantMessageId).toBe('a1')
    expect(readyDeliveries(state.queuedMessages, {}, new Set(), {})[0].message.taskRoute?.taskId).toBe('icon')
    state = reducer(state, { type: 'stoppedSend', chatId: 'c1', text: 'Website' })
    expect(state.pendingRestoreTasks?.c1).toBe('website')
    expect(state.queuedMessages.c1[0].taskRoute?.taskId).toBe('icon')
  })
})

describe('memory usage on completion', () => {
  const memoryUsed = [{ id: 'memory-1', version: 2, content: 'Use npm', audience: 'private' as const, source: 'Remember to use npm', botName: 'alice' }]
  it('keeps snapshots on direct replies and on team replies without a footer', () => {
    for (const team of [false, true]) {
      const s = baseState()
      s.chats.c1.messages = [{ id: 'bot-message', role: 'assistant', content: 'Done', timestamp: 1,
        ...(team ? { bot: 'alice', teamTurnId: 'tt' } : {}) }]
      const next = reducer(s, { type: 'completeSend', chatId: 'c1', assistantMessageId: team ? 'placeholder' : 'bot-message',
        content: team ? '' : 'Done', memoryUsed, ...(team ? { teamTurnId: 'tt' } : {}) })
      expect(next.chats.c1.messages.find(m => m.id === 'bot-message')!.memoryUsed).toEqual(memoryUsed)
    }
  })
})


describe('settled turn reconciliation', () => {
  it('recovers a missed terminal event and replaces optimistic messages', () => {
    const state = baseState()
    state.chats.c1.messages = [{ id: 'asst-x', role: 'assistant', content: 'partial', timestamp: 2, isComplete: false }]
    state.pendingPermissions.c1 = ['Bash']
    state.queuedMessages.c1 = [{ id: 'next', text: 'follow up' }]
    const chat = makeChat({ messages: [{ id: 'server-reply', role: 'assistant', content: 'Finished', timestamp: 3, isComplete: true }] })
    const next = reducer(state, { type: 'reconcileSettled', chat, assistantMessageId: 'asst-x' })
    expect(next.chats.c1).toEqual(chat)
    expect(next.inFlight.c1).toBeUndefined()
    expect(next.pendingPermissions.c1).toBeUndefined()
    expect(next.queuedMessages.c1).toEqual(state.queuedMessages.c1)
  })

  it('ignores a snapshot for a previous turn', () => {
    const state = baseState()
    expect(reducer(state, { type: 'reconcileSettled', chat: makeChat(), assistantMessageId: 'old-turn' })).toBe(state)
  })
})


describe('automatic Bot execution handoff', () => {
  it('switches to the group, removes optimistic source messages and preserves source tasks', () => {
    const source = makeChat({ tasks: [{ id: 'task', title: 'Website', createdAt: 1, updatedAt: 1 }] })
    const target = makeChat({ id: 'group', messages: [], botChat: { kind: 'group', members: ['alice', 'ben'], homeDir: '/tmp/group' } })
    let state = reducer({ ...emptyState(), selectedChatId: source.id }, { type: 'upsert', chat: source })
    state = reducer(state, { type: 'startSend', chatId: source.id,
      userMessage: { id: 'optimistic', role: 'user', content: '@ben Review', timestamp: 2 }, assistantMessageId: 'pending' })
    state = reducer(state, { type: 'chatRedirect', chat: source, target })
    expect(state.selectedChatId).toBe('group')
    expect(state.inFlight[source.id]).toBeUndefined()
    expect(state.chats[source.id]).toEqual(source)
    expect(state.chats.group).toEqual(target)
    expect(state.order.filter(id => id === 'group')).toHaveLength(1)
    state = reducer({ ...state, selectedChatId: 'unrelated' }, { type: 'chatRedirect', chat: source, target })
    expect(state.selectedChatId).toBe('unrelated')
  })

  it('keeps live Bot messages on the dispatched workspace task', () => {
    let state = reducer(emptyState(), { type: 'upsert', chat: makeChat() })
    state = reducer(state, { type: 'teamStart', chatId: 'c1', taskId: 'website', teamTurnId: 'turn', teamName: 'review', mode: 'sequential',
      bots: [{ messageId: 'bot1', step: 1, bot: 'ben' }] })
    state = reducer(state, { type: 'botStart', chatId: 'c1', taskId: 'website', teamTurnId: 'turn', messageId: 'bot2', step: 2, bot: 'ben' })
    expect(state.chats.c1.messages.filter(m => m.teamTurnId === 'turn').map(m => m.taskId)).toEqual(['website', 'website'])
  })
})

it('keeps a pending Bot card while peers stream and does not reset the active turn on reply', () => {
  let state = baseState()
  const request = { id: 'request-a', role: 'assistant' as const, content: 'Choose', timestamp: 1,
    botInteraction: { id: 'request-a', bot: 'a', scope: 'bot' as const, question: 'Choose', status: 'pending' as const } }
  state = reducer(state, { type: 'botInteraction', chatId: 'c1', message: request })
  state = reducer(state, { type: 'botStart', chatId: 'c1', teamTurnId: 't', messageId: 'b', step: 2, bot: 'b' })
  state = reducer(state, { type: 'streamToken', chatId: 'c1', messageId: 'b', token: 'progress' })
  expect(state.chats.c1.messages.find(m => m.id === 'request-a')?.botInteraction?.status).toBe('pending')
  const flight = state.inFlight.c1
  state = reducer(state, { type: 'botInteraction', chatId: 'c1', message: { ...request, botInteraction: { ...request.botInteraction, status: 'resolved' } } })
  expect(state.inFlight.c1).toBe(flight)
  expect(state.chats.c1.messages.find(m => m.id === 'b')?.content).toBe('progress')
});


describe('queued turns keep one transcript row per message across refreshes', () => {
  for (const refresh of ['loaded', 'upsert'] as const) {
    it(`${refresh} preserves the next queued prompt and never repeats the previous turn`, () => {
      let state = reducer(emptyState(), { type: 'upsert', chat: makeChat({ messages: [] }) })
      const first = { id: 'user-first', role: 'user' as const, content: 'Continue', timestamp: 1, isComplete: true }
      state = reducer(state, { type: 'startSend', chatId: 'c1', userMessage: first, assistantMessageId: 'asst-first' })
      state = reducer(state, { type: 'enqueueMessage', chatId: 'c1', message: { id: 'q2', text: 'Continue' } })
      state = reducer(state, { type: 'streamToken', chatId: 'c1', token: 'Working' })
      const update = (chat: Chat) => {
        state = reducer(state, refresh === 'loaded' ? { type: 'loaded', chats: [chat] } : { type: 'upsert', chat })
      }
      update(makeChat({ messages: [first] }))
      expect(state.chats.c1.messages.map(m => m.id)).toEqual(['user-first', 'asst-first'])
      expect(state.chats.c1.messages[1].content).toBe('Working')
      state = reducer(state, { type: 'completeSend', chatId: 'c1', assistantMessageId: 'asst-first', content: 'First summary' })
      const completed = state.chats.c1
      expect(readyDeliveries(state.queuedMessages, state.inFlight, new Set())).toHaveLength(1)
      state = reducer(state, { type: 'dequeueMessage', chatId: 'c1' })
      const second = { ...first, id: 'user-second', timestamp: 2 }
      state = reducer(state, { type: 'startSend', chatId: 'c1', userMessage: second, assistantMessageId: 'asst-second' })
      // A refresh started by the previous turn can arrive before the new user
      // message is persisted. It must neither erase it nor replay the first.
      update(completed)
      expect(state.chats.c1.messages.map(m => m.id)).toEqual(['user-first', 'asst-first', 'user-second', 'asst-second'])
      update({ ...completed, messages: [...completed.messages, second] })
      state = reducer(state, { type: 'completeSend', chatId: 'c1', assistantMessageId: 'asst-second', content: 'Second summary' })
      expect(state.chats.c1.messages.map(m => m.content)).toEqual(['Continue', 'First summary', 'Continue', 'Second summary'])
      update(state.chats.c1)
      expect(state.chats.c1.messages).toHaveLength(4)
    })
  }
})

describe('a thread and the main chat running side by side', () => {
  const user = (id: string, taskId?: string) => ({ id, role: 'user' as const, content: id, timestamp: 1, isComplete: true, ...(taskId ? { taskId } : {}) })
  const threaded = (): State => ({
    ...emptyState(),
    chats: { c1: makeChat({ tasks: [{ id: 't1', title: 'Why?', anchorMessageId: 'u1', createdAt: 1, updatedAt: 1 }], checklist: [{ id: 'k', text: 'main plan', status: 'pending' }] as any }) },
    order: ['c1'], selectedChatId: 'c1',
  })
  const bothRunning = (): State => {
    let s = reducer(threaded(), { type: 'startSend', chatId: 'c1', userMessage: user('m-u'), assistantMessageId: 'm-a' })
    s = reducer(s, { type: 'startSend', chatId: 'c1', threadId: 't1', userMessage: user('t-u', 't1'), assistantMessageId: 't-a' })
    return s
  }

  it('tracks one turn per conversation and routes tokens to the right reply', () => {
    let s = reducer(threaded(), { type: 'startSend', chatId: 'c1', threadId: 't1', userMessage: user('t-u', 't1'), assistantMessageId: 't-a' })
    // A thread's prompt leaves the main chat's task list alone.
    expect(s.chats.c1.checklist).toHaveLength(1)
    s = reducer(s, { type: 'startSend', chatId: 'c1', userMessage: user('m-u'), assistantMessageId: 'm-a' })
    expect(Object.keys(s.inFlight).sort()).toEqual(['c1', 'c1#t1'])
    s = reducer(s, { type: 'streamToken', chatId: 'c1', threadId: 't1', token: 'thread says' })
    s = reducer(s, { type: 'streamToken', chatId: 'c1', token: 'main says' })
    const content = (id: string) => s.chats.c1.messages.find(m => m.id === id)!.content
    expect(content('t-a')).toBe('thread says')
    expect(content('m-a')).toBe('main says')
    expect(s.chats.c1.messages.find(m => m.id === 't-a')!.taskId).toBe('t1')
  })

  it('finishing or stopping one leaves the other running', () => {
    let s = reducer(bothRunning(), { type: 'completeSend', chatId: 'c1', threadId: 't1', assistantMessageId: 't-a', content: 'done' })
    expect(Object.keys(s.inFlight)).toEqual(['c1'])
    s = reducer(bothRunning(), { type: 'stoppedSend', chatId: 'c1', threadId: 't1', text: 'thread prompt' })
    expect(Object.keys(s.inFlight)).toEqual(['c1'])
    // The stopped prompt goes back to the thread's composer, not the main one.
    expect(s.pendingRestores).toEqual({ 'c1#t1': 'thread prompt' })
    expect(s.chats.c1.messages.map(m => m.id)).toEqual(['u1', 'm-u', 'm-a'])
    s = reducer(bothRunning(), { type: 'errorSend', chatId: 'c1', assistantMessageId: 'm-a', error: 'boom' })
    expect(Object.keys(s.inFlight)).toEqual(['c1#t1'])
  })

  it('queues, pauses and drains each conversation on its own', () => {
    let s = bothRunning()
    s = reducer(s, { type: 'enqueueMessage', chatId: 'c1', threadId: 't1', message: { id: 'q-t', text: 'thread next' } })
    s = reducer(s, { type: 'enqueueMessage', chatId: 'c1', message: { id: 'q-m', text: 'main next' } })
    expect(readyDeliveries(s.queuedMessages, s.inFlight, new Set(), s.pausedQueues)).toEqual([])
    // The thread finishes first: only its queue moves.
    s = reducer(s, { type: 'completeSend', chatId: 'c1', threadId: 't1', assistantMessageId: 't-a', content: 'done' })
    expect(readyDeliveries(s.queuedMessages, s.inFlight, new Set(), s.pausedQueues).map(d => d.chatId)).toEqual(['c1#t1'])
    // Stopping the main chat pauses the main queue and nothing else.
    s = reducer(s, { type: 'stoppedSend', chatId: 'c1', text: 'main prompt' })
    expect(s.pausedQueues).toEqual({ c1: true })
    expect(readyDeliveries(s.queuedMessages, s.inFlight, new Set(), s.pausedQueues).map(d => d.chatId)).toEqual(['c1#t1'])
    s = reducer(s, { type: 'dequeueMessage', chatId: 'c1', threadId: 't1' })
    expect(s.queuedMessages).toEqual({ c1: [{ id: 'q-m', text: 'main next' }] })
  })

  it('keeps a permission request with the conversation that raised it', () => {
    let s = reducer(bothRunning(), { type: 'permissionRequest', chatId: 'c1', threadId: 't1', toolNames: ['Bash'] })
    expect(s.pendingPermissions).toEqual({ 'c1#t1': ['Bash'] })
    s = reducer(s, { type: 'dismissPermission', chatId: 'c1' })
    expect(s.pendingPermissions).toEqual({ 'c1#t1': ['Bash'] })
    s = reducer(s, { type: 'dismissPermission', chatId: 'c1', threadId: 't1' })
    expect(s.pendingPermissions).toEqual({})
  })

  it('keeps local replies when the chat is refreshed while only a thread runs', () => {
    let s = reducer(threaded(), { type: 'startSend', chatId: 'c1', threadId: 't1', userMessage: user('t-u', 't1'), assistantMessageId: 't-a' })
    s = reducer(s, { type: 'upsert', chat: makeChat({ tasks: s.chats.c1.tasks }) })
    expect(s.chats.c1.messages.map(m => m.id)).toEqual(['u1', 't-u', 't-a'])
  })

  it('adopts a thread turn it did not start under the thread, with the thread\'s own prompt', () => {
    const chat = makeChat({
      tasks: [{ id: 't1', title: 'Why?', anchorMessageId: 'u1', createdAt: 1, updatedAt: 1 }],
      messages: [user('u1'), user('t-u', 't1'), user('m-u')],
    })
    const s = reducer(emptyState(), { type: 'adoptInFlight', chat, assistantMessageId: 'x', threadId: 't1' })
    expect(s.inFlight).toMatchObject({ 'c1#t1': { userMessageId: 't-u' } })
    expect(s.chats.c1.messages.at(-1)).toMatchObject({ id: 'x', taskId: 't1' })
    // And a main turn picks the main chat's last prompt, not the thread's.
    const main = reducer(emptyState(), { type: 'adoptInFlight', chat: { ...chat, messages: [user('u1'), user('m-u'), user('t-u', 't1')] }, assistantMessageId: 'y' })
    expect(main.inFlight).toMatchObject({ c1: { userMessageId: 'm-u' } })
  })

  it('drops everything waiting for a thread when the thread is deleted, and a whole chat\'s when the chat is', () => {
    let s = reducer(threaded(), { type: 'enqueueMessage', chatId: 'c1', threadId: 't1', message: { id: 'q-t', text: 'thread next' } })
    s = reducer(s, { type: 'enqueueMessage', chatId: 'c1', message: { id: 'q-m', text: 'main next' } })
    const afterThread = reducer(s, { type: 'threadRemoved', chat: makeChat(), threadId: 't1' })
    expect(Object.keys(afterThread.queuedMessages)).toEqual(['c1'])
    expect(afterThread.chats.c1.tasks).toBeUndefined()
    const afterChat = reducer(s, { type: 'remove', chatId: 'c1' })
    expect(afterChat.queuedMessages).toEqual({})
  })
})

describe('a server copy arriving while one conversation runs', () => {
  const row = (id: string, role: 'user' | 'assistant', taskId?: string) => ({ id, role, content: id, timestamp: 1, isComplete: true, ...(taskId ? { taskId } : {}) })
  const tasks = [{ id: 't1', title: 'Why?', anchorMessageId: 'u1', createdAt: 1, updatedAt: 1 }]
  const server = (...rows: ReturnType<typeof row>[]) => makeChat({ tasks, messages: [row('u1', 'user'), ...rows] })
  const sideRunning = (): State => reducer(reducer({ ...emptyState(), chats: { c1: server() }, order: ['c1'], selectedChatId: 'c1' },
    { type: 'startSend', chatId: 'c1', threadId: 't1', userMessage: row('t-u', 'user', 't1'), assistantMessageId: 't-a' }),
  { type: 'streamToken', chatId: 'c1', threadId: 't1', token: 'half' })
  const ids = (s: State) => s.chats.c1.messages.map(m => m.id)

  it('keeps the thread\'s live reply when a channel starts a main turn, and shows each reply once', () => {
    let s = reducer(sideRunning(), { type: 'adoptInFlight', chat: server(row('t-u', 'user', 't1'), row('tg', 'user')), assistantMessageId: 'local' })
    expect(ids(s)).toEqual(['u1', 't-u', 'tg', 't-a', 'local'])
    expect(s.chats.c1.messages.find(m => m.id === 't-a')!.content).toBe('half')
    s = reducer(s, { type: 'completeSend', chatId: 'c1', assistantMessageId: 'local', content: 'reply' })
    // The server knows that reply under its own id.
    s = reducer(s, { type: 'upsert', chat: server(row('t-u', 'user', 't1'), row('tg', 'user'), row('srv', 'assistant')) })
    expect(ids(s)).toEqual(['u1', 't-u', 'tg', 'srv', 't-a'])
  })
  it('puts an error whose row is gone in its own conversation', () => {
    const s = reducer({ ...sideRunning(), chats: { c1: server() } }, { type: 'errorSend', chatId: 'c1', threadId: 't1', assistantMessageId: 't-a', error: 'boom' })
    expect(s.chats.c1.messages.at(-1)).toMatchObject({ content: 'boom', taskId: 't1' })
  })
  it('ends only the conversation whose work moved to a group', () => {
    let s = reducer(sideRunning(), { type: 'startSend', chatId: 'c1', userMessage: row('m-u', 'user'), assistantMessageId: 'm-a' })
    s = reducer(s, { type: 'chatRedirect', threadId: 't1', chat: server(), target: makeChat({ id: 'group' }) })
    expect(Object.keys(s.inFlight)).toEqual(['c1'])
    expect(ids(s)).toEqual(['u1', 'm-u', 'm-a'])
  })
  it('finds a permission request of any conversation', () => {
    expect(chatPermissions({ 'c1#t1': ['Bash'], c1: ['Write'], c10: ['Read'] }, 'c1')).toEqual(['Bash', 'Write'])
    expect(chatPermissions({ c10: ['Read'] }, 'c1')).toBeUndefined()
  })
})

it('does not adopt a turn from a question that was only closed', () => {
  const event = (status: string) => ({ type: 'bot_interaction', chatId: 'c1', message: { botInteraction: { status } } }) as any
  expect(shouldAdoptExternalTurn(event('cancelled'), false, false)).toBe(false)
  expect(shouldAdoptExternalTurn(event('pending'), false, false)).toBe(true)
})

describe('the team waiting for an answer', () => {
  const pending = { askingBot: 'ben', question: 'Color?' } as any
  const running = (threadId?: string): State => reducer({
    ...emptyState(), order: ['c1'],
    chats: { c1: makeChat({ tasks: [{ id: 't1', title: 'Why?', anchorMessageId: 'u1', createdAt: 1, updatedAt: 1 }] }) },
  }, { type: 'startSend', chatId: 'c1', threadId, userMessage: { id: 'u', role: 'user', content: 'x', timestamp: 1, isComplete: true, taskId: threadId }, assistantMessageId: 'a' })
  const done = (s: State, threadId: string | undefined, pendingTeam?: any) =>
    reducer(s, { type: 'completeSend', chatId: 'c1', threadId, assistantMessageId: 'a', content: '', pendingTeam })

  it('shows up when its turn ends and goes when the answered turn ends', () => {
    let s = done(running(), undefined, pending)
    expect(s.chats.c1.pendingTeam).toEqual(pending)
    // An event that does not say leaves it alone.
    expect(done(s, undefined).chats.c1.pendingTeam).toEqual(pending)
    s = done(s, undefined, null)
    expect(s.chats.c1.pendingTeam).toBeUndefined()
  })
  it('belongs to the thread when a thread asked, and a stop or an error clears it', () => {
    const asked = done(running('t1'), 't1', pending)
    expect(asked.chats.c1.pendingTeam).toBeUndefined()
    expect(asked.chats.c1.tasks![0].pendingTeam).toEqual(pending)
    const again = reducer(asked, { type: 'startSend', chatId: 'c1', threadId: 't1', userMessage: { id: 'u9', role: 'user', content: 'x', timestamp: 1, isComplete: true, taskId: 't1' }, assistantMessageId: 'a9' })
    expect(reducer(again, { type: 'stoppedSend', chatId: 'c1', threadId: 't1', text: 'x', pendingTeam: null }).chats.c1.tasks![0].pendingTeam).toBeUndefined()
    expect(reducer(again, { type: 'errorSend', chatId: 'c1', threadId: 't1', assistantMessageId: 'a9', error: 'x', pendingTeam: null }).chats.c1.tasks![0].pendingTeam).toBeUndefined()
  })
})

describe('a team in a thread beside a running main turn', () => {
  it('replaces the thread\'s placeholder and leaves the main reply streaming', () => {
    const running = (): State => ({
      ...emptyState(), order: ['c1'],
      chats: { c1: makeChat({ messages: [
        { id: 'main-reply', role: 'assistant', content: 'half', timestamp: 1, isComplete: false },
        { id: 'thread-reply', role: 'assistant', content: '', timestamp: 2, isComplete: false, taskId: 't1' },
      ] }) },
      inFlight: {
        c1: { assistantMessageId: 'main-reply', userMessageId: 'u1', agentStatus: 'writing' },
        'c1#t1': { assistantMessageId: 'thread-reply', userMessageId: 'u2', agentStatus: 'thinking' },
      },
    })
    const ids = (s: State) => s.chats.c1.messages.map(m => m.id)
    expect(ids(reducer(running(), { type: 'teamStart', threadId: 't1', taskId: 't1', chatId: 'c1', teamTurnId: 'tt', teamName: 'r', mode: 'auto', bots: [{ messageId: 'b1', step: 1, bot: 'r' }] }))).toEqual(['main-reply', 'b1'])
    expect(ids(reducer(running(), { type: 'botStart', threadId: 't1', taskId: 't1', chatId: 'c1', teamTurnId: 'tt', messageId: 'b1', step: 1, bot: 'r' }))).toEqual(['main-reply', 'b1'])
    expect(ids(reducer(running(), { type: 'teamFinal', threadId: 't1', chatId: 'c1', message: { id: 'f', role: 'assistant', content: 'done', timestamp: 3, teamFinal: true, teamTurnId: 'tt', taskId: 't1' } as any }))).toEqual(['main-reply', 'f'])
  })
})
