import { CLI_DEFAULT_MODEL } from './modelApiType'

export interface FallbackStep { agent: string; model?: string }

/**
 * The agent + model a main chat runs on by default. That is row 1 of the
 * fallback list; the model is the first one pinned for that agent anywhere in
 * the list, which is the rule the gateway applies. Undefined model means the
 * agent's own default.
 */
export function mainChatOf(order: FallbackStep[]): FallbackStep | undefined {
  const first = order[0]
  if (!first) return undefined
  const model = order.find(step => step.agent === first.agent && !!step.model)?.model
  return { agent: first.agent, model: model === CLI_DEFAULT_MODEL ? undefined : model }
}

/**
 * Make `agent` the main chat's agent. A row the list already has for it moves
 * to the top with its model; otherwise it starts on `model` (one it can run),
 * or on its own default. Every other row stays, so switching never drops a
 * fallback or a pinned model.
 */
export function switchMainAgent(order: FallbackStep[], agent: string, model?: string): FallbackStep[] {
  if (order[0]?.agent === agent) return order
  const own = order.find(step => step.agent === agent && !!step.model) ?? order.find(step => step.agent === agent)
  const head: FallbackStep = own ?? (model ? { agent, model } : { agent })
  return [head, ...order.filter(step => step !== own)]
}

/**
 * Put `next` in row 1. The rest of the list keeps its order as the fallback
 * chain, minus any row that would now repeat row 1.
 */
export function withMainChat(order: FallbackStep[], next: FallbackStep): FallbackStep[] {
  // Clearing the model means "the agent's own default". A later row pinning a
  // model for the same agent would quietly become the default instead, so then
  // the choice is written out, as the fallback list does.
  const pinnedLater = order.slice(1).some(step => step.agent === next.agent && !!step.model)
  const model = next.model || (pinnedLater ? CLI_DEFAULT_MODEL : undefined)
  const head: FallbackStep = model ? { agent: next.agent, model } : { agent: next.agent }
  const rest = order.slice(1).filter(step => step.agent !== head.agent || (step.model ?? '') !== (head.model ?? ''))
  return [head, ...rest]
}
