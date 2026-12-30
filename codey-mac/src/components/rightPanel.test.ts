import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import type { Chat, ChatMessage, TaskBrief, ToolCallEntry } from '../types'

vi.mock('./BrowserPanel', () => ({ BrowserPanel: () => null }))
vi.mock('./TerminalPanel', () => ({ TerminalPanel: () => null }))

import { NowPanel } from './NowPanel'
import { ToolCallList, toolCallRows } from './ToolCallList'
import { WorkspaceDock } from './WorkspaceDock'
import { changedFileCount } from './FilesPanel'
import { nowAsk, nowProgress } from './nowPanelModel'

const brief = (status: TaskBrief['state']['status'], extra: Partial<TaskBrief> = {}): TaskBrief => ({
  goal: 'Ship threads', state: { progress: 40, status }, timeline: [], generatedAt: 1, ...extra,
} as TaskBrief)
const pending = { mode: 'sequential', askingBot: 'ben', question: 'Which color?' } as unknown as NonNullable<Chat['pendingTeam']>
const call = (id: string, message: string, extra: Partial<ToolCallEntry> = {}): ToolCallEntry =>
  ({ id, type: 'tool_start', tool: 'Bash', message, ...extra } as ToolCallEntry)
const chatWith = (extra: Partial<Chat> = {}, reply: Partial<ChatMessage> = {}): Chat => ({
  id: 'c', title: 'Chat', workspaceName: 'main', selection: { type: 'none' }, createdAt: 1, updatedAt: 1,
  messages: [
    { id: 'u1', role: 'user', content: 'Go', timestamp: 1 },
    { id: 'a1', role: 'assistant', content: 'Done', timestamp: 2, ...reply },
  ],
  ...extra,
})
const now = (chat: Chat, extra: Partial<React.ComponentProps<typeof NowPanel>> = {}) => renderToStaticMarkup(React.createElement(NowPanel, {
  chat, selectedTurnId: 'a1', followLatest: true, onFollowLatest: () => {}, briefEnabled: true, briefLoading: false,
  onShown: () => {}, onAnswer: () => {}, ...extra,
}))

describe('now page model', () => {
  it('takes progress from the agent\'s own list before the estimate', () => {
    const list: NonNullable<Chat['checklist']> = [{ text: 'Read', status: 'completed' }, { text: 'Write', status: 'in_progress' }]
    expect(nowProgress(list, brief('working'))).toEqual({ percent: 50, label: '1/2 · Write' })
    expect(nowProgress([list[0]], undefined)).toEqual({ percent: 100, label: '1/1 done' })
    expect(nowProgress(undefined, brief('working'))).toEqual({ percent: 40, label: 'In progress' })
    expect(nowProgress([], undefined)).toBeUndefined()
  })
  it('puts a paused team before a suggested step, and marks only real waiting', () => {
    const next = { nextAction: { text: 'Merge it', messageId: 'a1' } }
    expect(nowAsk(pending, brief('working', next))).toEqual({ text: 'ben asks: Which color?', waiting: true })
    expect(nowAsk(undefined, brief('waiting', next))).toMatchObject({ text: 'Merge it', messageId: 'a1', waiting: true })
    expect(nowAsk(undefined, brief('done', next))).toMatchObject({ waiting: false })
    expect(nowAsk(undefined, brief('done'))).toBeUndefined()
  })
})

describe('NowPanel', () => {
  it('shows the task, the question, the turn and the past on one page', () => {
    const html = now(chatWith(
      { pendingTeam: pending, taskBrief: brief('working', { timeline: [{ kind: 'progress', text: 'Pushed the branch' }] }) },
      { toolCalls: [call('1', 'npm test')] },
    ))
    for (const text of ['Ship threads', 'Needs you', 'ben asks: Which color?', 'Answer', 'This turn', '1 step', 'npm test', 'Earlier', 'Pushed the branch']) expect(html).toContain(text)
  })
  it('keeps the agent\'s own work when the written brief is switched off', () => {
    const html = now(chatWith({ taskBrief: brief('working'), checklist: [{ text: 'Write', status: 'in_progress' }] }), { briefEnabled: false })
    expect(html).not.toContain('Ship threads')
    expect(html).toContain('Plan')
    expect(html).toContain('No tools used.')
  })
  it('offers the way back when an older turn is selected', () => {
    const html = now(chatWith(), { followLatest: false })
    expect(html).toContain('Selected turn')
    expect(html).toContain('Back to latest')
  })
  it('says what will show up in an empty chat', () => {
    expect(now(chatWith({ messages: [] }), { selectedTurnId: null })).toContain('Send a message')
  })
})

describe('ToolCallList', () => {
  it('folds a call and its end into one row, though their ids differ', () => {
    const rows = toolCallRows([
      call('s1', 'x', { input: { command: 'ls' } }), call('s2', 'y', { input: { command: 'pwd' } }),
      call('e1', 'Bash: done', { type: 'tool_end', output: 'a.txt' }),
    ])
    expect(rows).toMatchObject([{ id: 's1', message: 'Bash(ls)', done: true, output: 'a.txt' }, { id: 's2', message: 'Bash(pwd)', done: false }])
  })
  it('marks a call as running only while its turn runs', () => {
    const list = (settled: boolean) => renderToStaticMarkup(React.createElement(ToolCallList, { toolCalls: [call('1', 'ls')], minimal: true, settled }))
    expect(list(false)).toContain('aria-label="Running"')
    expect(list(true)).not.toContain('aria-label="Running"')
  })
  it('shows the newest calls first and folds the rest', () => {
    const calls = Array.from({ length: 5 }, (_, i) => call(`${i}`, `step ${i}`))
    const html = renderToStaticMarkup(React.createElement(ToolCallList, { toolCalls: calls, minimal: true, newestFirst: true, limit: 2 }))
    expect(html.indexOf('step 4')).toBeGreaterThan(-1)
    expect(html.indexOf('step 4')).toBeLessThan(html.indexOf('step 3'))
    expect(html).not.toContain('step 2')
    expect(html).toContain('Show 3 more')
  })
})

describe('right panel tabs', () => {
  it('has one row: three tabs with counts, then the two tools', () => {
    const html = renderToStaticMarkup(React.createElement(WorkspaceDock, {
      tool: 'files', width: 400, page: 'PAGE', fileCount: 3, sideCount: 0, chatId: 'c',
      onSelectTool: () => {}, onClose: () => {}, onResize: () => {}, onDockTerminalBottom: () => {},
    }))
    expect(html.match(/role="tab"/g)).toHaveLength(3)
    expect(html).toMatch(/aria-selected="true"[^>]*>Files<span[^>]*>3</)
    expect(html).toMatch(/>Side chats<\/button>/)
    expect(html).toContain('PAGE')
    expect(html).toContain('aria-label="Terminal"')
    expect(html).toContain('aria-label="Browser"')
  })
  it('counts each changed file once', () => {
    const edit = (id: string, file_path: string) => call(id, 'Edit', { tool: 'Edit', input: { file_path, old_string: 'a', new_string: 'b' } })
    expect(changedFileCount(chatWith({}, { toolCalls: [edit('1', '/w/a.ts'), edit('2', '/w/a.ts'), edit('3', '/w/b.ts'), call('4', 'Read', { tool: 'Read', input: { file_path: '/w/c.ts' } })] }), '/w')).toBe(2)
    expect(changedFileCount(chatWith())).toBe(0)
  })
})
