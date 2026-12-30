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
  return { agent: first.agent, model: order.find(step => step.agent === first.agent && !!step.model)?.model }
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
  const head: FallbackStep = next.model ? { agent: next.agent, model: next.model } : { agent: next.agent }
  const rest = order.slice(1).filter(step => step.agent !== head.agent || (step.model ?? '') !== (head.model ?? ''))
  // Clearing the model means "the agent's own default". A later row pinning a
  // model for the same agent would quietly become the default instead.
  return [head, ...(head.model ? rest : rest.filter(step => step.agent !== head.agent || !step.model))]
}
