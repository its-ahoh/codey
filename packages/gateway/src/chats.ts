import * as fs from 'fs';
import * as path from 'path';
import { randomUUID } from 'crypto';
import { chatTaskContext, discussionChatId, isThreadTask, Chat, ChatCompaction, ChatMessage, ChatSelection, ChatRoute, ChannelKind, ChecklistItem, TaskBrief, ThinkingEffort } from '@codey/core';
import { Logger } from './logger';

const log = Logger.getInstance();

export interface CreateChatInput {
  workspaceName: string;
  botChat?: Chat['botChat'];
  selection?: ChatSelection;
  title?: string;
  /** 'automation' = hidden system chat (excluded from list() by default). */
  kind?: 'automation';
  /** Per-chat agent/model overrides, set at creation (used by automations). */
  agent?: Chat['agent'];
  model?: string;
  executionMode?: Chat['executionMode'];
}

/**
 * Async hook that produces a new ChatCompaction for `chat`. Called from
 * appendMessage when the unsummarized tail crosses the threshold. Implementor
 * (gateway) decides which messages to fold and runs the Aide. Returning null
 * signals "not enough new material yet" or "skip".
 */
export type CompactionRunner = (chat: Chat) => Promise<ChatCompaction | null>;

/** Append at least this many uncompacted messages before triggering. */
const COMPACTION_TRIGGER_UNSUMMARIZED = 80;

export class ChatManager {
  private cache = new Map<string, Chat>();
  private loaded = false;
  private compactionRunner?: CompactionRunner;
  private compactingChats = new Set<string>();
  /** chatId -> lines currently in that chat's transcript sidecar. */
  private transcriptLines = new Map<string, number>();

  constructor(private readonly workspacesRoot: string) {}

  /**
   * Wire the Aide-backed compaction job. The gateway calls this once at boot.
   * Without a runner, appendMessage just skips compaction entirely — safe
   * default for tests and tooling that don't need a live LLM.
   */
  setCompactionRunner(runner: CompactionRunner | undefined): void {
    this.compactionRunner = runner;
  }

  private chatsDir(workspaceName: string): string {
    return path.join(this.workspacesRoot, workspaceName, 'chats');
  }

  private chatFile(workspaceName: string, chatId: string): string {
    return path.join(this.chatsDir(workspaceName), `${chatId}.json`);
  }

  /**
   * Append-only transcript sidecar: one JSON object per line, one line per
   * message, line N == messages[N-1]. Written next to the chat's `.json` so a
   * catch-up prompt can hand an agent a stable `path:line` cursor instead of
   * inlining a large replay. The `.json` is rewritten wholesale on every
   * persist, so its line offsets are not stable; this file's are.
   */
  private transcriptFile(workspaceName: string, chatId: string): string {
    return path.join(this.chatsDir(workspaceName), `${chatId}.jsonl`);
  }

  /** Absolute transcript path for a chat, or undefined if the chat is gone.
   *  Resolved: `workspacesRoot` defaults to a relative './workspaces', and the
   *  agent runs with the workspace as cwd, not the gateway's. */
  transcriptPath(chatId: string): string | undefined {
    this.ensureLoaded();
    const chat = this.cache.get(chatId);
    if (!chat) return undefined;
    return path.resolve(this.transcriptFile(chat.workspaceName, chat.id));
  }

  /** Materialize only this task's history; line offsets match its filtered view. */
  taskTranscriptPath(chatId: string, taskId?: string): string | undefined {
    const chat = this.get(chatId);
    if (!chat) return undefined;
    const view = chatTaskContext(chat, taskId);
    const dir = path.join(this.chatsDir(chat.workspaceName), `${chat.id}.tasks`);
    fs.mkdirSync(dir, { recursive: true });
    // Use the validated task's array index, never a caller-controlled path segment.
    const index = taskId ? chat.tasks!.findIndex(t => t.id === taskId) : 'general';
    const file = path.resolve(dir, `${index}.jsonl`);
    fs.writeFileSync(`${file}.tmp`, view.messages.map(m => this.transcriptLine(m)).join('\n') + '\n', 'utf8');
    fs.renameSync(`${file}.tmp`, file);
    return file;
  }

  /** Lean projection — the fields a catching-up agent needs, nothing else.
   *  Tool calls and thinking are deliberately omitted: they dominate the byte
   *  count and add nothing to "what did I miss". */
  private transcriptLine(message: ChatMessage): string {
    return JSON.stringify({
      id: message.id,
      ...(message.taskId ? { taskId: message.taskId } : {}),
      role: message.role,
      timestamp: message.timestamp,
      ...(message.agent ? { agent: message.agent } : {}),
      ...(message.model ? { model: message.model } : {}),
      ...(message.bot ? { bot: message.bot } : {}),
      // Kept as a line so line N stays messages[N-1]; slices skip it.
      ...(message.failed ? { failed: true } : {}),
      ...(message.undone ? { undone: true } : {}),
      ...(message.authRequired ? { authRequired: message.authRequired } : {}),
      content: message.content,
    });
  }

  /** Rewrite the whole sidecar from the in-memory messages. Used to backfill
   *  chats that predate the sidecar and to repair it after a mid-list delete. */
  private rewriteTranscript(chat: Chat): void {
    const file = this.transcriptFile(chat.workspaceName, chat.id);
    try {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      const body = chat.messages.map(m => this.transcriptLine(m)).join('\n');
      const tmp = `${file}.tmp`;
      fs.writeFileSync(tmp, body ? `${body}\n` : '', 'utf8');
      fs.renameSync(tmp, file);
      this.transcriptLines.set(chat.id, chat.messages.length);
    } catch (err) {
      log.warn(`ChatManager: transcript rewrite failed for ${chat.id}: ${(err as Error).message}`);
      this.transcriptLines.delete(chat.id);
    }
  }

  /** Append the last message to the sidecar. Falls back to a full rewrite when
   *  our line count is unknown or has drifted (fresh process, missing file). */
  private appendTranscript(chat: Chat): void {
    const known = this.transcriptLines.get(chat.id);
    const file = this.transcriptFile(chat.workspaceName, chat.id);
    if (known !== chat.messages.length - 1 || !fs.existsSync(file)) {
      this.rewriteTranscript(chat);
      return;
    }
    const last = chat.messages[chat.messages.length - 1];
    if (!last) return;
    try {
      fs.appendFileSync(file, `${this.transcriptLine(last)}\n`, 'utf8');
      this.transcriptLines.set(chat.id, chat.messages.length);
    } catch (err) {
      log.warn(`ChatManager: transcript append failed for ${chat.id}: ${(err as Error).message}`);
      this.transcriptLines.delete(chat.id);
    }
  }

  private ensureLoaded(): void {
    if (this.loaded) return;
    this.loaded = true;
    if (!fs.existsSync(this.workspacesRoot)) return;
    const workspaces = fs.readdirSync(this.workspacesRoot, { withFileTypes: true })
      .filter(e => e.isDirectory())
      .map(e => e.name);
    for (const ws of workspaces) {
      const dir = this.chatsDir(ws);
      if (!fs.existsSync(dir)) continue;
      for (const file of fs.readdirSync(dir)) {
        if (!file.endsWith('.json')) continue;
        const full = path.join(dir, file);
        try {
          const raw = fs.readFileSync(full, 'utf8');
          const chat = JSON.parse(raw) as Chat;
          if (chat.id && chat.workspaceName) {
            // Heal titles persisted before the fallback banner was moved out of
            // the response text: such titles are just the leaked "[Fallback: …]"
            // line. Re-derive from the first user message and persist once.
            if (chat.title && /^\[Fallback:/.test(chat.title)) {
              const firstUser = chat.messages?.find(m => m.role === 'user');
              chat.title = firstUser ? deriveTitle(firstUser.content) : 'New Chat';
              this.cache.set(chat.id, chat);
              this.persist(chat);
            } else {
              this.cache.set(chat.id, chat);
            }
          }
        } catch (err) {
          log.warn(`ChatManager: skipped corrupt chat file ${full}: ${(err as Error).message}`);
        }
      }
    }
    this.reconcileExclusiveRoutes();
  }

  /**
   * Enforce the one-channel-one-chat invariant for routes already on disk.
   * Before addRoute became exclusive, the same (channel, channelUserId) could
   * end up attached to multiple chats — leaving stale ✈ icons in the UI.
   * Keep it on the most recently updated chat; strip from the rest.
   */
  private reconcileExclusiveRoutes(): void {
    const owner = new Map<string, Chat>();
    for (const chat of this.cache.values()) {
      if (!chat.routes?.length) continue;
      for (const r of chat.routes) {
        const key = `${r.channel}:${r.channelUserId}`;
        const incumbent = owner.get(key);
        if (!incumbent || chat.updatedAt > incumbent.updatedAt) owner.set(key, chat);
      }
    }
    for (const chat of this.cache.values()) {
      if (!chat.routes?.length) continue;
      const before = chat.routes.length;
      chat.routes = chat.routes.filter(r =>
        owner.get(`${r.channel}:${r.channelUserId}`)?.id === chat.id
      );
      if (chat.routes.length !== before) {
        this.persist(chat);
      }
    }
  }

  private persist(chat: Chat): void {
    const dir = this.chatsDir(chat.workspaceName);
    fs.mkdirSync(dir, { recursive: true });
    const file = this.chatFile(chat.workspaceName, chat.id);
    const tmp = `${file}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(chat, null, 2), 'utf8');
    fs.renameSync(tmp, file);
  }

  list(workspaceName?: string, opts?: { includeAutomation?: boolean }): Chat[] {
    this.ensureLoaded();
    const all = [...this.cache.values()]
      .filter(c => opts?.includeAutomation || c.kind !== 'automation');
    const filtered = workspaceName
      ? all.filter(c => c.workspaceName === workspaceName)
      : all;
    return filtered.sort((a, b) => b.updatedAt - a.updatedAt);
  }

  get(chatId: string): Chat | undefined {
    this.ensureLoaded();
    return this.cache.get(chatId);
  }

  /**
   * Re-read one chat's file from disk into the cache. Two Codey
   * processes can share one home (a dev build beside the installed app), and
   * each loads chats once, so the in-memory copy can be stale (missing a chat the
   * other process created, or missing its pendingTeam pause state). If the
   * chat is not cached, its file is looked up across all workspace dirs
   * (mirrors ensureLoaded's scan). If the file is gone, the cache entry is
   * evicted and undefined is returned. Safe to call any time: persist() is
   * synchronous (write + atomic rename), so this process never has a pending
   * unflushed change that a reload could clobber.
   */
  reload(chatId: string): Chat | undefined {
    this.ensureLoaded();
    const cached = this.cache.get(chatId);
    let candidates: string[];
    if (cached) {
      candidates = [this.chatFile(cached.workspaceName, chatId)];
    } else {
      let workspaces: string[] = [];
      try {
        workspaces = fs.readdirSync(this.workspacesRoot, { withFileTypes: true })
          .filter(e => e.isDirectory())
          .map(e => e.name);
      } catch { /* root gone — treat as no candidates */ }
      candidates = workspaces.map(ws => this.chatFile(ws, chatId));
    }
    for (const file of candidates) {
      try {
        const chat = JSON.parse(fs.readFileSync(file, 'utf8')) as Chat;
        if (chat.id === chatId && chat.workspaceName) {
          this.cache.set(chat.id, chat);
          return chat;
        }
      } catch { /* missing or unreadable — try next candidate */ }
    }
    this.cache.delete(chatId);
    return undefined;
  }

  create(input: CreateChatInput): Chat {
    this.ensureLoaded();
    const now = Date.now();
    const chat: Chat = {
      id: randomUUID(),
      title: input.title ?? 'New Chat',
      workspaceName: input.workspaceName,
      ...(input.botChat ? { botChat: input.botChat } : {}),
      selection: input.selection ?? { type: 'none' },
      messages: [],
      createdAt: now,
      updatedAt: now,
      ...(input.kind ? { kind: input.kind } : {}),
      ...(input.agent ? { agent: input.agent } : {}),
      ...(input.model ? { model: input.model } : {}),
      ...(input.executionMode ? { executionMode: input.executionMode } : {}),
    };
    this.cache.set(chat.id, chat);
    this.persist(chat);
    return chat;
  }

  createTask(chatId: string, title: string): Chat {
    const chat = this.requireChat(chatId);
    title = title.trim();
    if (!title || title.length > 120) throw new Error('Task title must contain 1 to 120 characters.');
    if (chat.selection.type === 'team' || chat.botChat?.kind === 'group' || chat.pendingTeam || chat.kind === 'automation') {
      throw new Error('Tasks are currently supported in direct chats only.');
    }
    if (chat.tasks?.some(t => t.title.toLowerCase() === title.toLowerCase())) {
      throw new Error('A task with this name already exists in this chat.');
    }
    const now = Date.now();
    (chat.tasks ??= []).push({ id: randomUUID(), title, createdAt: now, updatedAt: now });
    chat.updatedAt = now;
    this.persist(chat);
    return chat;
  }

  /**
   * Start a thread: a side conversation branched from one message. It is a
   * task with an anchor, so it gets a task's own transcript, CLI session and
   * compaction, and `chatTaskContext` adds the chat up to the anchor.
   */
  createThread(chatId: string, anchorMessageId: string, title: string): { chat: Chat; threadId: string } {
    const chat = this.requireChat(chatId);
    if (chat.selection.type === 'team' || chat.botChat?.kind === 'group' || chat.pendingTeam || chat.kind === 'automation') {
      throw new Error('Threads are currently supported in direct chats only.');
    }
    const anchor = chat.messages.find(m => m.id === anchorMessageId);
    if (!anchor) throw new Error('The message this thread starts from no longer exists.');
    if (isThreadTask(chat.tasks?.find(t => t.id === anchor.taskId))) {
      throw new Error('A thread cannot be started from inside another thread.');
    }
    // What the thread starts with is exactly its parent's view up to the
    // anchor, so a parent summary that ends at or before the anchor is the
    // thread's summary too. Without it a thread off a long chat would
    // re-summarize that whole history on its first message.
    const parent = chatTaskContext(chat, anchor.taskId);
    const inherited = parent.compaction && parent.compaction.summarizedUpTo <= parent.messages.indexOf(anchor) + 1
      ? { ...parent.compaction }
      : undefined;
    const now = Date.now();
    const threadId = randomUUID();
    (chat.tasks ??= []).push({
      id: threadId,
      title: title.trim().slice(0, 120) || 'Thread',
      anchorMessageId,
      createdAt: now,
      updatedAt: now,
      ...(inherited ? { compaction: inherited } : {}),
    });
    chat.updatedAt = now;
    this.persist(chat);
    return { chat, threadId };
  }

  renameThread(chatId: string, threadId: string, title: string): Chat {
    const chat = this.requireChat(chatId);
    const thread = chat.tasks?.find(t => t.id === threadId);
    if (!isThreadTask(thread)) throw new Error('Thread not found in this chat.');
    title = title.trim();
    if (!title || title.length > 120) throw new Error('Thread name must contain 1 to 120 characters.');
    thread!.title = title;
    this.persist(chat);
    return chat;
  }

  /**
   * Delete a thread with its messages and its CLI sessions. The main
   * conversation never saw the thread, so nothing there changes.
   */
  deleteThread(chatId: string, threadId: string): Chat {
    const chat = this.requireChat(chatId);
    if (!isThreadTask(chat.tasks?.find(t => t.id === threadId))) throw new Error('Thread not found in this chat.');
    const gone = new Set(chat.messages.filter(m => m.taskId === threadId).map(m => m.id));
    chat.messages = chat.messages.filter(m => !gone.has(m.id));
    // A team paused in the thread is stored on it, so it goes with it.
    chat.tasks = chat.tasks!.filter(t => t.id !== threadId);
    if (chat.tasks.length === 0) delete chat.tasks;
    // Session scopes start with the task id (see `chatSessionScope`).
    const ownsScope = (scopeKey?: string) => !!scopeKey && scopeKey.startsWith(`${JSON.stringify(threadId)},`, 1);
    if (chat.sessionAnchors) {
      chat.sessionAnchors = chat.sessionAnchors.filter(anchor => !ownsScope(anchor.scopeKey));
      if (chat.sessionAnchors.length === 0) delete chat.sessionAnchors;
    }
    if (chat.sessionAnchor && ownsScope(chat.sessionAnchor.scopeKey)) delete chat.sessionAnchor;
    if (chat.pendingRewind && gone.has(chat.pendingRewind.fromMessageId)) delete chat.pendingRewind;
    // Task transcripts are named by position in `tasks`, which just shifted.
    // They are rewritten on every use, so drop them all rather than leave
    // one behind under another thread's name.
    try { fs.rmSync(path.join(this.chatsDir(chat.workspaceName), `${chat.id}.tasks`), { recursive: true, force: true }); } catch { /* rebuilt on next use */ }
    try { fs.rmSync(path.join(this.chatsDir(chat.workspaceName), discussionChatId(chat.id, threadId)), { recursive: true, force: true }); } catch { /* leftovers of a finished discussion */ }
    chat.updatedAt = Date.now();
    this.persist(chat);
    this.rewriteTranscript(chat);
    return chat;
  }

  updateBotGroup(chatId: string, members: string[], active = false): Chat {
    const chat = this.requireChat(chatId);
    if (chat.botChat?.kind !== 'group') throw new Error('This conversation is not a Bot group.');
    if (active || chat.pendingTeam) {
      // Persist the next roster without invalidating the running task's sessions.
      const unchanged = chat.botChat.members.length === members.length
        && chat.botChat.members.every((name, i) => name === members[i]);
      if (unchanged) delete chat.botChat.pendingMembers;
      else chat.botChat.pendingMembers = [...members];
      chat.updatedAt = Date.now();
      this.persist(chat);
      return chat;
    }
    return this.replaceBotGroupMembers(chatId, members);
  }

  private replaceBotGroupMembers(chatId: string, members: string[]): Chat {
    const chat = this.requireChat(chatId);
    if (chat.botChat?.kind !== 'group') throw new Error('This conversation is not a Bot group.');
    delete chat.botChat.pendingMembers;
    const previous = chat.botChat.members;
    if (previous.length === members.length && previous.every((name, i) => name === members[i])) {
      this.persist(chat);
      return chat;
    }
    chat.botChat.members = members;
    chat.botChat.membershipRevision = (chat.botChat.membershipRevision ?? 0) + 1;
    delete chat.sessionAnchor;
    delete chat.sessionAnchors;
    const added = members.filter(name => !previous.includes(name));
    const removed = previous.filter(name => !members.includes(name));
    this.appendMessage(chatId, { id: randomUUID(), role: 'assistant', timestamp: Date.now(), isComplete: true,
      content: `Group membership updated.${added.length ? ` Added: ${added.join(', ')}.` : ''}${removed.length ? ` Removed: ${removed.join(', ')}.` : ''}` });
    return chat;
  }

  applyPendingBotGroupMembers(chatId: string): Chat {
    const chat = this.requireChat(chatId);
    const members = chat.botChat?.pendingMembers;
    if (!members) return chat;
    return this.replaceBotGroupMembers(chatId, members);
  }

  renameBot(oldName: string, newName: string): void {
    this.ensureLoaded();
    for (const chat of this.cache.values()) {
      if (!chat.botChat || ![...chat.botChat.members, ...(chat.botChat.pendingMembers ?? [])].some(n => n.toLowerCase() === oldName.toLowerCase())) continue;
      chat.botChat.pendingMembers = chat.botChat.pendingMembers?.map(n => n.toLowerCase() === oldName.toLowerCase() ? newName : n);
      chat.botChat.members = chat.botChat.members.map(n => n.toLowerCase() === oldName.toLowerCase() ? newName : n);
      if (chat.botChat.kind === 'direct') {
        chat.selection = { type: 'bot', name: newName };
        chat.title = newName;
      }
      delete chat.sessionAnchor;
      delete chat.sessionAnchors;
      this.persist(chat);
    }
  }

  rename(chatId: string, title: string, manual = true): Chat {
    const chat = this.requireChat(chatId);
    chat.title = title;
    chat.titleIsManual = manual;
    chat.updatedAt = Date.now();
    this.persist(chat);
    return chat;
  }

  updateSelection(chatId: string, selection: ChatSelection): Chat {
    const chat = this.requireChat(chatId);
    if (chat.tasks?.length && selection.type === 'team') {
      throw new Error('Open a separate group chat for this team. This chat contains independent direct-chat tasks.');
    }
    if (chat.botChat && (selection.type !== chat.selection.type || selection.name !== chat.selection.name)) {
      throw new Error('Use the Bot roster to open another Bot conversation.');
    }
    const changedKind = chat.selection.type !== selection.type
      || (chat.selection.type === selection.type && (chat.selection as { name?: string }).name !== (selection as { name?: string }).name);
    chat.selection = selection;
    if (changedKind) {
      delete chat.sessionAnchor;
      delete chat.sessionAnchors;
    }
    chat.updatedAt = Date.now();
    this.persist(chat);
    return chat;
  }

  /** Find the warm CLI session belonging to an agent, regardless of model. */
  getSessionAnchor(
    chatId: string,
    agent: NonNullable<Chat['sessionAnchor']>['agent'],
    scopeKey?: string,
  ): NonNullable<Chat['sessionAnchor']> | undefined {
    const chat = this.get(chatId);
    if (!chat) return undefined;

    // Lazily migrate the pre-pool anchor before selecting an identity. Under
    // the old single-anchor design it always represented the agent that had
    // processed the current transcript tail, so the last persisted message is
    // a safe initial sync cursor. This migration runs before a newly selected
    // agent appends its first user turn.
    if (chat.sessionAnchor) {
      const legacy = {
        ...chat.sessionAnchor,
        syncedThroughMessageId: chat.sessionAnchor.syncedThroughMessageId
          ?? chat.messages[chat.messages.length - 1]?.id,
      };
      const pooled = [...(chat.sessionAnchors ?? [])]
        .filter(item => item.agent !== legacy.agent || item.scopeKey !== legacy.scopeKey)
        .concat(legacy);
      chat.sessionAnchors = pooled;
      delete chat.sessionAnchor;
      this.persist(chat);
    }

    // Older pool data may contain one entry per model. Array order reflects
    // replacement order, so the final matching entry is the agent's current
    // session. Compact it lazily to keep future reads unambiguous.
    const matches = chat.sessionAnchors?.filter(anchor => anchor.agent === agent && anchor.scopeKey === scopeKey) ?? [];
    const current = matches[matches.length - 1];
    if (current && matches.length > 1) {
      chat.sessionAnchors = chat.sessionAnchors!
        .filter(anchor => anchor.agent !== agent || anchor.scopeKey !== scopeKey)
        .concat(current);
      this.persist(chat);
    }
    return current;
  }

  /** Persist or advance the warm CLI session for one agent. */
  setSessionAnchor(chatId: string, anchor: NonNullable<Chat['sessionAnchor']>): void {
    const chat = this.cache.get(chatId);
    if (!chat) return;
    const migrated = [...(chat.sessionAnchors ?? [])];
    if (chat.sessionAnchor && !migrated.some(item =>
      item.agent === chat.sessionAnchor!.agent && item.scopeKey === chat.sessionAnchor!.scopeKey
    )) {
      migrated.push(chat.sessionAnchor);
    }
    // A stopped or failed turn this session ran stays in the session after
    // the next good turn, so its marker must outlive that save.
    const previous = migrated.find(item => item.agent === anchor.agent && item.scopeKey === anchor.scopeKey);
    const kept = previous?.strayAt !== undefined && anchor.strayAt === undefined && previous.sessionId === anchor.sessionId
      ? { ...anchor, strayAt: previous.strayAt }
      : anchor;
    chat.sessionAnchors = migrated
      .filter(item => item.agent !== anchor.agent || item.scopeKey !== anchor.scopeKey)
      .concat(kept);
    delete chat.sessionAnchor;
    chat.updatedAt = Date.now();
    this.persist(chat);
  }

  /**
   * Notes that the session ran a turn no message records (stopped or failed
   * at `at`). An undo then knows it cannot count that session's turns from
   * the chat alone.
   */
  markSessionStray(chatId: string, sessionId: string, at: number): void {
    const chat = this.cache.get(chatId);
    if (!chat) return;
    let changed = false;
    for (const anchor of [...(chat.sessionAnchors ?? []), ...(chat.sessionAnchor ? [chat.sessionAnchor] : [])]) {
      if (anchor.sessionId !== sessionId) continue;
      anchor.strayAt = at;
      changed = true;
    }
    if (changed) this.persist(chat);
  }

  /** Drop one agent's session in one conversation, or every session when no
   *  agent is given. No `scopeKey` is a scope of its own: the main conversation
   *  of a chat without older tasks. A thread's session is not touched by it. */
  clearSessionAnchor(
    chatId: string,
    agent?: NonNullable<Chat['sessionAnchor']>['agent'],
    scopeKey?: string,
  ): void {
    const chat = this.cache.get(chatId);
    if (!chat) return;
    if (agent === undefined) {
      if (!chat.sessionAnchor && !chat.sessionAnchors?.length) return;
      delete chat.sessionAnchor;
      delete chat.sessionAnchors;
    } else {
      chat.sessionAnchors = chat.sessionAnchors?.filter(item => item.agent !== agent || item.scopeKey !== scopeKey);
      if (!chat.sessionAnchors?.length) delete chat.sessionAnchors;
      if (chat.sessionAnchor?.agent === agent && chat.sessionAnchor.scopeKey === scopeKey) delete chat.sessionAnchor;
    }
    chat.updatedAt = Date.now();
    this.persist(chat);
  }

  /**
   * Set or clear the per-chat agent/model override. Pass `undefined` (or null
   * via JSON) to clear a field and fall back to the gateway default.
   */
  updateAgentModel(chatId: string, agent?: Chat['agent'] | null, model?: string | null): Chat {
    const chat = this.requireChat(chatId);
    if (agent === null || agent === undefined) delete chat.agent;
    else chat.agent = agent;
    if (model === null || model === undefined || model === '') delete chat.model;
    else chat.model = model;
    // Keep every agent session. A model change continues the same session;
    // switching back to another agent resumes that agent's own anchor and
    // incrementally synchronizes only the messages it has missed.
    chat.updatedAt = Date.now();
    this.persist(chat);
    return chat;
  }

  /**
   * Set or clear the per-chat reasoning-effort override. Pass null/undefined to
   * clear and fall back to the global defaults.
   *
   * Deliberately separate from updateAgentModel: that setter's session-anchor
   * behavior is tied to agent identity, and changing effort must NOT
   * rotate the session — raising effort and continuing the same thread is the
   * primary use case, and rotating would drop the conversation context.
   */
  updateEffort(chatId: string, effort?: ThinkingEffort | null): Chat {
    const chat = this.requireChat(chatId);
    if (effort === null || effort === undefined) delete chat.effort;
    else chat.effort = effort;
    chat.updatedAt = Date.now();
    this.persist(chat);
    return chat;
  }

  /** Set or clear the per-chat context-panel preference. Pass null to clear
   *  (returns to "undecided" so auto-open logic applies again). */
  updateContextPanelOpen(chatId: string, open: boolean | null): Chat {
    const chat = this.requireChat(chatId);
    if (open === null) delete chat.contextPanelOpen;
    else chat.contextPanelOpen = open;
    chat.updatedAt = Date.now();
    this.persist(chat);
    return chat;
  }

  /** Set or clear the per-chat solo-advisor toggle. */
  setSoloAdvisor(chatId: string, enabled: boolean): Chat {
    const chat = this.requireChat(chatId);
    if (enabled) chat.soloAdvisor = true;
    else delete chat.soloAdvisor;
    chat.updatedAt = Date.now();
    this.persist(chat);
    return chat;
  }

  /** Set or clear the per-chat working-directory override (worktree binding).
   *  Pass null/undefined/'' to clear and fall back to the workspace dir. */
  setWorkingDirOverride(chatId: string, dir: string | null): Chat {
    const chat = this.requireChat(chatId);
    const previousWorkingDir = chat.workingDirOverride;
    if (dir === null || dir === undefined || dir === '') delete chat.workingDirOverride;
    else chat.workingDirOverride = dir;
    if (previousWorkingDir !== chat.workingDirOverride) {
      delete chat.sessionAnchor;
      delete chat.sessionAnchors;
    }
    chat.updatedAt = Date.now();
    this.persist(chat);
    return chat;
  }

  /** Select a registered user-managed worktree without claiming ownership of
   * it. A chat-owned worktree, if any, remains available to switch back to. */
  setExternalWorkingDir(chatId: string, dir: string): Chat {
    const chat = this.requireChat(chatId);
    const previousWorkingDir = chat.workingDirOverride;
    chat.executionMode = 'shared-checkout';
    chat.workingDirOverride = dir;
    if (previousWorkingDir !== dir) {
      delete chat.sessionAnchor;
      delete chat.sessionAnchors;
    }
    chat.updatedAt = Date.now();
    this.persist(chat);
    return chat;
  }

  setChatWorkspace(chatId: string, workspace: NonNullable<Chat['chatWorkspace']>): Chat {
    const chat = this.requireChat(chatId);
    const workingDirChanged = chat.workingDirOverride !== workspace.workingDir;
    chat.executionMode = 'isolated-worktree';
    chat.chatWorkspace = workspace;
    // Keep the legacy override populated while execution surfaces migrate to
    // the explicit chatWorkspace model.
    chat.workingDirOverride = workspace.workingDir;
    if (workingDirChanged) {
      delete chat.sessionAnchor;
      delete chat.sessionAnchors;
    }
    chat.updatedAt = Date.now();
    this.persist(chat);
    return chat;
  }

  /** Drop a chat's worktree binding and fall back to the shared checkout. The
   *  caller owns the checkout itself — this only forgets it, which is what a
   *  disposable (per-run) worktree needs once it has been removed. */
  clearChatWorkspace(chatId: string): Chat {
    const chat = this.requireChat(chatId);
    const previousWorkingDir = chat.workingDirOverride;
    chat.executionMode = 'shared-checkout';
    delete chat.chatWorkspace;
    delete chat.workingDirOverride;
    if (previousWorkingDir !== undefined) {
      delete chat.sessionAnchor;
      delete chat.sessionAnchors;
    }
    chat.updatedAt = Date.now();
    this.persist(chat);
    return chat;
  }

  setExecutionMode(chatId: string, mode: NonNullable<Chat['executionMode']>): Chat {
    const chat = this.requireChat(chatId);
    const previousWorkingDir = chat.workingDirOverride;
    chat.executionMode = mode;
    if (mode === 'shared-checkout') delete chat.workingDirOverride;
    else if (chat.chatWorkspace) chat.workingDirOverride = chat.chatWorkspace.workingDir;
    if (previousWorkingDir !== chat.workingDirOverride) {
      delete chat.sessionAnchor;
      delete chat.sessionAnchors;
    }
    this.persist(chat);
    return chat;
  }

  /** Persist PR delivery metadata without reordering the conversation. */
  setPullRequest(chatId: string, pullRequest: NonNullable<Chat['pullRequest']>): Chat {
    const chat = this.requireChat(chatId);
    chat.pullRequest = pullRequest;
    this.persist(chat);
    return chat;
  }

  /** Set lastAskedOptions on a non-team chat (the question message id + options). */
  setLastAskedOptions(chatId: string, messageId: string, options: string[]): void {
    const chat = this.cache.get(chatId);
    if (!chat) return;
    chat.lastAskedOptions = { messageId, options };
    chat.updatedAt = Date.now();
    this.persist(chat);
  }

  /** Cache the on-demand Task HUD brief. Does NOT bump updatedAt so that
   *  staleness can be detected via `chat.updatedAt > taskBrief.generatedAt`. */
  setTaskBrief(chatId: string, brief: TaskBrief): void {
    const chat = this.cache.get(chatId);
    if (!chat) return;
    chat.taskBrief = brief;
    this.persist(chat);
  }

  /** Store the agent's current task list. Like setTaskBrief this leaves
   *  updatedAt alone — the chat list is ordered by real conversation activity,
   *  and an agent revising its own plan is not that. */
  setChecklist(chatId: string, items: ChecklistItem[]): void {
    const chat = this.cache.get(chatId);
    if (!chat) return;
    chat.checklist = items;
    this.persist(chat);
  }

  setPendingRewind(chatId: string, rewind: NonNullable<Chat['pendingRewind']> | null): void {
    const chat = this.cache.get(chatId);
    if (!chat) return;
    if (rewind) chat.pendingRewind = rewind;
    else delete chat.pendingRewind;
    this.persist(chat);
  }

  setStrayTurnFiles(chatId: string, files: NonNullable<Chat['strayTurnFiles']> | null): void {
    const chat = this.cache.get(chatId);
    if (!chat) return;
    if (files && files.length) chat.strayTurnFiles = files;
    else if (chat.strayTurnFiles) delete chat.strayTurnFiles;
    else return;
    this.persist(chat);
  }

  /** Drop the list so a new turn starts without inheriting the last one. */
  clearChecklist(chatId: string): void {
    const chat = this.cache.get(chatId);
    if (!chat || !chat.checklist) return;
    delete chat.checklist;
    this.persist(chat);
  }

  /** Clear lastAskedOptions when the user sends any reply. */
  clearLastAskedOptions(chatId: string): void {
    const chat = this.cache.get(chatId);
    if (!chat || !chat.lastAskedOptions) return;
    delete chat.lastAskedOptions;
    chat.updatedAt = Date.now();
    this.persist(chat);
  }

  /** Set or clear the paused team of a chat's main conversation, or of one
   *  thread. Pass null to clear. */
  setPendingTeam(chatId: string, pending: NonNullable<Chat['pendingTeam']> | null, threadId?: string): Chat {
    this.ensureLoaded();
    const chat = this.cache.get(chatId);
    if (!chat) throw new Error(`Chat not found: ${chatId}`);
    const thread = threadId ? chat.tasks?.find(t => t.id === threadId) : undefined;
    if (threadId && !isThreadTask(thread)) throw new Error('Thread not found in this chat.');
    const owner = thread ?? chat;
    if (pending) owner.pendingTeam = pending;
    else delete owner.pendingTeam;
    chat.updatedAt = Date.now();
    this.persist(chat);
    return chat;
  }

  /** Set or clear the pending skill suggestion for a chat. Pass null to clear. */
  setPendingSkillSuggestion(
    chatId: string,
    pending: NonNullable<Chat['pendingSkillSuggestion']> | null,
  ): void {
    this.ensureLoaded();
    const chat = this.cache.get(chatId);
    if (!chat) return;
    if (pending) chat.pendingSkillSuggestion = pending;
    else delete chat.pendingSkillSuggestion;
    chat.updatedAt = Date.now();
    this.persist(chat);
  }

  delete(chatId: string): void {
    const chat = this.cache.get(chatId);
    if (!chat) return;
    const file = this.chatFile(chat.workspaceName, chat.id);
    if (fs.existsSync(file)) fs.unlinkSync(file);
    const transcript = this.transcriptFile(chat.workspaceName, chat.id);
    if (fs.existsSync(transcript)) fs.unlinkSync(transcript);
    fs.rmSync(path.join(this.chatsDir(chat.workspaceName), `${chat.id}.tasks`), { recursive: true, force: true });
    this.transcriptLines.delete(chatId);
    const chatDir = path.join(this.workspacesRoot, chat.workspaceName, 'chats', chatId);
    if (fs.existsSync(chatDir)) {
      fs.rmSync(chatDir, { recursive: true, force: true });
    }
    this.cache.delete(chatId);
  }

  /**
   * Remove a message by id and persist. Used when a turn is aborted and we
   * want to roll the conversation back so the user can re-edit the prompt.
   */
  removeMessage(chatId: string, messageId: string): Chat | undefined {
    const chat = this.cache.get(chatId);
    if (!chat) return undefined;
    const idx = chat.messages.findIndex(m => m.id === messageId);
    if (idx < 0) return chat;
    chat.messages.splice(idx, 1);
    chat.updatedAt = Date.now();
    this.persist(chat);
    // A mid-list removal breaks the append-only invariant — rebuild the sidecar.
    this.rewriteTranscript(chat);
    return chat;
  }

  /** Append a message and persist. Called at message completion. */
  appendMessage(chatId: string, message: ChatMessage): Chat {
    const chat = this.requireChat(chatId);
    if (message.taskId && !chat.tasks?.some(t => t.id === message.taskId)) throw new Error('Task not found in this chat.');
    chat.messages.push(message);
    const task = chat.tasks?.find(t => t.id === message.taskId);
    if (task) task.updatedAt = Date.now();
    chat.updatedAt = Date.now();
    // Automation chats keep their authoritative "Automation: <name>" title.
    if (chat.messages.length === 1 && message.role === 'user' && chat.kind !== 'automation' && !chat.botChat && !chat.titleIsManual) {
      chat.title = deriveTitle(message.content);
    }
    this.persist(chat);
    this.appendTranscript(chat);
    this.maybeScheduleCompaction(chat, message.taskId);
    return chat;
  }

  /** Shallow-merge a patch into an existing message and persist. No-op if the
   *  message id is not found. Used by team runs to fill a bot's stub on
   *  completion. Does NOT trigger compaction (that fires on appendMessage). */
  updateMessage(chatId: string, messageId: string, patch: Partial<ChatMessage>): Chat {
    const chat = this.requireChat(chatId);
    const idx = chat.messages.findIndex(m => m.id === messageId);
    if (idx < 0) return chat;
    chat.messages[idx] = { ...chat.messages[idx], ...patch };
    chat.updatedAt = Date.now();
    this.persist(chat);
    // Team stubs are appended empty and filled here, so the sidecar's copy of
    // this line is stale whenever the patch carries new content or identity.
    if (patch.content !== undefined || patch.agent !== undefined || patch.model !== undefined || 'undone' in patch) {
      this.rewriteTranscript(chat);
    }
    return chat;
  }

  /**
   * `updateMessage` for many messages at once: every patch is merged, then
   * the chat is written to disk a single time. An undo touches every message
   * from its turn on; one write per message would rewrite the whole chat file
   * (and the transcript) that many times. Unknown ids are skipped.
   */
  updateMessages(chatId: string, patches: Array<{ id: string; patch: Partial<ChatMessage> }>): Chat {
    const chat = this.requireChat(chatId);
    const index = new Map(chat.messages.map((m, i) => [m.id, i]));
    let changed = false;
    let transcript = false;
    for (const { id, patch } of patches) {
      const idx = index.get(id);
      if (idx === undefined) continue;
      chat.messages[idx] = { ...chat.messages[idx], ...patch };
      changed = true;
      if (patch.content !== undefined || patch.agent !== undefined || patch.model !== undefined || 'undone' in patch) transcript = true;
    }
    if (!changed) return chat;
    chat.updatedAt = Date.now();
    this.persist(chat);
    if (transcript) this.rewriteTranscript(chat);
    return chat;
  }

  /**
   * Kick off a background compaction job if the unsummarized tail has grown
   * past the threshold and one isn't already running for this chat. Errors
   * are logged and swallowed — compaction is best-effort and never blocks a
   * user-visible turn. The next turn after success picks up the new summary
   * via `buildChatBootstrapPrompt`.
   */
  private maybeScheduleCompaction(source: Chat, taskId?: string): void {
    if (!this.compactionRunner) return;
    const chat = chatTaskContext(source, taskId);
    const key = `${chat.id}:${taskId ?? 'general'}`;
    const snapshot = { ...chat, messages: [...chat.messages] };
    const already = chat.compaction?.summarizedUpTo ?? 0;
    const unsummarized = chat.messages.length - already;
    if (unsummarized < COMPACTION_TRIGGER_UNSUMMARIZED) return;
    if (this.compactingChats.has(key)) return;
    this.compactingChats.add(key);
    // Run in a microtask so the caller (turn completion) returns immediately.
    queueMicrotask(async () => {
      try {
        const next = await this.compactionRunner!(snapshot);
        if (next) {
          const current = this.cache.get(chat.id);
          if (current) {
            // Do not apply a summary if a message was removed/reordered while it ran.
            const messages = chatTaskContext(current, taskId).messages;
            if (!snapshot.messages.every((m, i) => messages[i]?.id === m.id)) return;
            const task = current.tasks?.find(t => t.id === taskId);
            if (taskId && !task) return;
            if (task) task.compaction = next;
            else current.compaction = next;
            this.persist(current);
          }
        }
      } catch (err) {
        log.warn(`ChatManager: compaction failed for ${chat.id}: ${(err as Error).message}`);
      } finally {
        this.compactingChats.delete(key);
      }
    });
  }

  /**
   * Update the `workspaceName` field on every chat that referenced `oldName`
   * after the workspace folder has been renamed on disk. The chat files
   * themselves move with the folder; this just rewrites the in-memory cache
   * and re-persists each chat under its new path.
   */
  cascadeRenameWorkspace(oldName: string, newName: string): void {
    this.ensureLoaded();
    for (const chat of this.cache.values()) {
      if (chat.workspaceName !== oldName) continue;
      chat.workspaceName = newName;
      this.persist(chat);
    }
  }

  /** Remove all chat files for a deleted workspace. */
  cascadeDeleteWorkspace(workspaceName: string): void {
    this.ensureLoaded();
    for (const [id, chat] of [...this.cache]) {
      if (chat.workspaceName === workspaceName) this.cache.delete(id);
    }
    const dir = this.chatsDir(workspaceName);
    if (fs.existsSync(dir)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }

  addRoute(chatId: string, route: ChatRoute): Chat {
    this.ensureLoaded();
    const chat = this.requireChat(chatId);
    // A given (channel, channelUserId) is exclusive: one channel-user maps to
    // one chat at a time. Strip the route from every other chat first so the
    // UI doesn't end up showing two chats as "linked" to the same Telegram /
    // Discord / iMessage user.
    for (const other of this.cache.values()) {
      if (other.id === chatId || !other.routes?.length) continue;
      const before = other.routes.length;
      other.routes = other.routes.filter(r =>
        !(r.channel === route.channel && r.channelUserId === route.channelUserId)
      );
      if (other.routes.length !== before) {
        other.updatedAt = Date.now();
        this.persist(other);
      }
    }
    chat.routes ??= [];
    const exists = chat.routes.some(r =>
      r.channel === route.channel &&
      r.channelUserId === route.channelUserId
    );
    if (!exists) {
      chat.routes.push(route);
      chat.updatedAt = Date.now();
      this.persist(chat);
    }
    return chat;
  }

  removeRoute(chatId: string, channel: ChannelKind, channelUserId: string): Chat {
    const chat = this.requireChat(chatId);
    if (!chat.routes) return chat;
    const before = chat.routes.length;
    chat.routes = chat.routes.filter(r =>
      !(r.channel === channel && r.channelUserId === channelUserId)
    );
    if (chat.routes.length !== before) {
      chat.updatedAt = Date.now();
      this.persist(chat);
    }
    return chat;
  }

  clearRoutesForChannel(channel: ChannelKind): number {
    this.ensureLoaded();
    let removed = 0;
    for (const chat of this.cache.values()) {
      if (!chat.routes?.length) continue;
      const before = chat.routes.length;
      chat.routes = chat.routes.filter(r => r.channel !== channel);
      if (chat.routes.length !== before) {
        removed += before - chat.routes.length;
        chat.updatedAt = Date.now();
        this.persist(chat);
      }
    }
    return removed;
  }

  findByRoute(channel: ChannelKind, channelUserId: string): Chat | undefined {
    this.ensureLoaded();
    for (const chat of this.cache.values()) {
      if (!chat.routes?.length) continue;
      for (const r of chat.routes) {
        if (r.channel === channel && r.channelUserId === channelUserId) return chat;
      }
    }
    return undefined;
  }

  private requireChat(chatId: string): Chat {
    this.ensureLoaded();
    const chat = this.cache.get(chatId);
    if (!chat) throw new Error(`Chat not found: ${chatId}`);
    return chat;
  }
}

function deriveTitle(firstMessage: string): string {
  const cleaned = firstMessage.trim().replace(/\s+/g, ' ');
  if (!cleaned) return 'New Chat';
  return cleaned.length <= 40 ? cleaned : cleaned.slice(0, 40) + '…';
}
