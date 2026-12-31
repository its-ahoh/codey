import { describe, expect, it } from 'vitest'
import { EFFORT_LEVELS, effortAtRatio, effortIndex, effortRatio, effortStep, effortTone } from './effortSliderModel'

describe('effort slider', () => {
  it('snaps a point on the track to the nearest level', () => {
    expect(effortAtRatio(0)).toBe('low')
    expect(effortAtRatio(0.12)).toBe('low')
    expect(effortAtRatio(0.13)).toBe('medium')
    expect(effortAtRatio(0.5)).toBe('high')
    expect(effortAtRatio(0.9)).toBe('max')
    // Dragging past either end stays on the last stop.
    expect(effortAtRatio(-3)).toBe('low')
    expect(effortAtRatio(7)).toBe('max')
    expect(effortAtRatio(Number.NaN)).toBe('low')
  })

  it('steps with the keyboard and stops at the ends', () => {
    expect(effortStep('medium', 1)).toBe('high')
    expect(effortStep('medium', -1)).toBe('low')
    expect(effortStep('low', -1)).toBe('low')
    expect(effortStep('max', 1)).toBe('max')
    expect(effortStep('low', 99)).toBe('max')
  })

  it('treats an unknown level as the medium baseline', () => {
    expect(effortIndex(undefined)).toBe(1)
    expect(effortIndex('turbo')).toBe(1)
    expect(effortRatio('max')).toBe(1)
    expect(effortRatio('low')).toBe(0)
  })

  it('paints each level stronger than the one below it', () => {
    const tones = EFFORT_LEVELS.map(level => effortTone(level))
    for (let i = 1; i < tones.length; i++) {
      expect(tones[i].strength).toBeGreaterThan(tones[i - 1].strength)
      expect(tones[i].glow).toBeGreaterThanOrEqual(tones[i - 1].glow)
    }
    expect(tones[tones.length - 1]).toEqual({ strength: 100, glow: 10 })
  })
})
