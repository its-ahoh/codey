import type { Chat, TaskBrief } from '../types'
import { checklistProgress, currentChecklistItem, currentItemLabel } from './checklistView'
import { statusMeta } from './taskHudView'

export interface NowProgress { percent: number; label: string }

/** How far along the task is. The agent's own list is a fact, so it wins over
 *  the percentage the brief estimates. */
export function nowProgress(checklist: Chat['checklist'], brief: TaskBrief | undefined): NowProgress | undefined {
  if (checklist?.length) {
    const { percent, label } = checklistProgress(checklist)
    const current = currentChecklistItem(checklist)
    return { percent, label: current ? `${label} · ${currentItemLabel(current.item)}` : `${label} done` }
  }
  if (!brief) return undefined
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

/** What needs the user. A paused team's question is certain, so it comes
 *  before the next step the brief suggests. */
export function nowAsk(pending: Chat['pendingTeam'], brief: TaskBrief | undefined): NowAsk | undefined {
  if (pending) return { text: `${pending.askingBot} asks: ${pending.question}`, waiting: true }
  const next = brief?.nextAction
  if (!next) return undefined
  const waiting = brief!.state.status === 'waiting' || brief!.state.status === 'blocked'
  return { text: next.text, detail: next.detail, messageId: next.messageId, waiting }
}
