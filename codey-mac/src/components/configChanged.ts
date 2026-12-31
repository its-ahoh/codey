/**
 * Settings and an open chat are separate screens that both stay mounted. A
 * chat reads models, defaults and the Threads setting once; this is how
 * Settings tells it to read them again, so a change shows up right away
 * instead of only after the chat is reopened.
 */
const EVENT = 'codey:config-changed'

export function notifyConfigChanged(target: Pick<EventTarget, 'dispatchEvent'> = window): void {
  target.dispatchEvent(new Event(EVENT))
}

/** Calls `handler` on every change; returns the unsubscribe. */
export function onConfigChanged(
  handler: () => void,
  target: Pick<EventTarget, 'addEventListener' | 'removeEventListener'> = window,
): () => void {
  target.addEventListener(EVENT, handler)
  return () => target.removeEventListener(EVENT, handler)
}
