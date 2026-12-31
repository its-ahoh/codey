import { afterEach, describe, expect, it } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { ChatManager } from './chats';
import { chatTaskContext, chatSessionScope } from '@codey/core';
import { buildChatBootstrapPrompt, buildChatCatchupPrompt } from './chat-runner';

const roots: string[] = [];
afterEach(() => { roots.splice(0).forEach(root => fs.rmSync(root, { recursive: true, force: true })); });
function setup() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'codey-task-'));
  roots.push(root);
  const manager = new ChatManager(root);
  const chat = manager.create({ workspaceName: 'main' });
  manager.createTask(chat.id, 'Website');
  manager.createTask(chat.id, 'Icon');
  return { root, manager, chat, a: chat.tasks![0].id, b: chat.tasks![1].id };
}

describe('persistent chat tasks', () => {
  it('survives reload with task messages and independent sessions', () => {
    const { root, manager, chat, a, b } = setup();
    manager.appendMessage(chat.id, { id: 'a1', role: 'user', content: 'Website', timestamp: 1, taskId: a });
    manager.setSessionAnchor(chat.id, { agent: 'codex', sessionId: 'session-a', scopeKey: a });
    manager.setSessionAnchor(chat.id, { agent: 'codex', sessionId: 'session-b', scopeKey: b });
    manager.setSessionAnchor(chat.id, { agent: 'pi', sessionId: 'session-pi', scopeKey: a });
    const reloaded = new ChatManager(root);
    expect(reloaded.get(chat.id)?.messages[0].taskId).toBe(a);
    expect(reloaded.getSessionAnchor(chat.id, 'codex', a)?.sessionId).toBe('session-a');
    expect(reloaded.getSessionAnchor(chat.id, 'codex', b)?.sessionId).toBe('session-b');
    expect(reloaded.getSessionAnchor(chat.id, 'codex')).toBeUndefined();
    reloaded.clearSessionAnchor(chat.id, 'codex', a);
    expect(reloaded.getSessionAnchor(chat.id, 'codex', a)).toBeUndefined();
    expect(reloaded.getSessionAnchor(chat.id, 'codex', b)?.sessionId).toBe('session-b');
    expect(reloaded.getSessionAnchor(chat.id, 'pi', a)?.sessionId).toBe('session-pi');
  });
  it('rejects invalid titles and foreign task messages without mutating history', () => {
    const { manager, chat } = setup();
    expect(() => manager.createTask(chat.id, ' website ')).toThrow('already exists');
    expect(() => manager.createTask(chat.id, ' ')).toThrow();
    expect(() => manager.appendMessage(chat.id, { id: 'x', role: 'user', content: 'x', timestamp: 1, taskId: 'foreign' })).toThrow();
    expect(chat.messages).toHaveLength(0);
  });
  it('bootstraps and catches up using only the selected task', () => {
    const { manager, chat, a, b } = setup();
    for (const [id, taskId, content] of [['a1', a, 'Website first'], ['b1', b, 'ICON SECRET'], ['a2', a, 'Website followup']]) {
      manager.appendMessage(chat.id, { id, taskId, role: 'user', content, timestamp: 1 });
    }
    const scoped = chatTaskContext(chat, a);
    const bootstrap = buildChatBootstrapPrompt(scoped, 'Continue');
    expect(bootstrap).toContain('Website first');
    expect(bootstrap).not.toContain('ICON SECRET');
    const catchup = buildChatCatchupPrompt(scoped, 'a1', 'Continue');
    expect(catchup).toContain('Website followup');
    expect(catchup).not.toContain('ICON SECRET');
  });
  it('compacts each task without including other conversations', async () => {
    const { manager, chat, a, b } = setup();
    manager.setCompactionRunner(async view => {
      expect(view.messages.every(m => m.taskId === a)).toBe(true);
      return { summary: 'Website summary', summarizedUpTo: 40, model: 'test', updatedAt: 1 };
    });
    manager.appendMessage(chat.id, { id: 'b', role: 'user', content: 'Other secret', taskId: b, timestamp: 1 });
    for (let i = 0; i < 80; i++) manager.appendMessage(chat.id, { id: `a${i}`, role: 'user', content: 'Website', taskId: a, timestamp: i });
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(chat.tasks![0].compaction?.summary).toBe('Website summary');
    expect(chat.tasks![1].compaction).toBeUndefined();
    expect(chat.compaction).toBeUndefined();
  });
  it('creates task-local transcript files and removes them with the chat', () => {
    const { manager, chat, a, b } = setup();
    manager.appendMessage(chat.id, { id: 'a', role: 'user', content: 'Website only', taskId: a, timestamp: 1 });
    manager.appendMessage(chat.id, { id: 'b', role: 'user', content: 'ICON SECRET', taskId: b, timestamp: 2 });
    const file = manager.taskTranscriptPath(chat.id, a)!;
    const content = fs.readFileSync(file, 'utf8');
    expect(content).toContain('Website only');
    expect(content).not.toContain('ICON SECRET');
    expect(() => manager.taskTranscriptPath(chat.id, '../foreign')).toThrow();
    manager.delete(chat.id);
    expect(fs.existsSync(file)).toBe(false);
  });
});

describe('threads', () => {
  function threaded() {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'codey-thread-'));
    roots.push(root);
    const manager = new ChatManager(root);
    const chat = manager.create({ workspaceName: 'main' });
    manager.appendMessage(chat.id, { id: 'u1', role: 'user', content: 'Plan it', timestamp: 1 });
    manager.appendMessage(chat.id, { id: 'a1', role: 'assistant', content: 'Use a queue', timestamp: 2 });
    return { root, manager, chat };
  }
  it('branches from a message and survives a reload', () => {
    const { root, manager, chat } = threaded();
    const { threadId } = manager.createThread(chat.id, 'a1', '  Why a queue?  ');
    manager.appendMessage(chat.id, { id: 'u2', role: 'user', content: 'MAIN ONLY', timestamp: 3 });
    manager.appendMessage(chat.id, { id: 't1', role: 'user', content: 'Why a queue?', timestamp: 4, taskId: threadId });
    const reloaded = new ChatManager(root).get(chat.id)!;
    expect(reloaded.tasks).toMatchObject([{ id: threadId, title: 'Why a queue?', anchorMessageId: 'a1' }]);
    expect(chatTaskContext(reloaded, threadId).messages.map(m => m.id)).toEqual(['u1', 'a1', 't1']);
    // The agent's transcript file for the thread holds the same view.
    const transcript = fs.readFileSync(manager.taskTranscriptPath(chat.id, threadId)!, 'utf8');
    expect(transcript).toContain('Use a queue');
    expect(transcript).not.toContain('MAIN ONLY');
  });
  it('inherits a summary that ends at or before the branch point, and no other', () => {
    const { manager, chat } = threaded();
    chat.compaction = { summary: 'Planned a queue', summarizedUpTo: 2, model: 'test', updatedAt: 1 };
    const covered = manager.createThread(chat.id, 'a1', 'Covered');
    expect(chat.tasks!.find(t => t.id === covered.threadId)?.compaction?.summary).toBe('Planned a queue');
    manager.appendMessage(chat.id, { id: 'u2', role: 'user', content: 'Build it', timestamp: 3 });
    chat.compaction = { summary: 'Planned and built', summarizedUpTo: 3, model: 'test', updatedAt: 2 };
    // This summary already tells of a message the thread never saw.
    const early = manager.createThread(chat.id, 'a1', 'Early');
    expect(chat.tasks!.find(t => t.id === early.threadId)?.compaction).toBeUndefined();
  });
  it('rejects a missing branch point and a thread inside a thread', () => {
    const { manager, chat } = threaded();
    expect(() => manager.createThread(chat.id, 'gone', 'x')).toThrow('no longer exists');
    const { threadId } = manager.createThread(chat.id, 'a1', 'First');
    manager.appendMessage(chat.id, { id: 't1', role: 'assistant', content: 'Reply', timestamp: 3, taskId: threadId });
    expect(() => manager.createThread(chat.id, 't1', 'Nested')).toThrow('inside another thread');
    expect(chat.tasks).toHaveLength(1);
  });
  it('renames a thread and rejects an empty name', () => {
    const { root, manager, chat } = threaded();
    const { threadId } = manager.createThread(chat.id, 'a1', 'First');
    manager.renameThread(chat.id, threadId, '  Queue questions  ');
    expect(new ChatManager(root).get(chat.id)!.tasks![0].title).toBe('Queue questions');
    expect(() => manager.renameThread(chat.id, threadId, '   ')).toThrow('1 to 120');
    expect(() => manager.renameThread(chat.id, 'nope', 'x')).toThrow('Thread not found');
  });
  it('deletes a thread with its messages and sessions, and leaves the rest alone', () => {
    const { root, manager, chat } = threaded();
    const gone = manager.createThread(chat.id, 'a1', 'Gone').threadId;
    const kept = manager.createThread(chat.id, 'a1', 'Kept').threadId;
    manager.appendMessage(chat.id, { id: 'g1', role: 'user', content: 'GONE QUESTION', timestamp: 3, taskId: gone });
    manager.appendMessage(chat.id, { id: 'k1', role: 'user', content: 'KEPT QUESTION', timestamp: 4, taskId: kept });
    const scope = (taskId: string | undefined) => chatSessionScope(chat, taskId, '/repo');
    manager.setSessionAnchor(chat.id, { agent: 'codex', sessionId: 'main', scopeKey: undefined, createdAt: 1 } as any);
    manager.setSessionAnchor(chat.id, { agent: 'codex', sessionId: 'gone', scopeKey: scope(gone), createdAt: 1 } as any);
    manager.setSessionAnchor(chat.id, { agent: 'codex', sessionId: 'kept', scopeKey: scope(kept), createdAt: 1 } as any);
    manager.taskTranscriptPath(chat.id, gone);

    manager.deleteThread(chat.id, gone);

    const reloaded = new ChatManager(root).get(chat.id)!;
    expect(reloaded.tasks!.map(t => t.title)).toEqual(['Kept']);
    expect(reloaded.messages.map(m => m.id)).toEqual(['u1', 'a1', 'k1']);
    expect((reloaded.sessionAnchors ?? []).map(a => a.sessionId).sort()).toEqual(['kept', 'main']);
    // The kept thread's transcript is rebuilt under its new position.
    expect(fs.readFileSync(manager.taskTranscriptPath(chat.id, kept)!, 'utf8')).toContain('KEPT QUESTION');
    expect(fs.readFileSync(manager.transcriptPath(chat.id)!, 'utf8')).not.toContain('GONE QUESTION');
    expect(() => manager.deleteThread(chat.id, gone)).toThrow('Thread not found');

    manager.deleteThread(chat.id, kept);
    expect(manager.get(chat.id)!.tasks).toBeUndefined();
  });
});
