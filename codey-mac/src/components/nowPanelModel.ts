import type { Chat, TaskBrief } from '../types'
import { checklistProgress, currentChecklistItem, currentItemLabel } from './checklistView'
import { isTaskBriefStale, statusMeta } from './taskHudView'

export interface NowProgress { percent?: number; label: string }

/** How far along the task is. The agent's own list is a fact, so it wins over
 *  the percentage the brief estimates. */
export function nowProgress(checklist: Chat['checklist'], brief: TaskBrief | undefined, stale = false): NowProgress | undefined {
  if (checklist?.length) {
    const { percent, label } = checklistProgress(checklist)
    const current = currentChecklistItem(checklist)
    return { percent, label: current ? `${label} · ${currentItemLabel(current.item)}` : `${label} done` }
  }
  if (!brief) return undefined
  // Written before the newest message: its numbers are about the task before.
  if (stale) return { label: 'Working' }
  return { percent: brief.state.progress, label: brief.state.stepLabel || statusMeta(brief.state.status).label }
}

export interface NowAsk {
  text: string
  detail?: string
  /** Reply to scroll to when the user answers. */
  messageId?: string
  /** False for a plain suggestion: shown, but not as something to act on. */
  waiting: boolean
}

/**
 * What needs the user. A paused team's question is certain, so it comes before
 * the next step the brief suggests. While a turn runs nothing does: whatever
 * was asked has just been answered. A brief older than the last message is
 * silent for the same reason.
 */
export function nowAsk(chat: Chat, brief: TaskBrief | undefined, running = false): NowAsk | undefined {
  if (running) return undefined
  const pending = chat.pendingTeam
  if (pending) return { text: `${pending.askingBot} asks: ${pending.question}`, waiting: true }
  const next = isTaskBriefStale(chat) ? undefined : brief?.nextAction
  if (!next) return undefined
  const waiting = brief!.state.status === 'waiting' || brief!.state.status === 'blocked'
  return { text: next.text, detail: next.detail, messageId: next.messageId, waiting }
}
