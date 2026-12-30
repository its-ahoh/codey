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
