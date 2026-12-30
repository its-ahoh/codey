import { type Chat, type ChatTaskRoute, chatThreadIds, resolveChatTask } from '@codey/core';

/**
 * Which task a direct-chat message belongs to. No model sorts messages into
 * tasks: the agent reads the conversation and judges relevance itself. Only an
 * explicit reply/retry route picks a task; otherwise the message continues
 * wherever the conversation last was, so context is never split off.
 * Threads are the exception: see below.
 */
export function chatTaskForMessage(chat: Chat, text: string, route: ChatTaskRoute | undefined): string | undefined {
  if (route?.taskId !== undefined || route?.replyToMessageId) {
    const exact = resolveChatTask(chat, text, route);
    if (exact.kind === 'invalid') throw new Error(exact.message);
    return exact.kind === 'resolved' ? exact.taskId : undefined;
  }
  // A thread is only ever entered on purpose. A message with no route (the
  // main composer, every channel) carries on outside the threads.
  const threads = chatThreadIds(chat);
  const latest = [...chat.messages].reverse().find(message => message.role === 'user' && !threads.has(message.taskId ?? ''));
  return latest?.taskId && chat.tasks?.some(task => task.id === latest.taskId) ? latest.taskId : undefined;
}
