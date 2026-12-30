import { describe, expect, it } from 'vitest'
import { notifyConfigChanged, onConfigChanged } from './configChanged'

describe('config change notice', () => {
  it('reaches listeners until they unsubscribe', () => {
    const target = new EventTarget()
    let calls = 0
    const off = onConfigChanged(() => { calls += 1 }, target)
    notifyConfigChanged(target)
    notifyConfigChanged(target)
    expect(calls).toBe(2)
    off()
    notifyConfigChanged(target)
    expect(calls).toBe(2)
  })
})
