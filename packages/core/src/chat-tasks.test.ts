import { describe, expect, it } from 'vitest';
import type { Chat } from './types/chat';
import { chatSessionScope, chatTaskContext, chatThreadIds, chatUsesSessionScope, mainConversation, resolveChatTask, threadExecution, threadOfRoute, chatTurnKey, turnKeyChatId, isTurnOfChat } from './chat-tasks';

const chat: Chat = {
  id: 'chat', title: 'Alice', workspaceName: 'main', selection: { type: 'bot', name: 'alice' },
  createdAt: 1, updatedAt: 1,
  tasks: [
    { id: 'website', title: 'Website', createdAt: 1, updatedAt: 1 },
    { id: 'icon', title: 'App icon', createdAt: 1, updatedAt: 1 },
  ],
  messages: [
    { id: 'general', role: 'user', content: 'General secret', timestamp: 1 },
    { id: 'w1', role: 'user', content: 'Website secret', timestamp: 2, taskId: 'website' },
    { id: 'i1', role: 'assistant', content: 'Icon secret', timestamp: 3, taskId: 'icon' },
  ],
  compaction: { summary: 'General summary', summarizedUpTo: 1, model: 'test', updatedAt: 1 },
};

describe('task routing', () => {
  it('prioritizes a replied-to message over a selected task', () => {
    expect(resolveChatTask(chat, 'Change it', { replyToMessageId: 'w1', taskId: 'icon' }))
      .toEqual({ kind: 'resolved', taskId: 'website' });
  });
  it('honors general conversation and explicit destinations', () => {
    expect(resolveChatTask(chat, 'Website', { taskId: null })).toEqual({ kind: 'resolved' });
    expect(resolveChatTask(chat, 'Website', { taskId: 'icon' })).toEqual({ kind: 'resolved', taskId: 'icon' });
  });
  it('matches a task name but does not guess vague requests', () => {
    expect(resolveChatTask(chat, 'Update the website')).toEqual({ kind: 'resolved', taskId: 'website' });
    expect(resolveChatTask(chat, 'Make it blue').kind).toBe('ambiguous');
    expect(resolveChatTask(chat, 'Website and App icon').kind).toBe('ambiguous');
  });
  it('rejects foreign tasks and missing replies', () => {
    expect(resolveChatTask(chat, 'Go', { taskId: 'foreign' }).kind).toBe('invalid');
    expect(resolveChatTask(chat, 'Go', { replyToMessageId: 'missing' }).kind).toBe('invalid');
  });
  it('keeps legacy chats in general conversation', () => {
    expect(resolveChatTask({ ...chat, tasks: undefined }, 'Hello')).toEqual({ kind: 'resolved' });
  });
  it('does not match task names inside unrelated words', () => {
    const short = { ...chat, tasks: [{ id: 'art', title: 'Art', createdAt: 1, updatedAt: 1 }] };
    expect(resolveChatTask(short, 'Start over').kind).toBe('ambiguous');
    expect(resolveChatTask(short, 'Review Art.')).toEqual({ kind: 'resolved', taskId: 'art' });
  });
});

describe('context boundaries', () => {
  it('keeps task history separate from other tasks and general summaries', () => {
    const view = chatTaskContext(chat, 'website');
    expect(view.messages.map(m => m.id)).toEqual(['w1']);
    expect(view.compaction).toBeUndefined();
    expect(chatTaskContext(chat).messages.map(m => m.id)).toEqual(['general']);
    expect(chat.messages).toHaveLength(3);
  });
  it('separates task, Bot, profile and directory session identities', () => {
    const original = chatSessionScope(chat, 'website', '/a', { role: 'designer' });
    expect(chatSessionScope(chat, 'website', '/a', { role: 'designer' })).toBe(original);
    for (const scope of [
      chatSessionScope(chat, 'icon', '/a', { role: 'designer' }),
      chatSessionScope(chat, 'website', '/b', { role: 'designer' }),
      chatSessionScope(chat, 'website', '/a', { role: 'engineer' }),
      chatSessionScope({ ...chat, selection: { type: 'bot', name: 'ben' } }, 'website', '/a', { role: 'designer' }),
    ]) expect(scope).not.toBe(original);
  });
});

describe('threads', () => {
  const threaded: Chat = {
    id: 'chat', title: 'Chat', workspaceName: 'main', selection: { type: 'none' }, createdAt: 1, updatedAt: 1,
    tasks: [{ id: 't1', title: 'Why a queue?', anchorMessageId: 'a1', createdAt: 1, updatedAt: 1 }],
    messages: [
      { id: 'u1', role: 'user', content: 'Plan it', timestamp: 1 },
      { id: 'a1', role: 'assistant', content: 'Use a queue', timestamp: 2 },
      { id: 'u2', role: 'user', content: 'Build it', timestamp: 3 },
      { id: 't-u1', role: 'user', content: 'Why a queue?', timestamp: 4, taskId: 't1' },
      { id: 'a2', role: 'assistant', content: 'Built', timestamp: 5 },
      { id: 't-a1', role: 'assistant', content: 'Because order matters', timestamp: 6, taskId: 't1' },
    ],
  };
  it('reads the chat up to the branch point, then only its own messages', () => {
    expect(chatTaskContext(threaded, 't1').messages.map(m => m.id)).toEqual(['u1', 'a1', 't-u1', 't-a1']);
  });
  it('stays out of the main conversation', () => {
    expect(chatTaskContext(threaded).messages.map(m => m.id)).toEqual(['u1', 'a1', 'u2', 'a2']);
    expect(mainConversation(threaded).messages.map(m => m.id)).toEqual(['u1', 'a1', 'u2', 'a2']);
    expect(mainConversation({ ...threaded, tasks: undefined })).toEqual({ ...threaded, tasks: undefined });
  });
  it('falls back to its own messages when the branch point is gone', () => {
    const orphan = { ...threaded, messages: threaded.messages.filter(m => m.id !== 'a1') };
    expect(chatTaskContext(orphan, 't1').messages.map(m => m.id)).toEqual(['t-u1', 't-a1']);
  });
  it('runs on the Threads setting, and on the main chat for what it leaves out', () => {
    const main = { agent: 'claude-code', model: 'big' };
    expect(threadExecution(main, undefined)).toEqual(main);
    expect(threadExecution(main, {})).toEqual(main);
    expect(threadExecution(main, { agent: 'claude-code', model: 'small' })).toEqual({ agent: 'claude-code', model: 'small' });
    expect(threadExecution(main, { model: 'small' })).toEqual({ agent: 'claude-code', model: 'small' });
    // Another agent cannot run the main chat's model: it uses its own default.
    expect(threadExecution(main, { agent: 'codex' })).toEqual({ agent: 'codex', model: undefined });
  });
  it('leaves the main conversation on its unscoped session', () => {
    expect([...chatThreadIds(threaded)]).toEqual(['t1']);
    expect(chatUsesSessionScope(threaded, undefined)).toBe(false);
    expect(chatUsesSessionScope(threaded, 't1')).toBe(true);
    // A chat with a plain task keeps scoping every conversation, as before.
    expect(chatUsesSessionScope(chat, undefined)).toBe(true);
  });
  it('keys a thread\'s turn apart from the main conversation\'s', () => {
    expect(chatTurnKey('c1')).toBe('c1');
    expect(chatTurnKey('c1', null)).toBe('c1');
    expect(chatTurnKey('c1', 't1')).toBe('c1#t1');
    expect(turnKeyChatId('c1#t1')).toBe('c1');
    expect(turnKeyChatId('c1')).toBe('c1');
    expect(isTurnOfChat('c1', 'c1')).toBe(true);
    expect(isTurnOfChat('c1#t1', 'c1')).toBe(true);
    // Another chat whose id merely starts the same way is not this chat.
    expect(isTurnOfChat('c10', 'c1')).toBe(false);
    expect(isTurnOfChat('c10#t1', 'c1')).toBe(false);
  });
});

describe('thread routing and models', () => {
  const chat: Chat = {
    id: 'c', title: 'C', workspaceName: 'main', selection: { type: 'none' }, createdAt: 1, updatedAt: 1,
    tasks: [{ id: 't1', title: 'T', anchorMessageId: 'a1', createdAt: 1, updatedAt: 1 }, { id: 'plain', title: 'P', createdAt: 1, updatedAt: 1 }],
    messages: [{ id: 'a1', role: 'assistant', content: 'x', timestamp: 1 }, { id: 't-u1', role: 'user', content: 'y', timestamp: 2, taskId: 't1' }],
  };
  it('finds the thread a route points into, and only a thread', () => {
    expect(threadOfRoute(chat, { taskId: 't1' })).toBe('t1');
    expect(threadOfRoute(chat, { replyToMessageId: 't-u1' })).toBe('t1');
    expect(threadOfRoute(chat, { replyToMessageId: 'a1' })).toBeUndefined();
    expect(threadOfRoute(chat, { taskId: 'plain' })).toBeUndefined();
    expect(threadOfRoute(chat, { taskId: null })).toBeUndefined();
    expect(threadOfRoute(chat, undefined)).toBeUndefined();
  });
  it('drops a thread model the agent cannot run', () => {
    const fits = (agent: string, model: string) => !(agent === 'codex' && model === 'haiku');
    expect(threadExecution({ agent: 'codex', model: 'gpt' }, { model: 'haiku' }, fits)).toEqual({ agent: 'codex', model: 'gpt' });
    expect(threadExecution({ agent: 'claude-code', model: 'opus' }, { agent: 'codex', model: 'haiku' }, fits)).toEqual({ agent: 'codex', model: undefined });
    expect(threadExecution({ agent: 'claude-code', model: 'opus' }, { model: 'haiku' }, fits)).toEqual({ agent: 'claude-code', model: 'haiku' });
  });
});
