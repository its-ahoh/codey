import { afterEach, describe, expect, it, vi } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { BotManager, TeamBlackboard, ContextManager, extractOutputImages, type Chat, type AgentRequest } from '@codey/core';
import { ChatManager } from './chats';
import { Codey } from './gateway';
import { RunSemaphore } from './chat-runner';
import { ChatEmitter } from './team-emitter';
import { BotMessageEmitter } from './bot-message-emitter';

const roots: string[] = [];
afterEach(() => { roots.splice(0).forEach(root => fs.rmSync(root, { recursive: true, force: true })); });

function setup() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'codey-task-run-'));
  roots.push(root);
  fs.mkdirSync(path.join(root, 'main'));
  fs.writeFileSync(path.join(root, 'main', 'workspace.json'), JSON.stringify({ workingDir: root }));
  const manager = new ChatManager(root);
  const chat = manager.create({ workspaceName: 'main' });
  manager.createTask(chat.id, 'Website');
  manager.createTask(chat.id, 'Icon');
  const calls: AgentRequest[] = [];
  const bots = new BotManager(path.join(root, 'bots'));
  const run = vi.fn(async (_agent: string, request: AgentRequest) => {
    calls.push(request);
    return { success: true, output: `Result ${calls.length}`, sessionId: request.resumeSessionId ?? `session-${calls.length}` };
  });
  const ctx = {
    coMemo: { context: async () => ({ context: '', settings: { paused: false, saveMode: 'auto' } }), instructions: () => '' },
    chatManager: manager,
    workspaceManager: { getWorkspacesRoot: () => root, getBotManager: () => bots },
    parallelResumes: new Map(),
    pendingChatTurns: new Map(),
    chatAborts: new Map(), chatSemaphore: new RunSemaphore(),
    workingDir: root, config: {},
    adoptAgentCreatedWorktree: async () => undefined,
    resolveChatWorkingDir: (chat: Chat) => chat.workingDirOverride ?? chat.botChat?.homeDir ?? root,
    resolveWorkspaceWorkingDir: () => root,
    getDefaultAgent: () => 'codex',
    hasDefaultAgent: () => true,
    getDefaultModelConfig: () => undefined,
    getModelConfig: (_agent: string, model: string) => ({ model }),
    getSkipPermissions: () => false,
    isAideConfigured: () => false,
    formatAgentResponse: (response: { output: string }) => response.output,
    fanOutToOtherRoutes: async () => {},
    logger: { info: () => {}, warn: () => {} },
    runWithFallback: run,
    historyDelivery: () => ({}),
  };
  const gateway = Object.assign(Object.create(Codey.prototype), ctx) as Codey;
  const send = (text: string, taskId?: string | null) => Codey.prototype.sendToChat.call(
    gateway, chat.id, text, () => {}, undefined, undefined,
    taskId === undefined ? undefined : { taskId },
  );
  return { root, gateway, manager, chat, calls, run, send, bots, a: chat.tasks![0].id, b: chat.tasks![1].id };
}

describe('task execution integration', () => {
  it('persists renderer message IDs for consecutive turns, even with identical prompts', async () => {
    const { gateway, chat, manager, a } = setup();
    for (const turn of ['first', 'second']) {
      const userMessageId = `user-${turn}`;
      const assistantMessageId = `asst-${turn}`;
      await gateway.sendToChat(chat.id, 'Continue', () => {}, undefined, undefined, { taskId: a }, { userMessageId, assistantMessageId });
    }
    expect(manager.get(chat.id)?.messages.map(m => [m.id, m.content])).toEqual([
      ['user-first', 'Continue'], ['asst-first', 'Result 1'],
      ['user-second', 'Continue'], ['asst-second', 'Result 2'],
    ]);
  });
  it('keeps the renderer assistant ID when the agent throws', async () => {
    const { gateway, chat, run, a } = setup();
    run.mockRejectedValueOnce(new Error('Agent disconnected'));
    await expect(gateway.sendToChat(chat.id, 'Continue', () => {}, undefined, undefined, { taskId: a }, {
      userMessageId: 'user-failed', assistantMessageId: 'asst-failed',
    })).rejects.toThrow('Agent disconnected');
    expect(chat.messages.map(m => m.id)).toEqual(['user-failed', 'asst-failed']);
    expect(chat.messages[1].content).toContain('Agent disconnected');
  });

  it('marks a failed turn, returns its error, and does not mirror it to other routes', async () => {
    const { gateway, chat, run, a } = setup();
    run.mockResolvedValueOnce({ success: false, output: '', error: 'Authentication required' } as any);
    const fanOut = vi.fn(async () => {});
    Object.assign(gateway, { fanOutToOtherRoutes: fanOut });
    const result = await gateway.sendToChat(chat.id, 'Continue', () => {}, undefined, undefined, { taskId: a });
    expect(result.error).toBe('Authentication required');
    const reply = chat.messages.at(-1)!;
    expect(reply).toMatchObject({ role: 'assistant', failed: true, content: '❌ Error: Authentication required' });
    expect(fanOut).not.toHaveBeenCalled();
  });

  it('marks the reply failed when the agent throws', async () => {
    const { gateway, chat, run, a } = setup();
    run.mockRejectedValueOnce(new Error('Agent disconnected'));
    await expect(gateway.sendToChat(chat.id, 'Continue', () => {}, undefined, undefined, { taskId: a })).rejects.toThrow();
    expect(chat.messages.at(-1)).toMatchObject({ role: 'assistant', failed: true });
  });

  it('runs A, then B, then resumes A without replaying B', async () => {
    const { send, calls, chat, a, b } = setup();
    await send('WEBSITE PRIVATE', a);
    await send('ICON PRIVATE', b);
    await send('Continue the website', a);
    expect(calls[1].resumeSessionId).toBeUndefined();
    expect(calls[1].prompt).not.toContain('WEBSITE PRIVATE');
    expect(calls[2].resumeSessionId).toBe('session-1');
    expect(calls[2].prompt).not.toContain('ICON PRIVATE');
    expect(chat.messages.map(m => m.taskId)).toEqual([a, a, b, b, a, a]);
  });
  it('recovers a missing session using only that task history', async () => {
    const { send, calls, run, a, b } = setup();
    await send('WEBSITE PRIVATE', a);
    await send('ICON PRIVATE', b);
    run.mockImplementationOnce(async (_agent, request) => {
      calls.push(request);
      return { success: false, output: '', sessionId: '', error: 'Session session-1 does not exist' };
    });
    await send('Continue', a);
    const recovered = calls[calls.length - 1];
    expect(recovered.resumeSessionId).toBeUndefined();
    expect(recovered.prompt).toContain('WEBSITE PRIVATE');
    expect(recovered.prompt).not.toContain('ICON PRIVATE');
  });
  it('continues the recent task when automatic matching is unavailable', async () => {
    const { send, calls, chat, a } = setup();
    await send('WEBSITE PRIVATE', a);
    await send('Make it blue');
    expect(calls).toHaveLength(2);
    expect(calls[1].resumeSessionId).toBe('session-1');
    expect(chat.messages.every(message => message.taskId === a)).toBe(true);
  });
  it('uses the selected Bot personality with the chat execution settings', async () => {
    const { bots, manager, chat, calls, send, a, gateway } = setup();
    gateway.getDefaultModelConfig = () => ({ provider: 'openai', model: 'default-model' });
    await bots.saveBot('alice', { role: 'Design reviewer', soul: 'Concise and thoughtful', instructions: 'Explain the tradeoffs.' },
      { tools: [] });
    manager.updateSelection(chat.id, { type: 'bot', name: 'alice' });
    await send('Review the homepage', a);
    expect(calls[0].agent).toBe('codex');
    expect(calls[0].model?.model).toBe('default-model');
    expect(calls[0].effort).toBeUndefined();
    expect(calls[0].prompt).toContain('Design reviewer');
    expect(calls[0].prompt).toContain('Explain the tradeoffs.');
    expect(calls).toHaveLength(1);
    chat.agent = 'pi';
    chat.model = 'explicit-model';
    chat.effort = 'high';
    await send('Review again', a);
    expect(calls).toHaveLength(2);
    expect(calls[1]).toMatchObject({ agent: 'pi', model: { model: 'explicit-model' }, effort: 'high' });
  });
});


describe('global Bot conversations', () => {
  it('keeps active workspace memory out of global Bot prompts', async () => {
    const { gateway, root } = setup();
    const context = vi.fn(async (_query: string, project?: string) => ({
      context: project ? 'USER PREFERENCE\nPROJECT RULE' : 'USER PREFERENCE',
      settings: { paused: false, saveMode: 'auto' },
    }));
    Object.assign(gateway, { coMemo: { context, instructions: () => '' } });
    const prompt = await (gateway as any).wrapPromptWithMemory('Review', 'Review', 'alice', true);
    expect(prompt).toContain('USER PREFERENCE');
    expect(prompt).not.toContain('PROJECT RULE');
    expect(context).toHaveBeenLastCalledWith('Review', undefined);
    expect(await (gateway as any).wrapPromptWithMemory('Review', 'Review', 'alice', false, 'main')).toContain('PROJECT RULE');
    expect(context).toHaveBeenLastCalledWith('Review', root);
  });
  async function bots() {
    const h = setup();
    for (const name of ['alice', 'ben', 'claire']) {
      await h.bots.saveBot(name, { role: name, soul: 'Helpful', instructions: 'Do the task.' },
        { tools: [] });
    }
    return h;
  }
  it('opens one durable direct chat without a workspace and preserves its title', async () => {
    const { root, gateway, manager, calls } = await bots();
    const [first, again] = await Promise.all([gateway.openBotChat('alice'), gateway.openBotChat('ALICE')]);
    expect(first.id).toBe(again.id);
    expect(fs.existsSync(path.join(root, first.workspaceName, 'workspace.json'))).toBe(false);
    await gateway.sendToChat(first.id, 'Design the homepage', () => {});
    expect(calls[0].context?.workingDir).toBe(first.botChat?.homeDir);
    expect(manager.get(first.id)?.title).toBe('alice');
    expect(new ChatManager(root).get(first.id)?.botChat?.members).toEqual(['alice']);
  });
  it('keeps a follow-up in the same context without asking the Aide to sort it', async () => {
    const { gateway, calls } = await bots();
    const direct = await gateway.openBotChat('alice');
    const aide = vi.fn(async () => ({ success: true, output: JSON.stringify({ kind: 'new', title: 'Website' }) }));
    Object.assign(gateway, { isAideConfigured: () => true, getAideOptions: () => ({ agent: 'codex', runner: aide }) });
    await gateway.sendToChat(direct.id, 'Why does the banner repeat?', () => {});
    await gateway.sendToChat(direct.id, 'Add a check so that case cannot happen', () => {});
    expect(direct.tasks ?? []).toHaveLength(0);
    expect(direct.messages.every(message => message.taskId === undefined)).toBe(true);
    expect(calls[1].resumeSessionId).toBe(calls[0].resumeSessionId ?? 'session-1');
    expect(aide).not.toHaveBeenCalled();
  });
  it('renames Bot references without losing direct conversation identity', async () => {
    const { gateway, bots: botManager } = await bots();
    const direct = await gateway.openBotChat('alice');
    const group = await gateway.createBotGroup('Product', ['alice', 'ben']);
    await botManager.renameBot('alice', 'designer');
    gateway.renameBotChats('alice', 'designer');
    expect((await gateway.openBotChat('designer')).id).toBe(direct.id);
    expect(group.botChat?.members).toEqual(['designer', 'ben']);
  });
  it('invites Bots into a linked group sharing only explicitly supplied context', async () => {
    const { gateway, manager, root } = await bots();
    const direct = await gateway.openBotChat('alice');
    manager.appendMessage(direct.id, { id: 'private', role: 'user', content: 'PRIVATE SECRET', timestamp: 1 });
    const group = await gateway.inviteBotsToGroup(direct.id, 'Design review', ['BEN'], 'Review the blue design.');
    expect(group.botChat?.members).toEqual(['alice', 'ben']);
    expect(group.botChat?.sourceChatId).toBe(direct.id);
    expect(group.messages.map(m => m.content).join('\n')).toContain('Review the blue design.');
    expect(JSON.stringify(group)).not.toContain('PRIVATE SECRET');
    expect((await gateway.openBotChat('alice')).id).toBe(direct.id);
    expect(direct.messages).toHaveLength(1);
    expect(new ChatManager(root).get(group.id)?.botChat?.sourceChatId).toBe(direct.id);
    await expect(gateway.inviteBotsToGroup(group.id, 'Invalid', ['claire'], '')).rejects.toThrow('direct chat');
    await expect(gateway.inviteBotsToGroup(direct.id, 'Invalid', ['alice'], '')).rejects.toThrow('two Bots');
  });
  it('persists membership changes and defers edits during running or paused tasks', async () => {
    const { gateway, manager, root } = await bots();
    const group = await gateway.createBotGroup('Review', ['alice', 'ben']);
    manager.appendMessage(group.id, { id: 'past', role: 'assistant', content: 'Past review', timestamp: 1 });
    await gateway.updateBotGroup(group.id, ['alice', 'claire']);
    expect(group.botChat?.membershipRevision).toBe(1);
    expect(group.messages[0].content).toBe('Past review');
    expect(group.messages[1].content).toContain('Removed: ben');
    expect(new ChatManager(root).get(group.id)?.botChat?.members).toEqual(['alice', 'claire']);
    await gateway.updateBotGroup(group.id, ['alice', 'claire']);
    expect(group.messages).toHaveLength(2);
    await expect(gateway.updateBotGroup(group.id, ['alice', 'missing'])).rejects.toThrow('not found');
    (gateway as any).chatAborts.set(group.id, new AbortController());
    group.sessionAnchors = [{ agent: 'codex', scopeKey: 'current', sessionId: 'original' }] as any;
    await gateway.updateBotGroup(group.id, ['alice', 'ben']);
    expect(group.botChat?.members).toEqual(['alice', 'claire']);
    expect(group.botChat?.pendingMembers).toEqual(['alice', 'ben']);
    expect(group.botChat?.membershipRevision).toBe(1);
    expect(group.sessionAnchors?.[0].sessionId).toBe('original');
    expect(new ChatManager(root).get(group.id)?.botChat?.pendingMembers).toEqual(['alice', 'ben']);
    (gateway as any).chatAborts.delete(group.id);
    group.pendingTeam = { mode: 'auto' } as any;
    await gateway.updateBotGroup(group.id, ['ben', 'claire']);
    expect(group.botChat?.pendingMembers).toEqual(['ben', 'claire']);
    expect(group.botChat?.members).toEqual(['alice', 'claire']);
    expect(group.sessionAnchors?.[0].sessionId).toBe('original');
    await gateway.updateBotGroup(group.id, ['alice', 'claire']);
    expect(group.botChat?.pendingMembers).toBeUndefined();
    await gateway.updateBotGroup(group.id, ['alice', 'ben']);
    manager.setPendingTeam(group.id, null);
    manager.applyPendingBotGroupMembers(group.id);
    expect(group.botChat?.members).toEqual(['alice', 'ben']);
    expect(group.botChat?.membershipRevision).toBe(2);
    expect(group.botChat?.pendingMembers).toBeUndefined();
    expect(group.sessionAnchors).toBeUndefined();
  });
  it('validates group members and keeps unrelated direct histories private', async () => {
    const { gateway, manager } = await bots();
    const direct = await gateway.openBotChat('alice');
    manager.appendMessage(direct.id, { id: 'private', role: 'user', content: 'PRIVATE', timestamp: 1 });
    const group = await gateway.createBotGroup('Product', ['alice', 'ben']);
    expect(group.messages).toEqual([]);
    expect(group.botChat?.kind).toBe('group');
    await expect(gateway.createBotGroup('Wrong', ['alice', 'ALICE'])).rejects.toThrow('two Bots');
    await expect(gateway.createBotGroup('Wrong', ['alice', 'missing'])).rejects.toThrow('not found');
    expect(() => manager.createTask(group.id, 'Wrong')).toThrow('direct chats');
  });
  it.each(['question', 'permission'] as const)('pauses group execution for a native %s without running the next member', async kind => {
    const { gateway, run, calls, manager } = await bots();
    Object.assign(gateway, { contextManager: new ContextManager() });
    const group = await gateway.createBotGroup('Product', ['alice', 'ben']);
    const events: any[] = [];
    run.mockImplementationOnce(async (_agent, request) => {
      calls.push(request);
      return { success: true, output: 'Blocked', sessionId: 'alice-session',
        ...(kind === 'permission' ? { permissionDenials: [{ toolName: 'Read' }] }
          : { userQuestion: { question: 'Which database?', options: [{ label: 'SQLite' }, { label: 'Postgres' }] } }),
      };
    });
    const result = await (gateway as any).runTeamForChat('Product', { members: ['alice', 'ben'], dispatch: 'sequential' },
      'Review', group.botChat!.homeDir, (event: any) => events.push(event), group.id, group, undefined, undefined, undefined, { forceAll: true });
    expect(calls).toHaveLength(1);
    expect(calls[0].skipPermissions).toBe(false);
    expect(manager.get(group.id)?.pendingTeam?.askingBot).toBe('alice');
    if (kind === 'permission') expect(events).toContainEqual({ type: 'permission_denials', chatId: group.id, denials: [{ toolName: 'Read' }] });
    else expect(result.choices).toEqual(['SQLite', 'Postgres']);
    const pending = manager.get(group.id)!.pendingTeam!;
    manager.setPendingTeam(group.id, null);
    await (gateway as any).resumeTeamFromAnswer(group.id, `chat-${group.id}`, pending, 'Continue',
      new ChatEmitter(event => events.push(event), group.id));
    expect(calls).toHaveLength(3);
    expect(calls[1].resumeSessionId).toBe('alice-session');
    expect(manager.get(group.id)?.pendingTeam).toBeUndefined();
  });
  it('uses Advisor configuration for group coordination', async () => {
    const { gateway, root } = await bots();
    const group = await gateway.createBotGroup('Product', ['alice', 'ben']);
    const coordinator = { agent: 'pi', model: { model: 'advisor-model' } };
    const loop = vi.fn(async () => ({ fallback: false, parts: [], finalSummary: 'Done', blackboard: new TeamBlackboard() }));
    Object.assign(gateway, { runAdvisorLoop: loop, getAdvisorAgentAndModel: () => coordinator });
    await (gateway as any).runTeamForChat('Product', { members: ['alice', 'ben'], dispatch: 'auto' },
      'Review', root, () => {}, group.id, group);
    expect(loop).toHaveBeenCalled();
    expect((loop.mock.calls[0] as unknown[])[8]).toEqual(coordinator);
  });
  it('routes group messages automatically and honors mentions of members', async () => {
    const { gateway, manager } = await bots();
    const group = await gateway.createBotGroup('Product', ['alice', 'ben']);
    const dispatch = vi.fn(async (_name, _team, _prompt, _dir, _sink, _id) => {
      // Leave completion to the ordinary chat finalization path.
      return { response: 'Reviewed' };
    });
    Object.assign(gateway, { runTeamForChat: dispatch });
    await gateway.sendToChat(group.id, 'Review the design', () => {});
    expect(dispatch.mock.calls[0][1]).toEqual({ members: ['alice', 'ben'], dispatch: 'auto' });
    await gateway.sendToChat(group.id, '@ben Check the implementation', () => {});
    expect(dispatch.mock.calls[1][1].members).toEqual(['ben']);
    await expect(gateway.sendToChat(group.id, '@claire Read this', () => {})).rejects.toThrow('Only members');
    expect(manager.get(group.id)?.title).toBe('Product');
  });
});

describe('shared memory for Bot execution', () => {
  it('reads Co-memo for the bound chat across Bots/backends and records the actual injected snapshot', async () => {
    const { root, gateway, bots, chat, manager, send, a, calls } = setup();
    for (const name of ['alice', 'bob']) {
      await bots.saveBot(name, { role: 'Reviewer', soul: 'Careful', instructions: 'Review changes.' }, { tools: [] });
    }
    const context = vi.fn(async (_query: string, project: string) => ({
      context: project === root ? 'Prefer concise reviews. Run project checks.' : 'WRONG PROJECT',
      settings: { paused: false, saveMode: 'auto' },
    }));
    Object.assign(gateway, { coMemo: { context, instructions: () => 'Co-memo CLI access' } });
    manager.updateSelection(chat.id, { type: 'bot', name: 'alice' });
    await send('Review this', a);
    manager.updateSelection(chat.id, { type: 'bot', name: 'bob' });
    chat.agent = 'pi';
    await send('Review again', a);
    for (const call of calls) {
      expect(call.prompt).toContain('Prefer concise reviews. Run project checks.');
      expect(call.prompt).toContain('Co-memo CLI access');
      expect(call.prompt).not.toContain('WRONG PROJECT');
      expect(call.prompt).not.toContain('<codey-memory>');
    }
    expect(calls[1].agent).toBe('pi');
    const trace = manager.get(chat.id)!.messages.filter(m => m.role === 'assistant').at(-1)!.memoryUsed!;
    expect(trace).toHaveLength(1);
    expect(trace[0].id).toMatch(/^co-memo:/);
    expect(calls[1].prompt).toContain(trace[0].content);
    (gateway as any).config.memory = { enabled: false };
    await send('Review once more', a);
    expect(context).toHaveBeenCalledTimes(2);
    expect(calls[2].prompt).not.toContain('Prefer concise reviews');
    expect(manager.get(chat.id)!.messages.filter(m => m.role === 'assistant').at(-1)!.memoryUsed).toEqual([]);
  });
  it('continues a task without injecting unavailable or paused shared context', async () => {
    const { gateway, send, calls, a } = setup();
    Object.assign(gateway, { coMemo: { context: async () => { throw new Error('offline'); }, instructions: () => '' } });
    await send('Continue', a);
    expect(calls[0].prompt).toContain('Continue');
    Object.assign(gateway, { coMemo: { context: async () => ({ context: 'HIDDEN', settings: { paused: true } }), instructions: () => '' } });
    await send('Next', a);
    expect(calls[1].prompt).not.toContain('HIDDEN');
  });
});


it('does not reattach a chat session when memory changes during its turn', async () => {
  const { gateway, run, send, chat, calls, a } = setup();
  Object.assign(gateway, { contextManager: new ContextManager() });
  run.mockImplementationOnce(async (_agent, request) => {
    calls.push(request);
    await gateway.invalidateMemorySessions();
    return { success: true, output: 'Done', sessionId: 'stale-result' };
  });
  await send('Start the task', a);
  expect(chat.sessionAnchor).toBeUndefined();
  expect(chat.sessionAnchors).toBeUndefined();
  await send('Continue', a);
  expect(calls[1].resumeSessionId).toBeUndefined();
});


describe('mention execution contexts', () => {
  async function harness() {
    const h = setup();
    for (const name of ['alice', 'ben']) await h.bots.saveBot(name,
      { role: name, soul: 'Helpful', instructions: 'Do the task.' }, { tools: [] });
    const dispatch = vi.fn(async (name, team, _prompt, _dir, sink, id, _chat, _signal, opts) => {
      const emitter = new BotMessageEmitter(sink, h.manager, id,
        { teamTurnId: `turn-${id}-${opts.taskId ?? 'general'}`, teamName: name, mode: 'sequential', taskId: opts.taskId });
      emitter.teamStart(team.members.map((bot: string, index: number) => ({ bot, step: index + 1 })));
      emitter.beginBot({ bot: team.members[0], step: 1 });
      emitter.onStream('Reviewed');
      emitter.endBot('done');
      return { response: 'Reviewed', teamTurnId: `turn-${id}-${opts.taskId ?? 'general'}` };
    });
    Object.assign(h.gateway, { runTeamForChat: dispatch });
    return { ...h, dispatch };
  }

  it('keeps the running roster and adopts saved members on the next task', async () => {
    const { gateway, manager, bots, dispatch } = await harness();
    await bots.saveBot('claire', { role: 'Reviewer', soul: 'Helpful', instructions: 'Review.' }, { tools: [] });
    const group = await gateway.createBotGroup('Review', ['alice', 'ben']);
    const normalDispatch = dispatch.getMockImplementation()!;
    dispatch.mockImplementationOnce(async (...args) => {
      await gateway.updateBotGroup(group.id, ['alice', 'claire']);
      expect(args[1].members).toEqual(['alice', 'ben']);
      expect(group.botChat?.members).toEqual(['alice', 'ben']);
      return normalDispatch(...args);
    });
    await gateway.sendToChat(group.id, 'Review this', () => {});
    expect(group.botChat?.pendingMembers).toEqual(['alice', 'claire']);
    await gateway.sendToChat(group.id, 'Review again', () => {});
    expect(dispatch.mock.calls[1][1].members).toEqual(['alice', 'claire']);
    expect(group.botChat?.pendingMembers).toBeUndefined();
    expect(manager.get(group.id)?.id).toBe(group.id);
  });

  it('keeps paused replies on the original roster before applying the next roster', async () => {
    const { gateway, manager, bots, dispatch } = await harness();
    await bots.saveBot('claire', { role: 'Reviewer', soul: 'Helpful', instructions: 'Review.' }, { tools: [] });
    const group = await gateway.createBotGroup('Review', ['alice', 'ben']);
    manager.setPendingTeam(group.id, { mode: 'auto', teamName: 'Review', teamTurnId: 'paused', askingBot: 'alice', members: ['alice', 'ben'] } as any);
    await gateway.updateBotGroup(group.id, ['ben', 'claire']);
    const resume = vi.fn(async () => {
      expect(group.botChat?.members).toEqual(['alice', 'ben']);
      expect(group.botChat?.membershipRevision).toBeUndefined();
      return 'Continued';
    });
    Object.assign(gateway, { resumeTeamFromAnswer: resume });
    await gateway.sendToChat(group.id, 'Yes', () => {});
    expect(resume).toHaveBeenCalledOnce();
    expect(group.botChat?.pendingMembers).toEqual(['ben', 'claire']);
    await gateway.sendToChat(group.id, 'Next task', () => {});
    expect(dispatch.mock.calls[0][1].members).toEqual(['ben', 'claire']);
  });

  it('marks the done event failed when a team run throws', async () => {
    const { gateway, dispatch } = await harness();
    const group = await gateway.createBotGroup('Review', ['alice', 'ben']);
    const normalDispatch = dispatch.getMockImplementation()!;
    dispatch.mockImplementationOnce(async (...args) => {
      await normalDispatch(...args);
      throw new Error('Bot crashed');
    });
    const events: any[] = [];
    await gateway.sendToChat(group.id, 'Review this', ev => { events.push(ev); });
    expect(events.filter(e => e.type === 'done')).toEqual([expect.objectContaining({ failed: true })]);
  });

  it('automatically hands off cross-Bot work without exposing other tasks', async () => {
    const { gateway, manager, dispatch } = await harness();
    const direct = await gateway.openBotChat('alice');
    manager.createTask(direct.id, 'Website');
    manager.createTask(direct.id, 'Private');
    const [website, other] = direct.tasks!;
    manager.updateAgentModel(direct.id, 'pi', 'chosen-model');
    manager.updateEffort(direct.id, 'high');
    manager.appendMessage(direct.id, { id: 'secret', role: 'user', content: 'PRIVATE SECRET', taskId: other.id, timestamp: 1 });
    manager.appendMessage(direct.id, { id: 'context', role: 'user', content: 'Use blue', taskId: website.id, timestamp: 2 });
    const attachment = { id: 'file', name: 'design.txt', path: '/tmp/design.txt', mimeType: 'text/plain', size: 10 };
    const events: any[] = [];
    const result = await gateway.sendToChat(direct.id, '@ben Review it', e => events.push(e), [attachment], undefined, { taskId: website.id });
    expect(result.chatId).not.toBe(direct.id);
    const group = manager.get(result.chatId)!;
    expect(group.botChat).toMatchObject({ kind: 'group', members: ['alice', 'ben'], sourceChatId: direct.id });
    expect(group).toMatchObject({ agent: 'pi', model: 'chosen-model', effort: 'high' });
    expect(group.botChat?.handoffContext).toContain('Use blue');
    expect(dispatch.mock.calls[0][2]).toContain('Use blue');
    expect(group.messages[0].content).toBe('@ben Review it');
    expect(group.botChat?.handoffContext).toContain(direct.botChat!.homeDir);
    expect(JSON.stringify(group)).not.toContain('PRIVATE SECRET');
    expect(group.messages.find(m => m.content === '@ben Review it')?.attachments).toEqual([attachment]);
    expect(direct.messages).toHaveLength(2);
    expect(direct.tasks).toHaveLength(2);
    expect(dispatch.mock.calls[0][1].members).toEqual(['ben']);
    expect(events[0]).toMatchObject({ type: 'chat_redirect', chatId: direct.id, target: { id: group.id } });
    expect(events.at(-1)).toMatchObject({ type: 'done', chatId: group.id });
    expect((await gateway.openBotChat('alice')).id).toBe(direct.id);
  });

  it('dispatches inside the workspace with task-local history and messages', async () => {
    const { gateway, manager, chat, root, a, b, dispatch, send } = await harness();
    manager.appendMessage(chat.id, { id: 'a', role: 'user', content: 'WEBSITE CONTEXT', taskId: a, timestamp: 1 });
    manager.appendMessage(chat.id, { id: 'b', role: 'user', content: 'PRIVATE ICON', taskId: b, timestamp: 2 });
    const result = await send('@alice @ben Review the website', a);
    expect(result.chatId).toBe(chat.id);
    expect(manager.list()).toHaveLength(1);
    expect(dispatch.mock.calls[0][2]).toContain('WEBSITE CONTEXT');
    expect(dispatch.mock.calls[0][2]).not.toContain('PRIVATE ICON');
    expect(dispatch.mock.calls[0][3]).toBe(root);
    expect(dispatch.mock.calls[0][6].messages.every((m: any) => m.taskId === a)).toBe(true);
    expect(chat.messages.filter(m => m.teamTurnId).every(m => m.taskId === a)).toBe(true);
    expect((gateway as any).teamConversationBase(chat, a)).not.toBe((gateway as any).teamConversationBase(chat, b));
  });

  it('preserves the task when a workspace team pauses and resumes', async () => {
    const { gateway, chat, a, b, dispatch, send } = await harness();
    dispatch.mockImplementationOnce(async (name, team, prompt, _dir, _sink, id, _chat, _signal, _opts) => {
      (gateway as any).persistPendingTeam(id, { mode: 'sequential', teamName: name, members: team.members,
        task: prompt, teamTurnId: 'paused-turn', memberIndex: 0, carry: '', askingBot: 'ben', question: 'Color?',
        options: ['Blue', 'Red'], askedAt: 1 });
      return { response: 'Color?', teamTurnId: 'paused-turn' };
    });
    await send('@ben Review', a);
    expect(chat.pendingTeam?.taskId).toBe(a);
    expect(new ChatManager((gateway as any).workingDir).get(chat.id)?.pendingTeam?.taskId).toBe(a);
    const resume = vi.fn(async (_id, _base, _pending, answer, emitter) => {
      emitter.beginBot({ bot: 'ben', step: 2 });
      emitter.endBot('done');
      return answer;
    });
    Object.assign(gateway, { resumeTeamFromAnswer: resume });
    await expect(send('Answer for another task', b)).rejects.toThrow('original task');
    await send('1');
    expect(resume.mock.calls[0][1]).toBe((gateway as any).teamConversationBase(chat, a));
    expect(resume.mock.calls[0][3]).toBe('Blue');
    expect(chat.pendingTeam).toBeUndefined();
    expect(chat.messages.filter(m => m.id !== 'unrelated').every(m => m.taskId === a)).toBe(true);
  });

  it('snapshots an image once when the member message and the final output both reference it', async () => {
    const { root, chat, gateway, manager, dispatch } = await harness();
    const png = Buffer.from('89504e470d0a1a0a', 'hex');
    dispatch.mockImplementationOnce(async (name, team, _prompt, dir, sink, id, _chat, _signal, opts) => {
      fs.writeFileSync(path.join(dir, 'chart.png'), png);
      const emitter = new BotMessageEmitter(sink, manager, id, {
        teamTurnId: 'media-turn', teamName: name, mode: 'sequential', taskId: opts.taskId,
        rewriteContent: (content: string) => {
          const media = extractOutputImages(content, { workingDir: dir, cache: opts.mediaCache });
          return { content: media.text, attachments: media.images };
        },
      });
      emitter.teamStart(team.members.map((bot: string, index: number) => ({ bot, step: index + 1 })));
      emitter.beginBot({ bot: team.members[0], step: 1 });
      emitter.onStream('Here ![c](chart.png)');
      emitter.endBot('done');
      return { response: 'Here ![c](chart.png)', teamTurnId: 'media-turn' };
    });
    const events: any[] = [];
    await gateway.sendToChat(chat.id, '@ben Draw', e => { events.push(e); });
    const outputs = fs.readdirSync(path.join(root, '.codey', 'uploads', 'outputs'));
    expect(outputs).toHaveLength(1);
    const member = chat.messages.find(m => m.teamTurnId === 'media-turn' && m.bot);
    const done = events.find(e => e.type === 'done');
    expect(done.attachments[0].path).toBe(member?.attachments?.[0].path);
  });

  it('keeps a self mention in the direct Bot context', async () => {
    const { gateway, manager } = await harness();
    const direct = await gateway.openBotChat('alice');
    manager.createTask(direct.id, 'Website');
    const result = await gateway.sendToChat(direct.id, '@alice Continue', () => {});
    expect(result.chatId).toBe(direct.id);
    expect(manager.list().filter(c => c.botChat?.kind === 'group')).toEqual([]);
  });
});


it('runs the actual workspace team path with separate bot sessions per task', async () => {
  const { gateway, bots, send, chat, a, b } = setup();
  await bots.saveBot('ben', { role: 'Reviewer', soul: 'Helpful', instructions: 'Review.' }, { tools: [] });
  const step = vi.fn(async () => ({ response: { success: true, output: 'Reviewed' } }));
  Object.assign(gateway, { runBotStep: step });
  await send('@ben Review website', a);
  await send('@ben Review icon', b);
  const requests = step.mock.calls as unknown as Array<[{ conversationId: string }]>;
  expect(requests).toHaveLength(2);
  expect(requests[0][0].conversationId).not.toBe(requests[1][0].conversationId);
  expect(chat.messages.filter(m => m.bot === 'ben').map(m => m.taskId)).toEqual([a, b]);
});

it('routes a live interaction reply before the active chat turn queue', async () => {
  const answerInteraction = vi.fn();
  const gateway = Object.assign(Object.create(Codey.prototype), {
    activeParallelRuns: new Map([['chat-a', { answerInteraction }]]),
    sendToChatWithMemoryTrace: vi.fn(() => { throw new Error('Must not queue another turn'); }),
  }) as Codey;
  await gateway.sendToChat('chat-a', 'SQLite', () => {}, undefined, undefined, { interactionId: 'request-a' });
  expect(answerInteraction).toHaveBeenCalledWith('request-a', 'SQLite');
  await expect(gateway.sendToChat('chat-b', 'SQLite', () => {}, undefined, undefined, { interactionId: 'request-a' })).rejects.toThrow('no longer running');
});

it('expires a persisted interaction whose parallel run no longer exists', async () => {
  const { gateway, manager, chat } = setup();
  manager.appendMessage(chat.id, { id: 'stale', role: 'assistant', content: 'Old question', timestamp: 0,
    botInteraction: { id: 'stale', bot: 'a', scope: 'bot', question: 'Old question', status: 'pending' } });
  const events: any[] = [];
  await expect(gateway.sendToChat(chat.id, 'Yes', event => events.push(event), undefined, undefined,
    { interactionId: 'stale' })).rejects.toThrow('no longer running');
  expect(manager.get(chat.id)?.messages.find(m => m.id === 'stale')?.botInteraction?.status).toBe('cancelled');
  expect(events[0].type).toBe('bot_interaction');
});

describe('Always use a worktree setting', () => {
  // Just the ConfigManager reads a plain chat turn makes.
  const forceWorktreeOn = (gateway: Codey) => Object.assign(gateway, {
    configManager: { getForceWorktree: () => true, getTeams: () => ({}), getSkillsConfig: () => undefined },
  });

  it('tells a shared-checkout chat to stay put while the setting is off', async () => {
    const { calls, send } = setup();
    await send('Fix the header', null);
    expect(calls[0].prompt).toContain('do not create a worktree on your own initiative');
  });

  it('tells a shared-checkout chat to make its own worktree while the setting is on', async () => {
    const { gateway, calls, send } = setup();
    forceWorktreeOn(gateway);
    await send('Fix the header', null);
    expect(calls[0].prompt).toContain('before you create, edit or delete any file');
    expect(calls[0].prompt).not.toContain('on your own initiative');
  });

  it('reads the setting on every turn, so a resumed session follows a change', async () => {
    const { gateway, calls, send } = setup();
    await send('Fix the header', null);
    forceWorktreeOn(gateway);
    await send('Now the footer', null);
    expect(calls[1].resumeSessionId).toBeDefined();
    expect(calls[1].prompt).toContain('before you create, edit or delete any file');
  });
});

describe('thread execution', () => {
  it('gives a thread the main chat up to its branch point and keeps both sides apart', async () => {
    const { gateway, manager, calls, root } = setup();
    const chat = manager.create({ workspaceName: 'main' });
    const fanOut = vi.fn(async () => {});
    Object.assign(gateway, { fanOutToOtherRoutes: fanOut });
    const send = (text: string, taskId?: string, ids?: { userMessageId: string; assistantMessageId: string }) =>
      gateway.sendToChat(chat.id, text, () => {}, undefined, undefined, taskId ? { taskId } : undefined, ids);

    await send('MAIN PLAN', undefined, { userMessageId: 'u1', assistantMessageId: 'a1' });
    const { threadId } = await gateway.createChatThread(chat.id, 'a1', 'Why?');
    await send('MAIN AFTER BRANCH');
    fanOut.mockClear();

    await send('THREAD QUESTION', threadId);
    const threadCall = calls[calls.length - 1];
    // A thread is its own agent session, started from the history it branched from.
    expect(threadCall.resumeSessionId).toBeUndefined();
    expect(threadCall.prompt).toContain('MAIN PLAN');
    expect(threadCall.prompt).toContain('[Side thread: Why?]');
    expect(threadCall.prompt).not.toContain('MAIN AFTER BRANCH');
    // It lives in the Mac app only: nothing is mirrored to a linked channel.
    expect(fanOut).not.toHaveBeenCalled();

    // An unrouted message goes on in the main chat, on its original session.
    await send('MAIN AGAIN');
    const mainCall = calls[calls.length - 1];
    expect(mainCall.resumeSessionId).toBe('session-1');
    expect(mainCall.prompt).not.toContain('THREAD QUESTION');
    expect(manager.get(chat.id)!.messages.map(m => m.taskId ?? 'main')).toEqual(
      ['main', 'main', 'main', 'main', threadId, threadId, 'main', 'main']);
    expect(fanOut).toHaveBeenCalled();
    void root;
  });

  it('runs a thread on the Threads setting and leaves the main chat on its own model', async () => {
    const { gateway, manager, calls, run } = setup();
    const chat = manager.create({ workspaceName: 'main' });
    manager.updateAgentModel(chat.id, 'codex', 'big');
    Object.assign(gateway, { config: { threads: { agent: 'claude-code', model: 'small' } } });
    const send = (text: string, taskId?: string, ids?: { userMessageId: string; assistantMessageId: string }) =>
      gateway.sendToChat(chat.id, text, () => {}, undefined, undefined, taskId ? { taskId } : undefined, ids);

    await send('MAIN', undefined, { userMessageId: 'u1', assistantMessageId: 'a1' });
    expect(run.mock.calls.at(-1)![0]).toBe('codex');
    expect(calls.at(-1)!.model).toMatchObject({ model: 'big' });

    const { threadId } = await gateway.createChatThread(chat.id, 'a1', 'Why?');
    await send('THREAD', threadId);
    expect(run.mock.calls.at(-1)![0]).toBe('claude-code');
    expect(calls.at(-1)!.model).toMatchObject({ model: 'small' });

    // No setting: the thread follows the main chat.
    Object.assign(gateway, { config: {} });
    await send('THREAD AGAIN', threadId);
    expect(run.mock.calls.at(-1)![0]).toBe('codex');
    expect(calls.at(-1)!.model).toMatchObject({ model: 'big' });
  });

  it('runs a thread and the main chat at the same time, and stops each on its own', async () => {
    const { gateway, manager } = setup();
    const chat = manager.create({ workspaceName: 'main' });
    const events: any[] = [];
    const send = (text: string, taskId?: string, ids?: { userMessageId: string; assistantMessageId: string }) =>
      gateway.sendToChat(chat.id, text, ev => { events.push(ev); }, undefined, undefined, taskId ? { taskId } : undefined, ids);
    await send('MAIN PLAN', undefined, { userMessageId: 'u1', assistantMessageId: 'a1' });
    const { threadId } = await gateway.createChatThread(chat.id, 'a1', 'Why?');

    // Both turns now park inside the agent until released.
    const release: Record<string, () => void> = {};
    const prompts: string[] = [];
    Object.assign(gateway, {
      runWithFallback: (_agent: string, request: AgentRequest) => new Promise(resolve => {
        prompts.push(request.prompt);
        const who = request.prompt.includes('THREAD QUESTION') ? 'thread' : 'main';
        release[who] = () => resolve({ success: true, output: `${who} answer`, sessionId: who });
      }),
    });
    events.length = 0;
    const threadTurn = send('THREAD QUESTION', threadId);
    const mainTurn = send('MAIN AGAIN');
    await vi.waitFor(() => expect(Object.keys(release).sort()).toEqual(['main', 'thread']));

    const aborts = (gateway as any).chatAborts as Map<string, AbortController>;
    expect([...aborts.keys()].sort()).toEqual([chat.id, `${chat.id}#${threadId}`].sort());
    // The main chat started while the thread was working in the same folder.
    expect(prompts.find(p => p.includes('MAIN AGAIN'))).toContain('Leave changes you did not make alone');
    expect(prompts.find(p => p.includes('THREAD QUESTION'))).toContain('Leave changes you did not make alone');
    // The chat as a whole is busy, so the thread cannot be deleted under it.
    await expect(gateway.deleteChatThread(chat.id, threadId)).rejects.toThrow('Wait for the current turn');

    // Stop reaches only the conversation it was pressed on.
    expect(gateway.stopChat(chat.id, threadId)).toBe(true);
    expect(aborts.get(`${chat.id}#${threadId}`)!.signal.aborted).toBe(true);
    expect(aborts.get(chat.id)!.signal.aborted).toBe(false);

    release.thread(); release.main();
    await Promise.all([threadTurn.catch(() => {}), mainTurn]);
    expect(aborts.size).toBe(0);
    // Every event of the thread's turn says which thread it is; the main chat's say nothing.
    const done = events.filter(ev => ev.type === 'done' || ev.type === 'stopped');
    expect(done.map(ev => ev.threadId).sort((a, b) => String(a).localeCompare(String(b)))).toEqual([threadId, undefined].sort((a, b) => String(a).localeCompare(String(b))));
    expect(gateway.stopChat(chat.id, threadId)).toBe(false);

    await gateway.deleteChatThread(chat.id, threadId);
    expect(manager.get(chat.id)!.messages.some(m => m.taskId === threadId)).toBe(false);
  });
});

describe('a thread stays apart from the main chat', () => {
  const pause = { mode: 'sequential', teamName: 'x', task: 'do', teamTurnId: 'tt', memberIndex: 0, carry: '', askingBot: 'ben', question: 'Color?', options: ['Blue', 'Red'], askedAt: 1 };
  async function threaded() {
    const base = setup();
    const chat = base.manager.create({ workspaceName: 'main' });
    const send = (text: string, taskId?: string, ids?: { userMessageId: string; assistantMessageId: string }) =>
      base.gateway.sendToChat(chat.id, text, () => {}, undefined, undefined, taskId ? { taskId } : undefined, ids);
    await send('MAIN', undefined, { userMessageId: 'u1', assistantMessageId: 'a1' });
    const { threadId } = await base.gateway.createChatThread(chat.id, 'a1', 'Side');
    return { ...base, chat, send, threadId };
  }

  it('answers a team paused in a thread only from that thread', async () => {
    const { gateway, manager, chat, send, threadId, calls } = await threaded();
    const resume = vi.fn(async () => 'resumed');
    Object.assign(gateway, { resumeTeamFromAnswer: resume });
    manager.setPendingTeam(chat.id, { ...pause, taskId: threadId } as any, threadId);
    // The main chat, and every channel linked to it, carries on as usual.
    expect(manager.get(chat.id)!.pendingTeam).toBeUndefined();
    await send('1');
    expect(resume).not.toHaveBeenCalled();
    expect(calls.at(-1)!.prompt).toContain('1');
    expect(chat.messages.at(-1)!.taskId).toBeUndefined();
    expect(chat.tasks![0].pendingTeam).toBeTruthy();
    // The thread's own reply is the answer, and ends the pause.
    await send('2', threadId);
    expect(resume).toHaveBeenCalledOnce();
    expect((resume.mock.calls as any[])[0][3]).toBe('Red');
    expect(chat.tasks![0].pendingTeam).toBeUndefined();
  });

  it('leaves a team paused in the main chat alone when a thread is used', async () => {
    const { gateway, manager, chat, send, threadId } = await threaded();
    const resume = vi.fn(async () => 'resumed');
    Object.assign(gateway, { resumeTeamFromAnswer: resume });
    manager.setPendingTeam(chat.id, { ...pause } as any);
    await send('SIDE', threadId);
    expect(resume).not.toHaveBeenCalled();
    expect(chat.pendingTeam).toBeTruthy();
  });

  it('ties a pause to the turn that asked, not to the newest message', async () => {
    const { gateway, manager, chat, threadId, run } = await threaded();
    run.mockImplementationOnce(async () => {
      // A thread is written in while the main turn still works.
      manager.appendMessage(chat.id, { id: 'side', role: 'user', content: 'side', timestamp: 2, taskId: threadId });
      (gateway as any).persistPendingTeam(chat.id, { ...pause });
      return { success: true, output: 'ok', sessionId: 's' };
    });
    await gateway.sendToChat(chat.id, 'MAIN 2', () => {});
    expect(chat.pendingTeam).toBeTruthy();
    expect(chat.pendingTeam!.taskId).toBeUndefined();
    expect(chat.tasks![0].pendingTeam).toBeUndefined();
  });

  it('deletes a thread with a paused team without breaking the main chat', async () => {
    const { gateway, manager, chat, send, threadId } = await threaded();
    manager.setPendingTeam(chat.id, { ...pause, taskId: threadId } as any, threadId);
    await gateway.deleteChatThread(chat.id, threadId);
    await send('STILL WORKS');
    expect(chat.messages.at(-1)).toMatchObject({ role: 'assistant' });
    expect(chat.messages.at(-1)!.failed).toBeUndefined();
    expect((gateway as any).chatSemaphore.running).toBe(0);
  });

  it('keeps a thread\'s choices away from number replies in the main chat', async () => {
    const { manager, chat, send, threadId, run } = await threaded();
    manager.setLastAskedOptions(chat.id, 'a1', ['Main A', 'Main B']);
    run.mockResolvedValueOnce({ success: true, output: '[ASK_USER:choice]: Pick | Side A | Side B', sessionId: 's' } as any);
    await send('SIDE', threadId);
    expect(chat.messages.at(-1)!.choices).toEqual(['Side A', 'Side B']);
    expect(chat.lastAskedOptions?.options).toEqual(['Main A', 'Main B']);
  });

  it('still answers a skill suggestion in a chat that has a thread', async () => {
    const { gateway, manager, chat, send, threadId, calls } = await threaded();
    const rejectSuggestion = vi.fn();
    Object.assign(gateway, { resolveSkillStore: async () => ({ rejectSuggestion }) });
    manager.setPendingSkillSuggestion(chat.id, { name: 'my-skill', description: 'd' } as any);
    await send('no', threadId);
    expect(rejectSuggestion).not.toHaveBeenCalled();
    const before = calls.length;
    await send('no');
    expect(rejectSuggestion).toHaveBeenCalledOnce();
    expect(calls).toHaveLength(before);
  });

  it('runs a thread on the chat\'s model when the Threads model does not fit its agent', async () => {
    const { gateway, manager, chat, send, threadId, calls } = await threaded();
    manager.updateAgentModel(chat.id, 'codex', 'gpt');
    Object.assign(gateway, { config: { threads: { model: 'haiku' } }, configManager: { getSkillsConfig: () => undefined, getTeams: () => ({}), getForceWorktree: () => false,
      getModel: (model: string) => ({ model, apiType: model === 'haiku' ? 'anthropic' : 'openai' }) } });
    await send('SIDE', threadId);
    expect(calls.at(-1)!.model).toMatchObject({ model: 'gpt' });
  });

  it('gives Quick Question and the status brief the main chat only', async () => {
    const { gateway, chat, send, threadId, calls } = await threaded();
    await send('THREAD SECRET', threadId);
    Object.assign(gateway, { qqAborts: new Map() });
    await gateway.runQuickQuestion(chat.id, 'What?', [], () => {});
    expect(calls.at(-1)!.prompt).toContain('MAIN');
    expect(calls.at(-1)!.prompt).not.toContain('THREAD SECRET');
    const read = vi.fn((_id: string, get: () => Chat | undefined) => Promise.resolve(get()));
    Object.assign(gateway, { isAideConfigured: () => true, getAideAgentAndModel: () => ({}), taskBriefCache: { get: read } });
    const seen = await gateway.generateTaskBrief(chat.id) as unknown as Chat;
    expect(seen.messages.map(m => m.content)).not.toContain('THREAD SECRET');
  });

  it('sends nothing live after a stopped turn, however late a killed command reports', async () => {
    const { gateway, chat, run } = await threaded();
    let late!: () => void;
    run.mockImplementationOnce(async (_agent: string, request: AgentRequest) => {
      request.onStatus?.(JSON.stringify({ type: 'tool_start', tool: 'Bash', message: 'sleep', input: { command: 'sleep 60' } }) as any);
      late = () => request.onStatus?.(JSON.stringify({ type: 'tool_end', tool: 'Bash', message: 'failed' }) as any);
      gateway.stopChat(chat.id);
      return { success: false, output: '', sessionId: 's' };
    });
    const events: string[] = [];
    await gateway.sendToChat(chat.id, 'long job', event => events.push(event.type));
    expect(events).toContain('tool_start');
    expect(events.at(-1)).toBe('stopped');
    late();
    await new Promise(resolve => setTimeout(resolve, 200));
    expect(events.at(-1)).toBe('stopped');
  });

  it('says on every ending which team waits in that conversation', async () => {
    const { gateway, manager, chat, threadId } = await threaded();
    const ends: any[] = [];
    const listen = (event: any) => { if (['done', 'stopped', 'error'].includes(event.type)) ends.push(event); };
    Object.assign(gateway, { resumeTeamFromAnswer: async () => { (gateway as any).persistPendingTeam(chat.id, { ...pause, question: 'Size?' }); return 'asked'; } });
    manager.setPendingTeam(chat.id, { ...pause, taskId: threadId } as any, threadId);
    await gateway.sendToChat(chat.id, 'MAIN 2', listen);
    expect(ends.at(-1).pendingTeam).toBeNull();
    await gateway.sendToChat(chat.id, 'Red', listen, undefined, undefined, { taskId: threadId });
    expect(ends.at(-1)).toMatchObject({ threadId, pendingTeam: { question: 'Size?' } });
  });

  it('asks Quick Question about older tasks too, but never about a thread', async () => {
    const { gateway, manager, chat, calls } = await threaded();
    const topic = manager.createTask(chat.id, 'Website').tasks!.at(-1)!.id;
    manager.appendMessage(chat.id, { id: 'w', role: 'user', content: 'OLD TASK TEXT', timestamp: 3, taskId: topic });
    manager.appendMessage(chat.id, { id: 's', role: 'user', content: 'THREAD SECRET', timestamp: 4, taskId: chat.tasks![0].id });
    Object.assign(gateway, { qqAborts: new Map() });
    await gateway.runQuickQuestion(chat.id, 'What?', [], () => {});
    expect(calls.at(-1)!.prompt).toContain('MAIN');
    expect(calls.at(-1)!.prompt).toContain('OLD TASK TEXT');
    expect(calls.at(-1)!.prompt).not.toContain('THREAD SECRET');
  });

  it('runs a roundtable in a thread and one in the main chat without sharing notes or endings', async () => {
    const { root, gateway, bots, chat, threadId, run } = await threaded();
    for (const name of ['alice', 'ben']) await bots.saveBot(name, { role: name, soul: 's', instructions: 'i' }, { tools: [] });
    const settings = { maxDurationMs: 60_000, idleTimeoutMs: 60_000, advisorPollMs: 60_000 };
    const duo = { members: ['alice', 'ben'], dispatch: 'roundtable', roundtable: settings };
    Object.assign((gateway as any).workspaceManager, { getTeam: () => duo });
    Object.assign(gateway, {
      activeParallelRuns: new Map(),
      getAdvisorAgentAndModel: () => ({ agent: 'codex' }),
      configManager: { getSkillsConfig: () => undefined, getForceWorktree: () => false, getTeams: () => ({ duo }) },
      wrapPromptWithMemory: async (prompt: string) => prompt,
      resolveBotExecution: () => ({ agent: 'codex' }),
    });
    // Bots that keep working until they are stopped.
    const prompts: string[] = [];
    run.mockImplementation((_agent: string, request: AgentRequest) => {
      prompts.push(request.prompt);
      return new Promise(resolve => {
        const end = () => resolve({ success: false, output: '', error: 'stopped' } as any);
        if (request.signal?.aborted) end(); else request.signal?.addEventListener('abort', end);
      });
    });
    const started = (n: number) => vi.waitFor(() => expect(prompts).toHaveLength(n), { timeout: 5000 });
    const main = gateway.sendToChat(chat.id, '@team:duo MAIN TOPIC', () => {});
    await started(2);
    const side = gateway.sendToChat(chat.id, '@team:duo SIDE TOPIC', () => {}, undefined, undefined, { taskId: threadId });
    await started(4);
    const dir = (...parts: string[]) => path.join(root, 'main', 'chats', chat.id, ...parts, 'discussion');
    const read = (...parts: string[]) => fs.readFileSync(path.join(...parts), 'utf8');
    expect(read(dir(), 'topic.md')).toContain('MAIN TOPIC');
    expect(read(dir(), 'topic.md')).not.toContain('SIDE TOPIC');
    expect(read(dir('threads', threadId), 'topic.md')).toContain('SIDE TOPIC');
    // Each bot is pointed at its own conversation's files.
    expect(prompts.slice(0, 2).every(p => !p.includes(threadId))).toBe(true);
    expect(prompts.slice(2).every(p => p.includes(path.join('threads', threadId, 'discussion')))).toBe(true);
    // Ending the thread's leaves the main one running.
    gateway.stopChat(chat.id, threadId);
    await side;
    expect(read(dir('threads', threadId), 'control.md')).toContain('terminated');
    expect(read(dir(), 'control.md')).toContain('status: running');
    expect([...(gateway as any).activeParallelRuns.keys()]).toEqual([chat.id]);
    gateway.stopChat(chat.id);
    await main;
    // Deleting the thread takes its notes along and leaves the main ones.
    await gateway.deleteChatThread(chat.id, threadId);
    expect(fs.existsSync(dir('threads', threadId))).toBe(false);
    expect(fs.existsSync(dir())).toBe(true);
  });

  it('stops only the roundtable of the conversation Stop was pressed in', () => {
    const { gateway } = setup();
    const mainRun = { stop: vi.fn() }; const sideRun = { stop: vi.fn() };
    Object.assign(gateway, { activeParallelRuns: new Map([['c', mainRun], ['c#t1', sideRun]]) });
    expect(gateway.stopChat('c', 't1')).toBe(true);
    expect(sideRun.stop).toHaveBeenCalledOnce();
    expect(mainRun.stop).not.toHaveBeenCalled();
  });
});
