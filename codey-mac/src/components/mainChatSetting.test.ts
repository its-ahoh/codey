import { describe, expect, it } from 'vitest'
import { mainChatOf, switchMainAgent, withMainChat } from './mainChatSetting'

describe('main chat setting', () => {
  it('reads row 1, with the model the gateway would pick for its agent', () => {
    expect(mainChatOf([])).toBeUndefined()
    expect(mainChatOf([{ agent: 'codex', model: 'gpt' }, { agent: 'claude-code' }])).toEqual({ agent: 'codex', model: 'gpt' })
    expect(mainChatOf([{ agent: 'codex' }, { agent: 'codex', model: 'gpt' }])).toEqual({ agent: 'codex', model: 'gpt' })
    expect(mainChatOf([{ agent: 'codex' }, { agent: 'claude-code', model: 'opus' }])).toEqual({ agent: 'codex', model: undefined })
  })

  it('replaces row 1 and keeps the rest as the fallback chain', () => {
    const order = [{ agent: 'codex', model: 'gpt' }, { agent: 'claude-code', model: 'opus' }, { agent: 'pi' }]
    expect(withMainChat(order, { agent: 'claude-code', model: 'opus' })).toEqual([{ agent: 'claude-code', model: 'opus' }, { agent: 'pi' }])
    expect(withMainChat(order, { agent: 'codex', model: 'mini' })).toEqual([{ agent: 'codex', model: 'mini' }, { agent: 'claude-code', model: 'opus' }, { agent: 'pi' }])
    expect(withMainChat([], { agent: 'codex' })).toEqual([{ agent: 'codex' }])
  })

  it('means the agent default when the model is cleared', () => {
    const order = [{ agent: 'codex', model: 'gpt' }, { agent: 'codex', model: 'mini' }, { agent: 'pi', model: 'x' }]
    const next = withMainChat(order, { agent: 'codex' })
    // The other codex step stays, and does not become the default.
    expect(next).toEqual([{ agent: 'codex', model: 'default' }, { agent: 'codex', model: 'mini' }, { agent: 'pi', model: 'x' }])
    expect(mainChatOf(next)).toEqual({ agent: 'codex', model: undefined })
    expect(withMainChat([{ agent: 'codex', model: 'gpt' }, { agent: 'pi' }], { agent: 'codex' })).toEqual([{ agent: 'codex' }, { agent: 'pi' }])
  })

  it('switches the main agent without losing a fallback or its model', () => {
    const order = [{ agent: 'claude-code', model: 'opus' }, { agent: 'codex', model: 'gpt' }]
    expect(switchMainAgent(order, 'codex')).toEqual([{ agent: 'codex', model: 'gpt' }, { agent: 'claude-code', model: 'opus' }])
    expect(switchMainAgent(order, 'pi', 'opus')).toEqual([{ agent: 'pi', model: 'opus' }, ...order])
    expect(switchMainAgent(order, 'pi')).toEqual([{ agent: 'pi' }, ...order])
    expect(switchMainAgent(order, 'claude-code')).toBe(order)
    expect(switchMainAgent([], 'codex')).toEqual([{ agent: 'codex' }])
  })
})
