// Pure reducer + summary for the menu-bar tray state. No Electron imports so
// it is unit-testable; main.ts feeds it chat events and renders the summary
// into a Tray menu.

import { isClosedQuestion } from './chat-notifications'

export interface ChatTrayState { inFlight: boolean; needsAttention: boolean }
/** By turn: the main conversation under its chat id, a thread under `chatId#threadId`. */
export type TrayStateMap = Record<string, ChatTrayState>

export interface TrayEvent { type: string; chatId: string; userQuestion?: unknown; skillNotice?: boolean; message?: unknown }

const chatOf = (turnKey: string) => turnKey.split('#', 1)[0]

const TERMINAL = new Set(['done', 'error', 'stopped'])

export function applyEvent(state: TrayStateMap, ev: TrayEvent, turnKey: string = ev?.chatId): TrayStateMap {
  if (!ev || typeof ev.chatId !== 'string') return state
  const id = turnKey
  if (ev.type === 'info' && ev.skillNotice) {
    // This is a post-completion suggestion that needs a reply, not evidence
    // that another agent turn is running.
    return { ...state, [id]: { inFlight: false, needsAttention: true } }
  }
  if (isClosedQuestion(ev)) return state
  if (!TERMINAL.has(ev.type)) {
    // Any non-terminal event = a (new) turn is running; clear stale attention.
    return { ...state, [id]: { inFlight: true, needsAttention: false } }
  }
  if (ev.type === 'error') {
    return { ...state, [id]: { inFlight: false, needsAttention: true } }
  }
  if (ev.type === 'done' && ev.userQuestion) {
    return { ...state, [id]: { inFlight: false, needsAttention: true } }
  }
  // plain done / stopped — a completed turn has no outstanding ask.
  return { ...state, [id]: { inFlight: false, needsAttention: false } }
}

export function clearAttention(state: TrayStateMap, chatId: string): TrayStateMap {
  const keys = Object.keys(state).filter(key => chatOf(key) === chatId && state[key].needsAttention)
  if (!keys.length) return state
  const next = { ...state }
  for (const key of keys) next[key] = { ...next[key], needsAttention: false }
  return next
}

export interface TraySummary { header: string; needsAttention: string[]; running: string[] }

export function summarize(state: TrayStateMap): TraySummary {
  const needsAttention: string[] = []
  const running: string[] = []
  // One line per chat, whichever of its conversations is busy or asking.
  for (const id of new Set(Object.keys(state).map(chatOf))) {
    const turns = Object.entries(state).filter(([key]) => chatOf(key) === id).map(([, s]) => s)
    if (turns.some(s => s.needsAttention)) needsAttention.push(id)
    else if (turns.some(s => s.inFlight)) running.push(id)
  }
  const parts: string[] = []
  if (needsAttention.length) parts.push(`${needsAttention.length} needs attention`)
  if (running.length) parts.push(`${running.length} running`)
  return { header: parts.length ? parts.join(' · ') : 'Idle', needsAttention, running }
}
