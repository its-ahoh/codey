// A clicked notification can name a thread. Its chat's tab may not be mounted
// yet, so the wish is kept here: the tab picks it up when it mounts, or at
// once when it is already on screen.

let pending: { chatId: string; threadId: string } | null = null
const listeners = new Set<() => void>()

export function requestThread(chatId: string, threadId: string): void {
  pending = { chatId, threadId }
  for (const listener of listeners) listener()
}

export function consumePendingThread(chatId: string): string | null {
  if (pending?.chatId !== chatId) return null
  const { threadId } = pending
  pending = null
  return threadId
}

export function onThreadRequest(listener: () => void): () => void {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}
