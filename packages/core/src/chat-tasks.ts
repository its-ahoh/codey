import type { Chat, ChatTaskRoute } from './types/chat';

export type TaskResolution =
  | { kind: 'resolved'; taskId?: string }
  | { kind: 'ambiguous'; candidates: string[] }
  | { kind: 'invalid'; message: string };

/** Conservative, deterministic routing. No guessed semantic task boundaries. */
export function resolveChatTask(chat: Chat, text: string, route: ChatTaskRoute = {}): TaskResolution {
  if (route.replyToMessageId) {
    const message = chat.messages.find(m => m.id === route.replyToMessageId);
    if (!message) return { kind: 'invalid', message: 'The replied-to message no longer exists.' };
    if (message.taskId && !chat.tasks?.some(t => t.id === message.taskId)) {
      return { kind: 'invalid', message: 'The replied-to task no longer exists.' };
    }
    return { kind: 'resolved', taskId: message.taskId };
  }
  if (route.taskId !== undefined) {
    if (route.taskId === null) return { kind: 'resolved' };
    return chat.tasks?.some(t => t.id === route.taskId)
      ? { kind: 'resolved', taskId: route.taskId }
      : { kind: 'invalid', message: 'This task does not belong to this chat.' };
  }
  const tasks = chat.tasks ?? [];
  if (!tasks.length) return { kind: 'resolved' };
  const mentioned = tasks.filter(t => {
    const escaped = t.title.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const before = /^[a-z0-9]/i.test(t.title) ? '(?:^|[^\\p{L}\\p{N}_])' : '';
    const after = /[a-z0-9]$/i.test(t.title) ? '(?:$|[^\\p{L}\\p{N}_])' : '';
    return new RegExp(before + escaped + after, 'iu').test(text);
  });
  if (mentioned.length === 1) return { kind: 'resolved', taskId: mentioned[0].id };
  // General conversation remains distinct. The gateway resolves ambiguous
  // cases automatically using Aide and recent conversation context.
  return { kind: 'ambiguous', candidates: (mentioned.length ? mentioned : tasks).map(t => t.id) };
}

/** True for a task that is a thread (see `ConversationTask.anchorMessageId`). */
export function isThreadTask(task: { anchorMessageId?: string } | undefined): boolean {
  return !!task?.anchorMessageId;
}

/** Ids of this chat's threads. */
export function chatThreadIds(chat: Pick<Chat, 'tasks'>): Set<string> {
  return new Set((chat.tasks ?? []).filter(isThreadTask).map(t => t.id));
}

/** The chat without its threads: what a linked channel has seen. */
export function mainConversation(chat: Chat): Chat {
  const threads = chatThreadIds(chat);
  return threads.size ? { ...chat, messages: chat.messages.filter(m => !threads.has(m.taskId ?? '')) } : chat;
}

/**
 * A task-local transcript. Never expose global summary or sidecar offsets here.
 * A thread also carries what it branched from: its parent conversation up to
 * and including the anchor message, then its own messages.
 */
export function chatTaskContext(chat: Chat, taskId?: string): Chat {
  if (!chat.tasks?.length) return chat;
  const task = taskId ? chat.tasks.find(t => t.id === taskId) : undefined;
  if (taskId && !task) throw new Error('Task not found in this chat.');
  const anchorIndex = task?.anchorMessageId ? chat.messages.findIndex(m => m.id === task.anchorMessageId) : -1;
  const parentTaskId = anchorIndex >= 0 ? chat.messages[anchorIndex].taskId : undefined;
  return {
    ...chat,
    messages: chat.messages.filter((m, i) => m.taskId === taskId
      || (i <= anchorIndex && m.taskId === parentTaskId)),
    compaction: task ? task.compaction : chat.compaction,
  };
}

export function chatSessionScope(chat: Chat, taskId: string | undefined, workingDir: string, botProfile?: unknown): string {
  return JSON.stringify([taskId ?? null, chat.selection, workingDir, botProfile ?? null]);
}

/**
 * Whether a turn's CLI session is keyed by task. A chat whose only tasks are
 * threads keeps the unscoped session for its main conversation, so starting
 * the first thread does not throw the main conversation's warm session away.
 */
export function chatUsesSessionScope(chat: Chat, taskId: string | undefined): boolean {
  if (chat.botChat || taskId) return true;
  return !!chat.tasks?.some(task => !isThreadTask(task));
}

/**
 * What a thread runs on. The Threads setting wins when it names something;
 * anything it leaves out comes from the main chat. A model belongs to an
 * agent, so the main chat's model only carries over while the agent is the
 * same: with a different agent and no model named, `model` is undefined and
 * that agent's own default applies.
 */
export function threadExecution<A extends string>(
  main: { agent: A; model?: string },
  settings: { agent?: A; model?: string } | undefined,
): { agent: A; model?: string } {
  const agent = settings?.agent || main.agent;
  return { agent, model: settings?.model || (agent === main.agent ? main.model : undefined) };
}

/**
 * The key one running turn is tracked under. The main conversation keeps the
 * bare chat id; each thread gets its own, so a thread and the main
 * conversation can run at the same time and be stopped apart.
 */
export function chatTurnKey(chatId: string, threadId?: string | null): string {
  return threadId ? `${chatId}#${threadId}` : chatId;
}

/** The chat a turn key belongs to. */
export function turnKeyChatId(key: string): string {
  const at = key.indexOf('#');
  return at < 0 ? key : key.slice(0, at);
}

/** Whether `key` is a turn of `chatId`: its main conversation or any thread. */
export function isTurnOfChat(key: string, chatId: string): boolean {
  return key === chatId || key.startsWith(`${chatId}#`);
}
