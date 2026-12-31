// @vitest-environment jsdom
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Chat } from '../types'

const stopQuick = vi.fn()
const stopChat = vi.fn()
let quickRunning = true
vi.mock('../hooks/useQuickQuestion', () => ({
  useQuickQuestion: () => ({ getThread: () => ({ messages: [], inFlight: quickRunning }), ask: vi.fn(), stop: stopQuick }),
}))
vi.mock('../hooks/useChats', () => ({
  useChats: () => ({
    state: { queuedMessages: {}, pausedQueues: {}, pendingRestores: {}, inFlight: {} },
    sendMessage: vi.fn(), stopChat, createThread: vi.fn(), renameThread: vi.fn(), deleteThread: vi.fn(),
    clearRestore: vi.fn(), removeQueuedMessage: vi.fn(), resumeQueue: vi.fn(),
  }),
}))
vi.mock('../services/api', () => ({ apiService: { chats: {} } }))

import { QuickQuestionView } from './QuickQuestionView'
import { ThreadPanel } from './ThreadPanel'
import { FilesPanel } from './FilesPanel'

const chat: Chat = {
  id: 'c', title: 'Chat', workspaceName: 'main', selection: { type: 'none' }, createdAt: 1, updatedAt: 1,
  tasks: [{ id: 't1', title: 'Why?', anchorMessageId: 'a1', createdAt: 1, updatedAt: 1 }],
  messages: [
    { id: 'u1', role: 'user', content: 'Go', timestamp: 1 },
    { id: 'a1', role: 'assistant', content: 'Done', timestamp: 2, toolCalls: [{ id: '1', type: 'tool_start', tool: 'Edit', message: 'Edit', input: { file_path: '/w/a.ts', old_string: 'a', new_string: 'b' } }] },
  ],
}

let host: HTMLDivElement
let root: Root
/** Stands in for the chat's own handler: Esc stops the main turn unless used. */
const stopMain = vi.fn()
const onWindowKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && !e.defaultPrevented) stopMain() }

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('codey', undefined)
  Element.prototype.scrollTo = vi.fn() as any
  stopQuick.mockClear(); stopChat.mockClear(); stopMain.mockClear()
  quickRunning = true
  // Registered before the panels mount, as in the app.
  window.addEventListener('keydown', onWindowKey)
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
})
afterEach(async () => {
  await act(async () => root.unmount())
  host.remove()
  window.removeEventListener('keydown', onWindowKey)
  vi.unstubAllGlobals()
})
const render = (element: React.ReactElement) => act(async () => root.render(element))
const escape = (target: Element | null) => act(async () => {
  target!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
})

const threadPanel = (of: Chat) => React.createElement(ThreadPanel, {
  chat: of, view: { kind: 'thread', threadId: 't1' }, onViewChange: () => {}, runningThreads: new Set(['t1']),
  statusLabel: 'Working', identity: {}, isGatewayRunning: true, coreFailed: false, renderLiveActivity: () => null,
  onShowInChat: () => {}, onFolderChanged: () => {}, botIdentity: () => ({ avatar: null, label: '' }),
} as unknown as React.ComponentProps<typeof ThreadPanel>)

describe('Esc in the right panel', () => {
  it('stops the quick question, never the main chat', async () => {
    await render(React.createElement(QuickQuestionView, { chatId: 'c' }))
    await escape(host.querySelector('textarea'))
    expect(stopQuick).toHaveBeenCalledOnce()
    quickRunning = false
    await render(React.createElement(QuickQuestionView, { chatId: 'c', key: 'idle' }))
    await escape(host.querySelector('textarea'))
    expect(stopQuick).toHaveBeenCalledOnce()
    expect(stopMain).not.toHaveBeenCalled()
  })

  it('stops the thread on screen from anywhere in it, never the main chat', async () => {
    await render(threadPanel(chat))
    await escape(host.querySelector('textarea'))
    await escape(host.querySelector('button'))
    // A click on plain text puts the focus on the panel itself.
    const panel = host.querySelector<HTMLElement>('[aria-label="Thread"]')!
    panel.focus()
    expect(document.activeElement).toBe(panel)
    await escape(document.activeElement)
    expect(stopChat.mock.calls).toEqual([['c', 't1'], ['c', 't1'], ['c', 't1']])
    expect(stopMain).not.toHaveBeenCalled()
  })

  it('closes the open file first and only then reaches the main chat', async () => {
    await render(React.createElement(FilesPanel, {
      chat, workingDir: '/w', selectedTurnId: 'a1', followLatest: true, onFollowLatest: () => {}, onReveal: () => {},
    }))
    const row = [...host.querySelectorAll('span')].find(el => el.textContent === 'a.ts')!
    await act(async () => { row.dispatchEvent(new MouseEvent('click', { bubbles: true })) })
    await escape(document.body)
    expect(stopMain).not.toHaveBeenCalled()
    await escape(document.body)
    expect(stopMain).toHaveBeenCalledOnce()
  })
})

it('offers to sign in from a thread whose agent is signed out', async () => {
  vi.stubGlobal('codey', { agents: { onLoginProgress: () => () => {} } })
  const failed = { id: 'e', role: 'assistant' as const, content: 'RAW ERROR', timestamp: 3, taskId: 't1', failed: true, isComplete: true, authRequired: { agent: 'codex' as const } }
  await render(threadPanel({ ...chat, messages: [...chat.messages, { id: 't-u', role: 'user', content: 'Why?', timestamp: 3, taskId: 't1' }, failed] }))
  expect(host.textContent).toContain('Codex is signed out')
  expect(host.textContent).not.toContain('RAW ERROR')
})
