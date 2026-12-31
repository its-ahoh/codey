// @vitest-environment jsdom
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { Chat } from '../types'

let emit: (event: object) => void
const sends: Array<{ text: string; answer: () => void }> = []
let saved: Chat
const chat: Chat = { id: 'c', title: 'C', workspaceName: 'w', selection: { type: 'none' }, createdAt: 1, updatedAt: 1, messages: [] }
vi.mock('../services/api', () => ({ apiService: {
  getWorkspaces: async () => ['w'],
  chats: {
    list: async () => [chat], get: async () => saved, onEvent: (handler: typeof emit) => { emit = handler; return () => {} },
    send: (_id: string, text: string) => new Promise<void>(resolve => sends.push({ text, answer: () => resolve() })),
  },
} }))
import { ChatsProvider, useChats } from './useChats'

saved = chat

let root: Root
let api!: ReturnType<typeof useChats>
beforeEach(async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {}, removeItem: () => {} })
  vi.stubGlobal('codey', { notify: { onOpenChat: () => () => {} }, chats: { onResume: () => () => {} } })
  const Probe = () => { api = useChats(); return null }
  root = createRoot(document.createElement('div'))
  await act(async () => root.render(React.createElement(ChatsProvider, null, React.createElement(Probe))))
})
afterEach(async () => {
  await act(async () => root.unmount())
  vi.unstubAllGlobals()
})

it('sends every queued prompt, though a send call returns after its turn has ended', async () => {
  for (const text of ['A', 'B', 'C']) await act(async () => { void api.sendMessage('c', text) })
  expect(sends.map(s => s.text)).toEqual(['A'])
  for (const expected of [['A', 'B'], ['A', 'B', 'C']]) {
    // The reply is announced first; mirroring to a linked channel holds the call.
    await act(async () => emit({ type: 'done', chatId: 'c', response: 'r' }))
    await act(async () => sends[expected.length - 2].answer())
    expect(sends.map(s => s.text)).toEqual(expected)
  }
  expect(api.state.queuedMessages).toEqual({})
})

it('knows a reply from Telegram by its saved id once it is finished', async () => {
  const row = (id: string, role: 'user' | 'assistant') => ({ id, role, content: id, timestamp: 1, isComplete: true })
  saved = { ...chat, messages: [row('tg', 'user')] }
  await act(async () => emit({ type: 'stream', chatId: 'c', token: 'hi' }))
  expect(api.state.chats.c.messages).toHaveLength(2)
  saved = { ...chat, messages: [row('tg', 'user'), row('saved-reply', 'assistant')] }
  await act(async () => emit({ type: 'done', chatId: 'c', response: 'saved-reply' }))
  expect(api.state.chats.c.messages.map(m => m.id)).toEqual(['tg', 'saved-reply'])
})
