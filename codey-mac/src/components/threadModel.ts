import { chatThreadIds, isThreadTask } from '../../../packages/core/src/chat-tasks'
import type { Chat, ChatMessage } from '../types'

/**
 * A thread is a side conversation branched off one message of a chat. The
 * main conversation stays in the chat column; a thread opens beside it, in
 * the right panel. `draft` is a thread the user opened but has not written in
 * yet — it becomes a real thread on the first send, so opening and closing
 * one leaves nothing.
 */
export type ThreadView =
  | { kind: 'thread'; threadId: string }
  | { kind: 'draft'; anchorMessageId: string }

export interface ThreadInfo {
  id: string
  title: string
  anchorMessageId: string
  /** Messages written inside the thread (the anchor is not one of them). */
  messageCount: number
  /** Start of the newest reply, for the chip under the anchor. */
  lastReply?: string
  lastReplyAt?: number
}

/** A thread's name is what the user first asked in it. */
export function threadTitleFor(text: string): string {
  const line = text.trim().split('\n').find(l => l.trim())?.trim() ?? ''
  return line.length > 60 ? `${line.slice(0, 59).trimEnd()}…` : line || 'Thread'
}

/** The chat's threads, oldest first. */
export function threadInfos(chat: Pick<Chat, 'tasks' | 'messages'>): ThreadInfo[] {
  return (chat.tasks ?? []).filter(isThreadTask).map(task => {
    const own = chat.messages.filter(m => m.taskId === task.id)
    const lastReply = [...own].reverse().find(m => m.role === 'assistant' && m.content.trim())
    return {
      id: task.id,
      title: task.title,
      anchorMessageId: task.anchorMessageId!,
      messageCount: own.length,
      lastReply: lastReply?.content.trim().replace(/\s+/g, ' ').slice(0, 90),
      lastReplyAt: own[own.length - 1]?.timestamp,
    }
  })
}

/**
 * Drop a view that no longer points at anything — a thread or anchor message
 * that is gone — so the chat falls back to the main conversation instead of
 * showing an empty transcript.
 */
export function resolveThreadView(chat: Pick<Chat, 'tasks' | 'messages'>, view: ThreadView | null): ThreadView | null {
  if (!view) return null
  if (view.kind === 'thread') return chatThreadIds(chat).has(view.threadId) ? view : null
  return chat.messages.some(m => m.id === view.anchorMessageId) ? view : null
}

/**
 * The messages one branch shows. Main: everything outside the threads. A
 * thread: the message it branched from, then its own messages.
 */
export function branchMessages(chat: Pick<Chat, 'tasks' | 'messages'>, view: ThreadView | null): ChatMessage[] {
  const threads = chatThreadIds(chat)
  if (!view) return threads.size ? chat.messages.filter(m => !threads.has(m.taskId ?? '')) : chat.messages
  const anchorId = view.kind === 'draft'
    ? view.anchorMessageId
    : chat.tasks?.find(t => t.id === view.threadId)?.anchorMessageId
  const threadId = view.kind === 'thread' ? view.threadId : undefined
  return chat.messages.filter(m => m.id === anchorId || (!!threadId && m.taskId === threadId))
}

/** Which branch a message belongs to: a thread id, or null for main. */
export function branchOfMessage(chat: Pick<Chat, 'tasks' | 'messages'>, messageId: string | undefined): string | null {
  const taskId = messageId ? chat.messages.find(m => m.id === messageId)?.taskId : undefined
  return taskId && chatThreadIds(chat).has(taskId) ? taskId : null
}

/** A thread can branch off a finished reply in the main conversation of a direct chat. */
export function canStartThread(chat: Chat, message: ChatMessage): boolean {
  if (chat.selection.type === 'team' || chat.botChat?.kind === 'group' || chat.pendingTeam || chat.kind === 'automation') return false
  if (message.role !== 'assistant' || message.isComplete === false || message.failed || message.undone) return false
  if (message.botInteraction || message.teamTurnId) return false
  return !chatThreadIds(chat).has(message.taskId ?? '')
}

/** Stable name for a view: keys the panel's scroll position and its draft text. */
export function threadViewKey(view: ThreadView | null): string {
  return !view ? '' : view.kind === 'thread' ? view.threadId : `draft:${view.anchorMessageId}`
}

/**
 * What double-clicking a message opens: the newest thread that already
 * branched from it, else a new one when the message can start a thread, else
 * nothing. Coming back to a reply returns to its thread instead of piling up
 * a second one.
 */
export function threadViewForMessage(chat: Chat, message: ChatMessage): ThreadView | null {
  const existing = (chat.tasks ?? []).filter(task => isThreadTask(task) && task.anchorMessageId === message.id)
  if (existing.length) return { kind: 'thread', threadId: existing[existing.length - 1].id }
  return canStartThread(chat, message) ? { kind: 'draft', anchorMessageId: message.id } : null
}

/**
 * Prompts waiting behind the running turn, for one branch: a thread id, or
 * null for the main conversation. A chat has one queue, shared by all its
 * branches, so each composer shows only its own part of it.
 */
export function queuedForBranch<T extends { taskRoute?: { taskId?: string | null } }>(
  queued: T[], chat: Pick<Chat, 'tasks'>, branch: string | null,
): T[] {
  const threads = chatThreadIds(chat)
  return queued.filter(message => {
    const taskId = message.taskRoute?.taskId
    const messageBranch = taskId && threads.has(taskId) ? taskId : null
    return messageBranch === branch
  })
}
