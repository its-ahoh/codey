import { afterEach, describe, expect, it, vi } from 'vitest';
import { execFileSync } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { BotManager, type AgentRequest, type Chat } from '@codey/core';
import { ChatManager } from './chats';
import { RunSemaphore } from './chat-runner';
import { Codey } from './gateway';

// What two conversations of one chat share while both run: the folder and its
// undo records, the chat's slot, and the events that say which one ended.

const roots: string[] = [];
afterEach(() => { roots.splice(0).forEach(root => fs.rmSync(root, { recursive: true, force: true })); });
const git = (cwd: string, ...args: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd, encoding: 'utf8' });

async function setup(chatInput: object = {}) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'codey-overlap-')));
  roots.push(root);
  const repo = path.join(root, 'repo');
  fs.mkdirSync(repo);
  fs.mkdirSync(path.join(root, 'main'));
  git(repo, 'init', '-q');
  for (const file of ['main.txt', 'side.txt']) fs.writeFileSync(path.join(repo, file), 'old\n');
  git(repo, 'add', '-A');
  git(repo, 'commit', '-qm', 'init');
  fs.writeFileSync(path.join(root, 'main', 'workspace.json'), JSON.stringify({ workingDir: repo }));
  const manager = new ChatManager(root);
  const bots = new BotManager(path.join(root, 'bots'));
  for (const name of ['alice', 'ben']) await bots.saveBot(name, { role: name, soul: 's', instructions: 'i' }, { tools: [] });
  const chat = manager.create({ workspaceName: 'main', ...chatInput } as any);
  const events: any[] = [];
  const run = vi.fn(async (_agent: string, request: AgentRequest): Promise<any> => ({ success: true, output: 'ok', sessionId: request.resumeSessionId ?? `s${run.mock.calls.length}` }));
  const gateway = Object.assign(Object.create(Codey.prototype), {
    coMemo: { context: async () => ({ context: '', settings: { paused: false, saveMode: 'auto' } }), instructions: () => '' },
    chatManager: manager,
    workspaceManager: { getWorkspacesRoot: () => root, getBotManager: () => bots, getTeam: () => undefined },
    parallelResumes: new Map(), activeParallelRuns: new Map(), pendingChatTurns: new Map(), chatRestores: new Map(),
    chatAborts: new Map(), chatSemaphore: new RunSemaphore(),
    workingDir: repo, config: {},
    adoptAgentCreatedWorktree: async () => undefined, resolveChatWorkingDir: () => repo, resolveWorkspaceWorkingDir: () => repo,
    getDefaultAgent: () => 'codex', hasDefaultAgent: () => true, getDefaultModelConfig: () => undefined, getModelConfig: (_: string, model: string) => ({ model }),
    getSkipPermissions: () => false, isAideConfigured: () => false, formatAgentResponse: (r: any) => r.output, fanOutToOtherRoutes: async () => {},
    logger: { info: () => {}, warn: () => {}, error: () => {} }, runWithFallback: run, historyDelivery: () => ({}),
    chatEventListener: (event: any) => events.push(event),
  }) as Codey;
  const send = (text: string, taskId?: string) => gateway.sendToChat(chat.id, text, () => {}, undefined, undefined, taskId ? { taskId } : undefined);
  await send('hello');
  const { threadId } = manager.createThread(chat.id, chat.messages.at(-1)!.id, 'Side');
  const file = (name: string) => path.join(repo, name);
  const read = (name: string) => fs.readFileSync(file(name), 'utf8').trim();
  /** An agent edit, reported the way Claude reports one. */
  const edit = (name: string, request: AgentRequest) => {
    const status = request.onStatus as unknown as (update: object) => void;
    const originalContent = fs.readFileSync(file(name), 'utf8');
    status({ type: 'tool_start', tool: 'Edit', message: '', input: { file_path: file(name) } });
    fs.writeFileSync(file(name), 'new\n');
    status({ type: 'tool_end', tool: 'Edit', message: '', output: '', editedFile: { path: file(name), originalContent } });
  };
  /** The next agent run edits `name`, then waits to be finished or stopped. */
  const hold = (name?: string) => {
    let finish!: () => void;
    const started = new Promise<void>(begin => run.mockImplementationOnce((_agent, request) => new Promise(resolve => {
      if (name) edit(name, request);
      finish = () => resolve({ success: true, output: 'answer', sessionId: 'held' });
      request.signal?.addEventListener('abort', () => resolve({ success: false, output: '' }));
      begin();
    })));
    return { started, finish: () => finish() };
  };
  const prompt = (text: string) => (chat as Chat).messages.find(m => m.content === text)!;
  return { gateway, manager, chat: chat as Chat, run, send, threadId, read, hold, prompt, events, bots };
}

describe('undo with a thread running beside the main chat', () => {
  it('takes back the main turn only, and leaves a thread turn that began before it whole', async () => {
    const { gateway, chat, send, threadId, read, hold, prompt } = await setup();
    const side = hold('side.txt');
    const sideTurn = send('SIDE', threadId);
    await side.started;
    const main = hold('main.txt');
    const mainTurn = send('MAIN');
    await main.started;
    main.finish(); await mainTurn;
    side.finish(); await sideTurn;
    const id = prompt('MAIN').id;
    expect(await gateway.previewUndoTurn(chat.id, id)).toEqual({ ok: true, turns: 1, files: 1 });
    await gateway.undoTurn(chat.id, id);
    expect([read('main.txt'), read('side.txt')]).toEqual(['old', 'new']);
    expect(chat.messages.filter(m => m.undone).map(m => m.taskId)).toEqual([undefined, undefined]);
    expect(chat.messages.filter(m => m.taskId === threadId).some(m => m.undone)).toBe(false);
    await gateway.redoTurn(chat.id, id);
    expect(read('main.txt')).toBe('new');
    expect(chat.messages.some(m => m.undone)).toBe(false);
  });

  it('refuses in a worktree, where the undo point holds half of the other turn', async () => {
    const { gateway, chat, send, threadId, hold, prompt } = await setup();
    // Not `ensureChatWorkspace`: the folder is already the chat's own here.
    chat.executionMode = 'isolated-worktree';
    chat.chatWorkspace = {} as any;
    (gateway as any).ensureChatWorkspace = async () => chat;
    await send('BEFORE');
    const side = hold('side.txt');
    const sideTurn = send('SIDE', threadId);
    await side.started;
    await send('MAIN');
    side.finish(); await sideTurn;
    expect((await gateway.previewUndoTurn(chat.id, prompt('MAIN').id)).reason).toContain('still working');
    await expect(gateway.undoTurn(chat.id, prompt('MAIN').id)).rejects.toThrow('still working');
    // From before both turns it is clear again.
    expect(await gateway.previewUndoTurn(chat.id, prompt('BEFORE').id)).toMatchObject({ ok: true, turns: 3, threads: ['Side'] });
  });

  it('still undoes a turn after a team in the other conversation was stopped', async () => {
    const { gateway, manager, chat, send, threadId, prompt, hold } = await setup();
    chat.executionMode = 'isolated-worktree';
    chat.chatWorkspace = {} as any;
    (gateway as any).ensureChatWorkspace = async () => chat;
    await send('SIDE', threadId);
    await send('MAIN');
    const team = hold();
    const teamTurn = send('TEAM', threadId);
    await team.started;
    // What a team member already said outlives the stopped prompt.
    manager.appendMessage(chat.id, { id: 'said', role: 'assistant', content: 'half', timestamp: 1, taskId: threadId, bot: 'ben', teamTurnId: 'tt' });
    gateway.stopChat(chat.id, threadId); await teamTurn;
    expect(await gateway.previewUndoTurn(chat.id, prompt('MAIN').id)).toMatchObject({ ok: true, turns: 1 });
    // A turn that began while a since stopped one was writing is another matter.
    const side = hold('side.txt');
    const sideTurn = send('SIDE 2', threadId);
    await side.started;
    await send('MAIN 2');
    gateway.stopChat(chat.id, threadId); await sideTurn;
    expect((await gateway.previewUndoTurn(chat.id, prompt('MAIN 2').id)).reason).toContain('still working');
  });

  it('keeps what both sides changed when both are stopped', async () => {
    const { gateway, chat, send, threadId, read, hold } = await setup();
    const main = hold('main.txt');
    const mainTurn = send('MAIN');
    await main.started;
    const side = hold('side.txt');
    const sideTurn = send('SIDE', threadId);
    await side.started;
    gateway.stopChat(chat.id, threadId); await sideTurn;
    gateway.stopChat(chat.id); await mainTurn;
    expect(chat.strayTurnFiles).toHaveLength(2);
    // A stopped turn that changed nothing does not wipe them.
    const idle = hold();
    const idleTurn = send('IDLE', threadId);
    await idle.started;
    gateway.stopChat(chat.id, threadId); await idleTurn;
    expect(chat.strayTurnFiles).toHaveLength(2);
    await gateway.undoTurn(chat.id, chat.messages[0].id);
    expect([read('main.txt'), read('side.txt')]).toEqual(['old', 'old']);
  });

  it('gives a stopped turn\'s files to one next turn, not to both sides', async () => {
    const { gateway, chat, send, threadId, hold, prompt } = await setup();
    const stopped = hold('main.txt');
    const stoppedTurn = send('STOPPED');
    await stopped.started;
    gateway.stopChat(chat.id); await stoppedTurn;
    const main = hold();
    const mainTurn = send('MAIN');
    await main.started;
    await send('SIDE', threadId);
    main.finish(); await mainTurn;
    expect(prompt('MAIN').turnFiles).toHaveLength(1);
    expect(prompt('SIDE').turnFiles).toEqual([]);
    expect(chat.strayTurnFiles).toBeUndefined();
  });
});

describe('a turn that never got going', () => {
  it('leaves nothing behind that makes the chat look busy', async () => {
    const { gateway, chat, send, threadId } = await setup();
    Object.assign(gateway, { config: { threads: { agent: 'codex', model: 'bad' } }, getModelConfig: (_: string, model: string) => {
      if (model === 'bad') throw new Error('key missing');
      return { model };
    } });
    await expect(send('SIDE', threadId)).rejects.toThrow('key missing');
    expect((gateway as any).chatAborts.size).toBe(0);
    expect((gateway as any).chatSemaphore.running).toBe(0);
    // Also when it breaks between taking the slot and running the agent.
    Object.assign(gateway, { config: {}, wrapPromptWithMemory: async () => { throw new Error('memory down'); } });
    await expect(send('SIDE', threadId)).rejects.toThrow('memory down');
    expect((gateway as any).chatAborts.size).toBe(0);
    expect((gateway as any).chatSemaphore.running).toBe(0);
    await gateway.deleteChatThread(chat.id, threadId);
    expect(chat.tasks).toBeUndefined();
  });
});

describe('answering a paused team', () => {
  it('goes back to the bot that asked, whatever the team looks like by now', async () => {
    const { gateway, manager, chat, run, bots } = await setup();
    const contextWindow = { id: 'w' };
    Object.assign(gateway, {
      workspaceManager: { ...(gateway as any).workspaceManager, getTeam: () => ({ members: ['alice', 'ben'], dispatch: 'sequential' }) },
      contextManager: { getOrCreate: async () => contextWindow, getBotAnchor: () => undefined, setBotAnchor: async () => {}, clearBotAnchor: async () => {} },
      getDefaultEffort: () => undefined,
    });
    await bots.loadBots();
    // A run for ben alone, as the direct-answer fast path makes it.
    manager.setPendingTeam(chat.id, { mode: 'sequential', teamName: 'duo', task: 'do', teamTurnId: 'tt', members: ['ben'], memberIndex: 0, carry: '', askingBot: 'ben', question: 'Color?', askedAt: 1 } as any);
    const before = run.mock.calls.length;
    await gateway.sendToChat(chat.id, 'Red', () => {});
    expect(chat.messages.filter(m => m.teamTurnId === 'tt' && m.bot).map(m => [m.bot, m.botStatus])).toEqual([['ben', 'done']]);
    expect(run.mock.calls.length - before).toBe(1);
  });
});

describe('telling the two conversations apart', () => {
  it('drops only the main session when the main one is lost', async () => {
    const { chat, manager, send, threadId } = await setup();
    await send('SIDE', threadId);
    expect(chat.sessionAnchors).toHaveLength(2);
    manager.clearSessionAnchor(chat.id, 'codex');
    expect(chat.sessionAnchors!.map(a => !!a.scopeKey)).toEqual([true]);
  });

  it('names the thread when a mention in it moves the work to a group', async () => {
    const { gateway, chat, threadId, events } = await setup({ selection: { type: 'bot', name: 'alice' }, botChat: { kind: 'direct', members: ['alice'] } });
    await gateway.sendToChat(chat.id, '@ben look', () => {}, undefined, undefined, { taskId: threadId }).catch(() => {});
    expect(events.find(e => e.type === 'chat_redirect')).toMatchObject({ chatId: chat.id, threadId });
  });

  it('tells the browser which thread waits for a login', async () => {
    const { gateway, chat, threadId, run } = await setup();
    // The real wrapper, down to the agent call.
    delete (gateway as any).runWithFallback;
    const seen: AgentRequest[] = [];
    Object.assign(gateway, { getDefaultEffort: () => undefined, runAgentWithNetworkRetry: async (_: string, request: AgentRequest) => { seen.push(request); return { success: true, output: 'ok', sessionId: 's' }; } });
    await gateway.sendToChat(chat.id, 'SIDE', () => {}, undefined, undefined, { taskId: threadId });
    await gateway.sendToChat(chat.id, 'MAIN', () => {});
    expect(seen.map(r => [r.browserChatId, r.browserThreadId])).toEqual([[chat.id, threadId], [chat.id, undefined]]);
    expect(run).toHaveBeenCalledOnce();
  });
});
