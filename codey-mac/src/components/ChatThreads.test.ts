import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { BranchBusyNote, ThreadChips } from './ChatThreads'
import type { ThreadInfo } from './threadModel'

const threads: ThreadInfo[] = [
  { id: 't1', title: 'Why a queue?', anchorMessageId: 'a1', messageCount: 2, lastReply: 'Because order matters' },
  { id: 't2', title: 'Rename it', anchorMessageId: 'a1', messageCount: 1 },
]
describe('ThreadChips', () => {
  it('shows each thread\'s size, name and newest reply', () => {
    const html = renderToStaticMarkup(React.createElement(ThreadChips, { threads, runningBranch: undefined, onOpen: () => {} }))
    expect(html).toContain('2 messages')
    expect(html).toContain('1 message<')
    expect(html).toContain('Because order matters')
  })
  it('says so while a thread is working', () => {
    const html = renderToStaticMarkup(React.createElement(ThreadChips, { threads, runningBranch: 't2', onOpen: () => {} }))
    expect(html).toContain('Working…')
    expect(html).toContain('2 messages')
  })
})

describe('BranchBusyNote', () => {
  it('names the thread that is working and offers to open it', () => {
    const html = renderToStaticMarkup(React.createElement(BranchBusyNote, { label: 'The thread "Why a queue?"', onView: () => {} }))
    expect(html).toContain('The thread &quot;Why a queue?&quot; is working')
    expect(html).toContain('View')
  })
})
