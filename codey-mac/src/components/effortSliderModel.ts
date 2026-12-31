/** Thinking effort, lowest first. Mirrors ThinkingEffort in @codey/core. */
export const EFFORT_LEVELS = ['low', 'medium', 'high', 'xhigh', 'max'] as const
export type EffortLevel = typeof EFFORT_LEVELS[number]

const BASELINE = 1 // medium

/** Position of a level on the slider. An unknown value sits on the baseline. */
export function effortIndex(level: string | undefined): number {
  const index = EFFORT_LEVELS.indexOf(level as EffortLevel)
  return index < 0 ? BASELINE : index
}

/** The stop nearest to a point on the track, 0 at its left end and 1 at its right. */
export function effortAtRatio(ratio: number): EffortLevel {
  const clamped = Number.isFinite(ratio) ? Math.max(0, Math.min(1, ratio)) : 0
  return EFFORT_LEVELS[Math.round(clamped * (EFFORT_LEVELS.length - 1))]
}

/** `steps` stops up (or down, when negative) from `level`, stopping at the ends. */
export function effortStep(level: string | undefined, steps: number): EffortLevel {
  const next = Math.max(0, Math.min(EFFORT_LEVELS.length - 1, effortIndex(level) + steps))
  return EFFORT_LEVELS[next]
}

/** How far along the track a level sits, 0 to 1. */
export function effortRatio(level: string | undefined): number {
  return effortIndex(level) / (EFFORT_LEVELS.length - 1)
}

/**
 * How strongly a level is painted. The slider's colour is the one signal of
 * cost: quiet at the low end, full strength with a glow at the top.
 */
export function effortTone(level: string | undefined): { strength: number; glow: number } {
  const index = effortIndex(level)
  return {
    strength: [38, 56, 74, 90, 100][index],
    glow: [0, 0, 0, 5, 10][index],
  }
}
