import { SIDEBAR_MODE_KEY, readSidebarMode, nextChatForSidebar } from '../components/sidebarMode'
import { resolveChatTask, chatFlight, chatThreadIds, chatTurnKey, isThreadTask, isTurnOfChat, turnKeyChatId } from '../../../packages/core/src/chat-tasks'
import type { ChatTaskRoute } from '@codey/core'
import React, { createContext, useCallback, useContext, useEffect, useMemo, useReducer, useRef } from 'react'
import { apiService } from '../services/api'
import type { Chat, ChatSelection, ChatMessage, ChecklistItem, ToolCallEntry, FileAttachment, TaskBrief, TeamRunSummary } from '../types'
import type { BlackboardSnapshot } from '@codey/core'
import { requestThread } from '../components/pendingThread'
import type { ChatStreamEvent } from '../../../packages/gateway/src/chat-runner'
import { activityForTool, type AgentActivity } from '../components/agentActivity'
import type { UnreadKind } from '../components/notificationLogic'
import { readyDeliveries } from './messageQueue'

interface InFlight {
  assistantMessageId: string
  userMessageId: string
  agentStatus: AgentActivity
  queuedPosition?: number
  thinking?: string
  thinkingByStep?: Record<number, string>
}

/** A prompt typed while a turn was still running. It waits its turn and is
 *  sent verbatim once the chat goes idle. */
export interface QueuedMessage {
  id: string
  text: string
  attachments?: FileAttachment[]
  identity?: { agent?: ChatMessage['agent']; model?: string }
  taskRoute?: ChatTaskRoute
}

/**
 * Running turns, queues, pauses, permission asks and restored prompts are all
 * kept per conversation, under `chatTurnKey`: the bare chat id for the main
 * conversation and one more key per thread. That is what lets a thread and
 * the main conversation run, queue and stop apart from each other.
 */
export interface State {
  chats: Record<string, Chat>
  order: string[]
  selectedChatId: string | null
  inFlight: Record<string, InFlight>
  collapsedWorkspaces: Record<string, true>
  workspaces: string[]
  // When a turn is interrupted, the prompt text is stashed here so ChatTab
  // can repopulate the input box for the matching chat.
  pendingRestores: Record<string, string>
  pendingRestoreTasks?: Record<string, string | null>
  // Unread chats, tagged with how the turn ended so the UI can reserve red for
  // failures and use a neutral marker for a plain completion.
  unreadChats: Record<string, UnreadKind>
  pendingPermissions: Record<string, string[]>
  // Prompts typed while a turn was in flight, per chat, oldest first. Drained
  // one at a time by the provider as soon as the chat has no inFlight turn.
  queuedMessages: Record<string, QueuedMessage[]>
  // Chats whose queue is held back after a stop. The prompts are kept — an
  // interrupt pauses the run rather than throwing away what was typed — and
  // stay put until the user resumes or sends something new.
  pausedQueues: Record<string, true>
}

type Action =
  | { type: 'reconcileSettled'; chat: Chat; assistantMessageId: string; threadId?: string }
  | { type: 'teamFinal'; threadId?: string; chatId: string; message: ChatMessage }
  | { type: 'loaded'; chats: Chat[] }
  | { type: 'tasksUpdated'; chatId: string; tasks: Chat['tasks'] }
  | { type: 'setWorkspaces'; workspaces: string[] }
  | { type: 'upsert'; chat: Chat }
  // Adopt a turn that was started outside the renderer (quick-capture or a
  // paired channel): insert the fetched chat, append an assistant stub, and
  // open an inFlight entry so its live events render. See onEvent adoption.
  | { type: 'adoptInFlight'; chat: Chat; assistantMessageId: string; threadId?: string }
  | { type: 'remove'; chatId: string }
  | { type: 'threadRemoved'; chat: Chat; threadId: string }
  | { type: 'select'; chatId: string | null }
  | { type: 'toggleWorkspace'; workspaceName: string }
  | { type: 'expandWorkspace'; workspaceName: string }
  | { type: 'startSend'; threadId?: string; chatId: string; userMessage: ChatMessage; assistantMessageId: string; agent?: ChatMessage['agent']; model?: string }
  | { type: 'streamToken'; threadId?: string; chatId: string; token: string; messageId?: string }
  | { type: 'thinkingToken'; threadId?: string; chatId: string; token: string; step?: number; messageId?: string }
  | { type: 'toolCall'; threadId?: string; chatId: string; entry: ToolCallEntry; status: AgentActivity; messageId?: string }
  | { type: 'patchChecklist'; chatId: string; items: ChecklistItem[] }
  | { type: 'queued'; threadId?: string; chatId: string; position: number }
  | { type: 'completeSend'; pendingTeam?: Chat['pendingTeam'] | null; threadId?: string; memoryUsed?: ChatMessage['memoryUsed']; taskId?: string | null; tasks?: Chat['tasks']; bot?: string; botStatus?: ChatMessage['botStatus']; chatId: string; assistantMessageId: string; content: string; attachments?: ChatMessage['attachments']; thinking?: string; tokens?: number; durationSec?: number; agent?: ChatMessage['agent']; model?: string; title?: string; choices?: string[]; userQuestion?: ChatMessage['userQuestion']; fallback?: ChatMessage['fallback']; authRequired?: ChatMessage['authRequired']; folderMissing?: ChatMessage['folderMissing']; teamTurnId?: string }
  | { type: 'errorSend'; pendingTeam?: Chat['pendingTeam'] | null; threadId?: string; chatId: string; assistantMessageId: string; error: string }
  | { type: 'stoppedSend'; pendingTeam?: Chat['pendingTeam'] | null; threadId?: string; chatId: string; text: string }
  | { type: 'clearRestore'; threadId?: string; chatId: string }
  // Drop the in-flight entry only, leaving messages alone: used when the
  // gateway reports it has nothing running for this chat.
  | { type: 'clearInFlight'; threadId?: string; chatId: string }
  | { type: 'patchContextPanelOpen'; chatId: string; open: boolean | null }
  | { type: 'patchSoloAdvisor'; chatId: string; enabled: boolean }
  | { type: 'patchTaskBrief'; chatId: string; brief: TaskBrief }
  | { type: 'patchPullRequest'; chatId: string; pullRequest: NonNullable<Chat['pullRequest']> }
  | { type: 'permissionRequest'; threadId?: string; chatId: string; toolNames: string[] }
  | { type: 'dismissPermission'; threadId?: string; chatId: string }
  | { type: 'enqueueMessage'; threadId?: string; chatId: string; message: QueuedMessage }
  | { type: 'dequeueMessage'; threadId?: string; chatId: string }
  | { type: 'removeQueuedMessage'; threadId?: string; chatId: string; id: string }
  | { type: 'resumeQueue'; threadId?: string; chatId: string }
  | { type: 'botInteraction'; chatId: string; message: ChatMessage }
  | { type: 'chatRedirect'; threadId?: string; chat: Chat; target: Chat }
  | { type: 'teamStart'; threadId?: string; taskId?: string; chatId: string; teamTurnId: string; teamName: string; mode: 'sequential' | 'graph' | 'auto' | 'roundtable'; bots?: Array<{ messageId: string; step: number; bot: string; agent?: ChatMessage['agent']; model?: string }> }
  | { type: 'botStart'; threadId?: string; taskId?: string; chatId: string; teamTurnId: string; messageId: string; step: number; bot: string; agent?: ChatMessage['agent']; model?: string; reason?: string }
  | { type: 'botEnd'; chatId: string; messageId: string; step: number; status: 'running' | 'done' | 'failed' | 'askedUser'; content?: string; failureReason?: string; nextUserAction?: ChatMessage['botNextUserAction']; agent?: ChatMessage['agent']; model?: string; fallback?: ChatMessage['fallback']; authRequired?: ChatMessage['authRequired'] }
  | { type: 'blackboardUpdate'; chatId: string; teamTurnId: string; messageId: string; blackboard: BlackboardSnapshot }
  | { type: 'teamEnd'; chatId: string; teamTurnId: string; summary: TeamRunSummary; taskBrief?: TaskBrief }

export { chatFlight }

/** The tools a chat waits for permission on, in any of its conversations. */
export function chatPermissions(pending: Record<string, string[]>, chatId: string): string[] | undefined {
  const tools = Object.entries(pending).filter(([key]) => isTurnOfChat(key, chatId)).flatMap(([, names]) => names)
  return tools.length ? [...new Set(tools)] : undefined
}

/**
 * A fresh server copy of a chat, plus the rows only this window has. The
 * server saves a reply when its turn ends, so a turn still running lives here
 * alone. Rows of a conversation that is not running are the server's to tell:
 * a reply kept from there would show twice, once under each id.
 */
function withRunningRows(state: State, next: Chat): Chat {
  const existing = state.chats[next.id]
  if (!existing) return next
  const startOf = new Map<string, number>()
  for (const [lane, turn] of Object.entries(state.inFlight)) {
    if (isTurnOfChat(lane, next.id)) startOf.set(lane, existing.messages.findIndex(m => m.id === turn.userMessageId))
  }
  if (!startOf.size) return next
  const threads = chatThreadIds(existing)
  const known = new Set(next.messages.map(m => m.id))
  const localOnly = existing.messages.filter((m, i) => {
    if (known.has(m.id)) return false
    const start = startOf.get(chatTurnKey(next.id, m.taskId && threads.has(m.taskId) ? m.taskId : undefined))
    return start !== undefined && (start >= 0 ? i >= start : !m.isComplete)
  })
  return localOnly.length ? { ...next, messages: [...next.messages, ...localOnly] } : next
}

/** A copy of `map` without any entry of this chat, threads included. */
function withoutChat<T>(map: Record<string, T>, chatId: string): Record<string, T> {
  const next: Record<string, T> = {}
  for (const [key, value] of Object.entries(map)) if (!isTurnOfChat(key, chatId)) next[key] = value
  return next
}

/** The thread a route sends to, or undefined when it goes to the main conversation. */
export function threadIdOfRoute(chat: Chat | undefined, taskRoute?: ChatTaskRoute): string | undefined {
  const task = chat?.tasks?.find(t => t.id === taskRoute?.taskId)
  return isThreadTask(task) ? task!.id : undefined
}

/** The last prompt the user sent in one conversation of a chat. */
function lastUserMessage(chat: Chat, threadId?: string): ChatMessage | undefined {
  const threads = new Set((chat.tasks ?? []).filter(isThreadTask).map(t => t.id))
  return [...chat.messages].reverse().find(m =>
    m.role === 'user' && (threadId ? m.taskId === threadId : !threads.has(m.taskId ?? '')))
}

function reorder(order: string[], chatId: string): string[] {
  return [chatId, ...order.filter(id => id !== chatId)]
}

const EXTERNAL_TURN_EVENTS = new Set([
  'tool_start', 'tool_end', 'info', 'stream', 'thinking',
  'bot_interaction', 'team_start', 'bot_start', 'bot_end', 'blackboard_update', 'team_end',
])

/**
 * Decide whether a live event proves that a turn started outside the renderer.
 * Post-run skill notices deliberately arrive after `done`; treating one as a
 * new turn creates an assistant stub that can never receive a terminal event.
 */
export function shouldAdoptExternalTurn(
  ev: ChatStreamEvent,
  hasPendingAssistant: boolean,
  adoptionInProgress: boolean,
): boolean {
  if (hasPendingAssistant || adoptionInProgress) return false
  if (ev.type === 'info' && ev.skillNotice) return false
  // A question marked answered or cancelled can be tidied up with no turn running.
  if (ev.type === 'bot_interaction' && ev.message.botInteraction?.status !== 'pending') return false
  return EXTERNAL_TURN_EVENTS.has(ev.type)
}

function mkBotStub(teamTurnId: string, teamName: string, mode: ChatMessage['teamMode'], id: string, step: number, bot: string, reason?: string, agent?: ChatMessage['agent'], model?: string, status: NonNullable<ChatMessage['botStatus']> = 'running'): ChatMessage {
  return { id, role: 'assistant', content: '', timestamp: Date.now(), toolCalls: [], isComplete: false, teamTurnId, teamName, teamMode: mode, step, bot, botStatus: status, advisorReason: reason, agent, model }
}

/** Keep the map free of empty arrays — an absent key and an empty queue mean
 *  the same thing, and callers test for the key. */
function setQueue(
  map: Record<string, QueuedMessage[]>,
  chatId: string,
  queue: QueuedMessage[],
): Record<string, QueuedMessage[]> {
  const next = { ...map }
  if (queue.length === 0) delete next[chatId]
  else next[chatId] = queue
  return next
}

/** Hold this chat's queue back after a stop. A chat with nothing queued has
 *  nothing to pause, so the flag is only set when prompts are actually
 *  waiting — that keeps "paused" true only while the UI has something to show. */
function pauseQueue(
  paused: Record<string, true>,
  queues: Record<string, QueuedMessage[]>,
  chatId: string,
): Record<string, true> {
  if (!queues[chatId]?.length) return unpauseQueue(paused, chatId)
  if (paused[chatId]) return paused
  return { ...paused, [chatId]: true }
}

function unpauseQueue(paused: Record<string, true>, chatId: string): Record<string, true> {
  if (!paused[chatId]) return paused
  const next = { ...paused }
  delete next[chatId]
  return next
}

/** Record which team is waiting for an answer in one conversation once its turn
 *  ends. `undefined` means the event did not say, so nothing changes. */
function withPausedTeam(chat: Chat, threadId: string | undefined, pending: Chat['pendingTeam'] | null | undefined): Chat {
  if (pending === undefined) return chat
  if (threadId) {
    return { ...chat, tasks: chat.tasks?.map(t => t.id === threadId ? { ...t, pendingTeam: pending ?? undefined } : t) }
  }
  return { ...chat, pendingTeam: pending ?? undefined }
}

export function reducer(state: State, action: Action): State {
  switch (action.type) {
    case 'loaded': {
      const chats: Record<string, Chat> = {}
      const sorted = [...action.chats].sort((a, b) => b.updatedAt - a.updatedAt)
      for (const c of sorted) {
        // A wholesale reload can land MID-TURN — linkChannel re-pulls every
        // chat, and pairing auto-link fires it while an agent is running. The
        // server's copy has no in-flight messages (they aren't persisted until
        // the turn ends), so a blind overwrite drops the assistant placeholder
        // that `completeSend` later looks up by id: the map matches nothing and
        // the finished reply is silently thrown away. Carry local-only messages
        // over for any chat with a turn in flight, same as `upsert` does.
        chats[c.id] = withRunningRows(state, c)
      }
      return { ...state, chats, order: sorted.map(c => c.id) }
    }
    case 'reconcileSettled': {
      const id = action.chat.id
      const lane = chatTurnKey(id, action.threadId)
      if (state.inFlight[lane]?.assistantMessageId !== action.assistantMessageId) return state
      const inFlight = { ...state.inFlight }
      const pendingPermissions = { ...state.pendingPermissions }
      delete inFlight[lane]
      delete pendingPermissions[lane]
      // Replace the optimistic transcript too: server message IDs differ from
      // renderer placeholders, so an upsert would leave duplicate unfinished rows.
      return {
        ...state, inFlight, pendingPermissions,
        chats: { ...state.chats, [id]: action.chat },
      }
    }
    case 'setWorkspaces':
      return { ...state, workspaces: action.workspaces }
    case 'chatRedirect': {
      const lane = chatTurnKey(action.chat.id, action.threadId)
      const inFlight = { ...state.inFlight }
      delete inFlight[lane]
      const order = state.order.includes(action.target.id) ? state.order : [action.target.id, ...state.order]
      return {
        ...state, inFlight, order,
        chats: { ...state.chats, [action.chat.id]: withRunningRows({ ...state, inFlight }, action.chat), [action.target.id]: action.target },
        selectedChatId: state.selectedChatId === action.chat.id ? action.target.id : state.selectedChatId,
        pausedQueues: pauseQueue(state.pausedQueues, state.queuedMessages, lane),
      }
    }
    case 'upsert': {
      // A refresh may arrive while a queued prompt is starting, before the
      // gateway has persisted it. Shared IDs let us retain local-only rows
      // without replaying earlier prompts or completed replies.
      const chats = { ...state.chats, [action.chat.id]: withRunningRows(state, action.chat) }
      const order = state.order.includes(action.chat.id) ? state.order : [action.chat.id, ...state.order]
      return { ...state, chats, order: reorder(order, action.chat.id) }
    }
    case 'adoptInFlight': {
      // Externally-initiated turn (quick-capture / paired channel). The fetched
      // chat already holds the persisted user message; append an empty assistant
      // stub for the live turn and open an inFlight entry so streaming/tool
      // events render and the "working" indicator shows. Idempotent: if a turn
      // is already tracked for this chat, leave it untouched.
      const lane = chatTurnKey(action.chat.id, action.threadId)
      if (state.inFlight[lane]) return state
      const lastUser = lastUserMessage(action.chat, action.threadId)
      const assistantStub: ChatMessage = {
        id: action.assistantMessageId,
        role: 'assistant',
        taskId: action.threadId ?? lastUser?.taskId,
        content: '',
        timestamp: Date.now(),
        toolCalls: [],
        isComplete: false,
      }
      const userMessageId = lastUser?.id ?? ''
      const adopted: Chat = {
        ...action.chat,
        // Another conversation of this chat can be mid-reply in this window.
        messages: [...withRunningRows(state, action.chat).messages, assistantStub],
        updatedAt: Date.now(),
      }
      const order = state.order.includes(action.chat.id) ? state.order : [action.chat.id, ...state.order]
      return {
        ...state,
        chats: { ...state.chats, [action.chat.id]: adopted },
        order: reorder(order, action.chat.id),
        inFlight: {
          ...state.inFlight,
          [lane]: { assistantMessageId: action.assistantMessageId, userMessageId, agentStatus: 'thinking' },
        },
      }
    }
    case 'patchContextPanelOpen': {
      const chat = state.chats[action.chatId]
      if (!chat) return state
      const updated: Chat = { ...chat, contextPanelOpen: action.open ?? undefined }
      return { ...state, chats: { ...state.chats, [chat.id]: updated } }
    }
    case 'patchPullRequest': {
      const chat = state.chats[action.chatId]
      if (!chat) return state
      return {
        ...state,
        chats: { ...state.chats, [chat.id]: { ...chat, pullRequest: action.pullRequest } },
      }
    }
    case 'patchSoloAdvisor': {
      const chat = state.chats[action.chatId]
      if (!chat) return state
      const updated: Chat = { ...chat, soloAdvisor: action.enabled ? true : undefined }
      return { ...state, chats: { ...state.chats, [chat.id]: updated } }
    }
    case 'patchChecklist': {
      const chat = state.chats[action.chatId]
      if (!chat) return state
      // The agent restates its whole list on every revision, so replace rather
      // than merge. updatedAt is left alone: the chat list orders by real
      // conversation activity, and a plan revision is not a new message.
      const updated: Chat = action.items.length ? { ...chat, checklist: action.items } : { ...chat }
      if (!action.items.length) delete updated.checklist
      return { ...state, chats: { ...state.chats, [chat.id]: updated } }
    }
    case 'patchTaskBrief': {
      const chat = state.chats[action.chatId]
      if (!chat) return state
      const updated: Chat = { ...chat, taskBrief: action.brief }
      return { ...state, chats: { ...state.chats, [chat.id]: updated } }
    }
    case 'permissionRequest': {
      return { ...state, pendingPermissions: { ...state.pendingPermissions, [chatTurnKey(action.chatId, action.threadId)]: action.toolNames } }
    }
    case 'dismissPermission': {
      const pp = { ...state.pendingPermissions }
      delete pp[chatTurnKey(action.chatId, action.threadId)]
      return { ...state, pendingPermissions: pp }
    }
    case 'enqueueMessage': {
      const lane = chatTurnKey(action.chatId, action.threadId)
      const queue = state.queuedMessages[lane] ?? []
      return { ...state, queuedMessages: { ...state.queuedMessages, [lane]: [...queue, action.message] } }
    }
    case 'dequeueMessage': {
      const lane = chatTurnKey(action.chatId, action.threadId)
      const queue = state.queuedMessages[lane]
      if (!queue || queue.length === 0) return state
      const queuedMessages = setQueue(state.queuedMessages, lane, queue.slice(1))
      const pausedQueues = queuedMessages[lane]
        ? state.pausedQueues
        : unpauseQueue(state.pausedQueues, lane)
      return { ...state, queuedMessages, pausedQueues }
    }
    case 'removeQueuedMessage': {
      const lane = chatTurnKey(action.chatId, action.threadId)
      const queue = state.queuedMessages[lane]
      if (!queue) return state
      const queuedMessages = setQueue(state.queuedMessages, lane, queue.filter(m => m.id !== action.id))
      // Dropping the last paused prompt ends the pause: there is nothing left
      // to resume, and a stale flag would hold back the next queue.
      const pausedQueues = queuedMessages[lane]
        ? state.pausedQueues
        : unpauseQueue(state.pausedQueues, lane)
      return { ...state, queuedMessages, pausedQueues }
    }
    case 'resumeQueue': {
      return { ...state, pausedQueues: unpauseQueue(state.pausedQueues, chatTurnKey(action.chatId, action.threadId)) }
    }
    case 'remove': {
      const chats = { ...state.chats }
      delete chats[action.chatId]
      const order = state.order.filter(id => id !== action.chatId)
      const selectedChatId = state.selectedChatId === action.chatId ? (order[0] ?? null) : state.selectedChatId
      return {
        ...state, chats, order, selectedChatId,
        inFlight: withoutChat(state.inFlight, action.chatId),
        queuedMessages: withoutChat(state.queuedMessages, action.chatId),
        pausedQueues: withoutChat(state.pausedQueues, action.chatId),
        pendingPermissions: withoutChat(state.pendingPermissions, action.chatId),
      }
    }
    case 'threadRemoved': {
      // The gateway only deletes a thread while the chat is idle, so its copy
      // is the whole truth; drop what was still waiting for the thread too.
      const lane = chatTurnKey(action.chat.id, action.threadId)
      const drop = <T,>(map: Record<string, T>): Record<string, T> => {
        if (!(lane in map)) return map
        const next = { ...map }
        delete next[lane]
        return next
      }
      return {
        ...state,
        chats: { ...state.chats, [action.chat.id]: action.chat },
        inFlight: drop(state.inFlight),
        queuedMessages: drop(state.queuedMessages),
        pausedQueues: drop(state.pausedQueues),
        pendingPermissions: drop(state.pendingPermissions),
        pendingRestores: drop(state.pendingRestores),
      }
    }
    case 'botInteraction': {
      const chat = state.chats[action.chatId]
      if (!chat) return state
      const exists = chat.messages.some(m => m.id === action.message.id)
      const messages = exists ? chat.messages.map(m => m.id === action.message.id ? action.message : m) : [...chat.messages, action.message]
      return { ...state, chats: { ...state.chats, [action.chatId]: { ...chat, messages } } }
    }
    case 'select': {
      const unreadChats = { ...state.unreadChats }
      if (action.chatId) delete unreadChats[action.chatId]
      return { ...state, selectedChatId: action.chatId, unreadChats }
    }
    case 'toggleWorkspace': {
      const collapsed = { ...state.collapsedWorkspaces }
      if (collapsed[action.workspaceName]) delete collapsed[action.workspaceName]
      else collapsed[action.workspaceName] = true
      return { ...state, collapsedWorkspaces: collapsed }
    }
    case 'expandWorkspace': {
      // A newly created chat should be visible right away, so uncollapse the
      // workspace it landed in.
      if (!state.collapsedWorkspaces[action.workspaceName]) return state
      const collapsed = { ...state.collapsedWorkspaces }
      delete collapsed[action.workspaceName]
      return { ...state, collapsedWorkspaces: collapsed }
    }
    case 'tasksUpdated': {
      const chat = state.chats[action.chatId]
      if (!chat) return state
      return { ...state, chats: { ...state.chats, [chat.id]: { ...chat, tasks: action.tasks } } }
    }
    case 'startSend': {
      const chat = state.chats[action.chatId]
      if (!chat) return state
      const assistantStub: ChatMessage = {
        id: action.assistantMessageId,
        role: 'assistant',
        taskId: action.userMessage.taskId,
        content: '',
        timestamp: Date.now(),
        toolCalls: [],
        isComplete: false,
        ...(chat.selection.type === 'bot' ? { bot: chat.selection.name } : {}),
        // Provisional identity so the header exists while the reply streams
        // instead of appearing only once `done` lands. The caller passes the
        // resolved agent/model (per-chat → bot → gateway default); the
        // chat's own overrides are the fallback for senders without that
        // context. `completeSend` overwrites both with what actually ran.
        agent: action.agent ?? chat.agent,
        model: action.model ?? chat.model,
      }
      const updated: Chat = {
        ...chat,
        messages: [...chat.messages, action.userMessage, assistantStub],
        updatedAt: Date.now(),
      }
      // Last turn's task list describes last turn's task. Showing it against a
      // new prompt would report progress on work nobody asked for again. The
      // list belongs to the main conversation, so a thread leaves it alone.
      if (!action.threadId) delete updated.checklist
      return {
        ...state,
        chats: { ...state.chats, [chat.id]: updated },
        order: reorder(state.order, chat.id),
        inFlight: {
          ...state.inFlight,
          [chatTurnKey(chat.id, action.threadId)]: {
            assistantMessageId: action.assistantMessageId,
            userMessageId: action.userMessage.id,
            agentStatus: 'thinking',
          },
        },
      }
    }
    case 'thinkingToken': {
      const chat = state.chats[action.chatId]
      if (!chat) return state
      const lane = chatTurnKey(action.chatId, action.threadId)
      const fl = state.inFlight[lane]
      const targetId = action.messageId ?? fl?.assistantMessageId
      if (!targetId) return state
      const nextFl: InFlight | undefined = fl ? { ...fl, agentStatus: 'thinking' } : undefined
      if (nextFl) {
        if (action.step === undefined) {
          nextFl.thinking = (fl!.thinking ?? '') + action.token
        } else {
          nextFl.thinkingByStep = { ...(fl!.thinkingByStep ?? {}), [action.step]: (fl!.thinkingByStep?.[action.step] ?? '') + action.token }
        }
      }
      const messages = chat.messages.map(m =>
        m.id === targetId
          ? { ...m, thinking: nextFl?.thinking ?? m.thinking, thinkingByStep: nextFl?.thinkingByStep ?? m.thinkingByStep }
          : m
      )
      return {
        ...state,
        chats: { ...state.chats, [chat.id]: { ...chat, messages, updatedAt: Date.now() } },
        ...(nextFl ? { inFlight: { ...state.inFlight, [lane]: nextFl } } : {}),
      }
    }
    case 'streamToken': {
      const chat = state.chats[action.chatId]
      if (!chat) return state
      const lane = chatTurnKey(action.chatId, action.threadId)
      const fl = state.inFlight[lane]
      const targetId = action.messageId ?? fl?.assistantMessageId
      if (!targetId) return state
      const messages = chat.messages.map(m =>
        m.id === targetId ? { ...m, content: m.content + action.token } : m
      )
      return {
        ...state,
        chats: { ...state.chats, [chat.id]: { ...chat, messages, updatedAt: Date.now() } },
        ...(fl ? { inFlight: { ...state.inFlight, [lane]: { ...fl, agentStatus: 'writing' } } } : {}),
      }
    }
    case 'toolCall': {
      const chat = state.chats[action.chatId]
      if (!chat) return state
      const lane = chatTurnKey(action.chatId, action.threadId)
      const fl = state.inFlight[lane]
      const targetId = action.messageId ?? fl?.assistantMessageId
      if (!targetId) return state
      const messages = chat.messages.map(m =>
        m.id === targetId
          ? { ...m, toolCalls: [...(m.toolCalls ?? []), action.entry] }
          : m
      )
      return {
        ...state,
        chats: { ...state.chats, [chat.id]: { ...chat, messages, updatedAt: Date.now() } },
        ...(fl ? { inFlight: { ...state.inFlight, [lane]: { ...fl, agentStatus: action.status } } } : {}),
      }
    }
    case 'teamStart': {
      const chat = state.chats[action.chatId]
      if (!chat) return state
      const initialStatus = action.mode === 'roundtable' ? 'running' : 'pending'
      const stubs = (action.bots ?? []).map(w => mkBotStub(action.teamTurnId, action.teamName, action.mode, w.messageId, w.step, w.bot, undefined, w.agent, w.model, initialStatus))
      stubs.forEach(stub => { stub.taskId = action.taskId })
      const existing = new Set(chat.messages.map(m => m.id))
      // A normal send starts with a generic assistant placeholder. Once the
      // gateway identifies the turn as a team run, the bot messages replace
      // that placeholder; leaving it behind creates the empty bubble above the
      // team group (and later a duplicate combined transcript).
      const placeholderId = state.inFlight[chatTurnKey(action.chatId, action.threadId)]?.assistantMessageId
      const messages = [
        ...chat.messages.filter(m => m.id !== placeholderId),
        ...stubs.filter(s => !existing.has(s.id)),
      ]
      return { ...state, chats: { ...state.chats, [chat.id]: { ...chat, messages, updatedAt: Date.now() } } }
    }
    case 'botStart': {
      const chat = state.chats[action.chatId]
      if (!chat) return state
      if (chat.messages.some(m => m.id === action.messageId)) {
        const messages = chat.messages.map(m => m.id === action.messageId ? {
          ...m, botStatus: 'running' as const, isComplete: false,
          ...(action.reason ? { advisorReason: action.reason } : {}),
          ...(action.agent ? { agent: action.agent } : {}),
          ...(action.model ? { model: action.model } : {}),
        } : m)
        return { ...state, chats: { ...state.chats, [chat.id]: { ...chat, messages, updatedAt: Date.now() } } }
      }
      const teamName = chat.messages.find(m => m.teamTurnId === action.teamTurnId)?.teamName ?? (chat.selection.type === 'team' ? chat.selection.name ?? '' : '')
      const mode = chat.messages.find(m => m.teamTurnId === action.teamTurnId)?.teamMode ?? 'auto'
      const stub = mkBotStub(action.teamTurnId, teamName, mode, action.messageId, action.step, action.bot, action.reason, action.agent, action.model)
      stub.taskId = action.taskId
      const placeholderId = state.inFlight[chatTurnKey(action.chatId, action.threadId)]?.assistantMessageId
      const messages = [...chat.messages.filter(m => m.id !== placeholderId), stub]
      return { ...state, chats: { ...state.chats, [chat.id]: { ...chat, messages, updatedAt: Date.now() } } }
    }
    case 'botEnd': {
      const chat = state.chats[action.chatId]
      if (!chat) return state
      const messages = chat.messages.map(m => m.id === action.messageId ? { ...m, botStatus: action.status, isComplete: action.status !== 'running', botFailureReason: action.failureReason, botNextUserAction: action.nextUserAction,
        ...(action.content !== undefined ? { content: action.content } : {}),
        // A fallback agent answered: show who actually did, like a single-agent turn.
        ...(action.agent ? { agent: action.agent } : {}), ...(action.model ? { model: action.model } : {}), ...(action.fallback ? { fallback: action.fallback } : {}), ...(action.authRequired ? { authRequired: action.authRequired } : {}) } : m)
      return { ...state, chats: { ...state.chats, [chat.id]: { ...chat, messages, updatedAt: Date.now() } } }
    }
    case 'blackboardUpdate': {
      const chat = state.chats[action.chatId]
      if (!chat) return state
      const messages = chat.messages.map(message =>
        message.id === action.messageId && message.teamTurnId === action.teamTurnId
          ? { ...message, teamBlackboard: action.blackboard }
          : message
      )
      return { ...state, chats: { ...state.chats, [chat.id]: { ...chat, messages, updatedAt: Date.now() } } }
    }
    case 'teamFinal': {
      const chat = state.chats[action.chatId]
      if (!chat || !action.message.teamFinal) return state
      const placeholder = state.inFlight[chatTurnKey(action.chatId, action.threadId)]?.assistantMessageId
      const messages = chat.messages.filter(m => m.id !== placeholder)
      const existing = messages.findIndex(m => m.id === action.message.id || (m.teamFinal && m.teamTurnId === action.message.teamTurnId))
      if (existing >= 0) messages[existing] = action.message
      else messages.push(action.message)
      return { ...state, chats: { ...state.chats, [chat.id]: { ...chat, messages, updatedAt: Date.now() } } }
    }
    case 'teamEnd': {
      const chat = state.chats[action.chatId]
      if (!chat) return state
      const target = [...chat.messages].reverse().find(message => message.teamTurnId === action.teamTurnId)
      if (!target) return state
      const messages = chat.messages.map(message => message.id === target.id ? { ...message, teamSummary: action.summary } : message)
      return { ...state, chats: { ...state.chats, [chat.id]: { ...chat, messages, ...(action.taskBrief ? { taskBrief: action.taskBrief } : {}), updatedAt: Date.now() } } }
    }
    case 'queued': {
      const lane = chatTurnKey(action.chatId, action.threadId)
      const fl = state.inFlight[lane]
      if (!fl) return state
      return {
        ...state,
        inFlight: { ...state.inFlight, [lane]: { ...fl, queuedPosition: action.position } },
      }
    }
    case 'completeSend': {
      const chat = state.chats[action.chatId]
      if (!chat) return state
      let messages: ChatMessage[]
      if (action.teamTurnId) {
        const teamMessages = chat.messages.filter(m => m.teamTurnId === action.teamTurnId)
        const firstBot = teamMessages.find(m => m.bot)
        messages = chat.messages.filter(m => m.id !== action.assistantMessageId)
        // Keep the team wrap-up/whiteboard as group metadata rather than a
        // standalone assistant bubble. An empty response needs no footer.
        if (action.content.trim() && !teamMessages.some(m => m.teamFinal)) {
          messages = [...messages, {
            id: action.assistantMessageId,
            role: 'assistant',
            content: action.content,
            attachments: action.attachments,
            timestamp: Date.now(),
            toolCalls: [],
            isComplete: true,
            tokens: action.tokens,
            memoryUsed: action.memoryUsed, durationSec: action.durationSec,
            agent: action.agent,
            model: action.model,
            choices: action.choices,
            userQuestion: action.userQuestion,
            fallback: action.fallback,
            teamTurnId: action.teamTurnId,
            teamName: firstBot?.teamName,
            teamMode: firstBot?.teamMode,
          }]
        }
        if (action.memoryUsed?.length) {
          const last = messages.filter(m => m.teamTurnId === action.teamTurnId).pop();
          if (last) messages = messages.map(m => m.id === last.id ? { ...m, memoryUsed: action.memoryUsed } : m);
        }
      } else if (chat.messages.some(m => m.id === action.assistantMessageId)) {
        messages = chat.messages.map(m =>
          m.id === action.assistantMessageId
            // `?? m.thinking` rather than a plain assignment: thinking that
            // already streamed in through thinkingToken must not be wiped by a
            // done event that carries none.
            ? { ...m, ...(action.bot ? { bot: action.bot, botStatus: action.botStatus } : {}), content: action.content, attachments: action.attachments, thinking: action.thinking ?? m.thinking, tokens: action.tokens, memoryUsed: action.memoryUsed, durationSec: action.durationSec, agent: action.agent, model: action.model, isComplete: true, choices: action.choices, userQuestion: action.userQuestion, fallback: action.fallback, ...(action.authRequired ? { authRequired: action.authRequired, failed: true } : {}), ...(action.folderMissing ? { folderMissing: action.folderMissing, failed: true } : {}) }
            : m
        )
      } else {
        // The placeholder is gone (a mid-turn reload replaced this chat). Show
        // the reply anyway rather than dropping the whole turn on the floor.
        messages = [...chat.messages, {
          id: action.assistantMessageId,
          role: 'assistant',
          content: action.content,
          attachments: action.attachments,
          bot: action.bot,
          botStatus: action.botStatus,
          thinking: action.thinking,
          timestamp: Date.now(),
          toolCalls: [],
          isComplete: true,
          tokens: action.tokens,
          memoryUsed: action.memoryUsed, durationSec: action.durationSec,
          agent: action.agent,
          model: action.model,
          choices: action.choices,
          userQuestion: action.userQuestion,
          fallback: action.fallback,
          ...(action.authRequired ? { authRequired: action.authRequired, failed: true } : {}),
          ...(action.folderMissing ? { folderMissing: action.folderMissing, failed: true } : {}),
        }]
      }
      if (action.taskId !== undefined) {
        const userId = state.inFlight[chatTurnKey(action.chatId, action.threadId)]?.userMessageId
        messages = messages.map(message => message.id === userId || message.id === action.assistantMessageId
          ? { ...message, taskId: action.taskId ?? undefined } : message)
      }
      const updatedChat: Chat = withPausedTeam({ ...chat, messages, ...(action.tasks ? { tasks: action.tasks } : {}), updatedAt: Date.now() }, action.threadId, action.pendingTeam)
      if (action.title) updatedChat.title = action.title
      const inFlight = { ...state.inFlight }
      delete inFlight[chatTurnKey(action.chatId, action.threadId)]
      const unreadChats = state.selectedChatId !== action.chatId
        ? { ...state.unreadChats, [action.chatId]: 'done' as const }
        : state.unreadChats
      return {
        ...state,
        chats: { ...state.chats, [chat.id]: updatedChat },
        order: reorder(state.order, chat.id),
        inFlight,
        unreadChats,
      }
    }
    case 'stoppedSend': {
      const lane = chatTurnKey(action.chatId, action.threadId)
      const chat = state.chats[action.chatId]
      const fl = state.inFlight[lane]
      // The pause holds even when the turn is already gone from local state —
      // a stop is a stop, and the queue must not run on without it.
      const paused = pauseQueue(state.pausedQueues, state.queuedMessages, lane)
      if (!chat || !fl) return paused === state.pausedQueues ? state : { ...state, pausedQueues: paused }
      // Drop both the user prompt and the assistant placeholder for this turn.
      // The prompt text is stashed in pendingRestores so ChatTab can lift it
      // back into the input box.
      const messages = chat.messages.filter(m =>
        m.id !== fl.userMessageId && m.id !== fl.assistantMessageId
      )
      const inFlight = { ...state.inFlight }
      delete inFlight[lane]
      return {
        ...state,
        chats: { ...state.chats, [chat.id]: withPausedTeam({ ...chat, messages, updatedAt: Date.now() }, action.threadId, action.pendingTeam) },
        inFlight,
        // An interrupt means "stop", so anything queued behind this turn is
        // paused rather than fired the instant the turn clears. The prompts
        // are kept; the user resumes them or drops them one by one.
        pausedQueues: paused,
        pendingRestores: { ...state.pendingRestores, [lane]: action.text },
        pendingRestoreTasks: { ...state.pendingRestoreTasks, [lane]: chat.messages.find(m => m.id === fl.userMessageId)?.taskId ?? null },
      }
    }
    case 'clearInFlight': {
      const lane = chatTurnKey(action.chatId, action.threadId)
      // Same rule as 'stoppedSend': this only fires from Stop/Escape, and a
      // stop must not let the next queued prompt fire the instant the turn
      // clears.
      const pausedQueues = pauseQueue(state.pausedQueues, state.queuedMessages, lane)
      if (!state.inFlight[lane]) return { ...state, pausedQueues }
      const inFlight = { ...state.inFlight }
      delete inFlight[lane]
      return { ...state, inFlight, pausedQueues }
    }
    case 'clearRestore': {
      const lane = chatTurnKey(action.chatId, action.threadId)
      if (!(lane in state.pendingRestores)) return state
      const pendingRestores = { ...state.pendingRestores }
      delete pendingRestores[lane]
      const pendingRestoreTasks = { ...state.pendingRestoreTasks }
      delete pendingRestoreTasks[lane]
      return { ...state, pendingRestores, pendingRestoreTasks }
    }
    case 'errorSend': {
      const chat = state.chats[action.chatId]
      if (!chat) return state
      const messages = chat.messages.map(m =>
        m.id === action.assistantMessageId
          ? { ...m, content: action.error, isComplete: true, ...(m.bot ? { botStatus: 'failed' as const } : {}) }
          : m
      )
      // Team startup removes the generic assistant stub. Keep terminal errors
      // visible even when there is no longer a message with that id.
      if (!messages.some(m => m.id === action.assistantMessageId)) {
        messages.push({ id: action.assistantMessageId, role: 'assistant', taskId: action.threadId, content: action.error, timestamp: Date.now(), isComplete: true })
      }
      const inFlight = { ...state.inFlight }
      delete inFlight[chatTurnKey(action.chatId, action.threadId)]
      const unreadChats = { ...state.unreadChats }
      if (state.selectedChatId !== action.chatId) unreadChats[action.chatId] = 'error'
      return {
        ...state,
        chats: { ...state.chats, [chat.id]: withPausedTeam({ ...chat, messages, updatedAt: Date.now() }, action.threadId, action.pendingTeam) },
        inFlight,
        unreadChats,
      }
    }
    default:
      return state
  }
}

interface ChatsContextValue {
  state: State
  openBot: (name: string, select?: boolean) => Promise<Chat>
  createBotGroup: (title: string, members: string[], select?: boolean) => Promise<Chat>
  createChat: (workspaceName: string) => Promise<Chat>
  selectChat: (chatId: string | null) => void
  /** Fetch a chat by id (works for hidden automation chats) and select it. */
  openChatById: (chatId: string) => Promise<void>
  renameChat: (chatId: string, title: string) => Promise<void>
  deleteChat: (chatId: string) => Promise<void>
  setSelection: (chatId: string, selection: ChatSelection) => Promise<void>
  setAgentModel: (chatId: string, agent: string | null, model: string | null) => Promise<void>
  setEffort: (chatId: string, effort: string | null) => Promise<void>
  setWorkingDir: (chatId: string, dir: string | null) => Promise<void>
  setExecutionMode: (chatId: string, mode: 'shared-checkout' | 'isolated-worktree') => Promise<Chat>
  bindWorktree: (chatId: string, worktreePath: string, expectedBranch?: string) => Promise<Chat>
  createWorktree: (chatId: string, name: string) => Promise<Chat>
  setPullRequest: (chatId: string, pullRequest: NonNullable<Chat['pullRequest']>) => Promise<void>
  /** Undo (or redo) the file changes of a turn and every later turn. */
  undoTurn: (chatId: string, userMessageId: string) => Promise<Chat>
  redoTurn: (chatId: string, userMessageId: string) => Promise<Chat>
  setContextPanelOpen: (chatId: string, open: boolean | null) => Promise<void>
  setSoloAdvisor: (chatId: string, enabled: boolean) => Promise<void>
  generateTaskBrief: (chatId: string) => Promise<TaskBrief | null>
  linkChannel: (chatId: string, channel: 'telegram' | 'discord' | 'imessage', channelUserId: string) => Promise<void>
  unlinkChannel: (chatId: string, channel: 'telegram' | 'discord' | 'imessage', channelUserId: string) => Promise<void>
  /** `identity` is the agent/model the caller resolved for this chat; it seeds
   *  the turn header while the reply streams. Omit it and the chat's own
   *  overrides are used instead. */
  sendMessage: (chatId: string, text: string, attachments?: FileAttachment[], identity?: { agent?: ChatMessage['agent']; model?: string }, taskRoute?: ChatTaskRoute) => Promise<void>
  createTask: (chatId: string, title: string) => Promise<string>
  /** Starts a thread branched from a message; resolves to the thread's id. */
  createThread: (chatId: string, anchorMessageId: string, title: string) => Promise<string>
  renameThread: (chatId: string, threadId: string, title: string) => Promise<void>
  /** Deletes a thread and everything said in it. Refused while the chat runs. */
  deleteThread: (chatId: string, threadId: string) => Promise<void>
  /** The calls below act on the main conversation, or on one thread when
   *  `threadId` is given: each has its own turn, queue and permission ask. */
  stopChat: (chatId: string, threadId?: string) => Promise<void>
  /** Drop a prompt that is still waiting behind the running turn. */
  removeQueuedMessage: (chatId: string, id: string, threadId?: string) => void
  resumeQueue: (chatId: string, threadId?: string) => void
  resolvePermission: (chatId: string, allow: boolean, threadId?: string) => Promise<void>
  clearRestore: (chatId: string, threadId?: string) => void
  toggleWorkspace: (workspaceName: string) => void
  refreshWorkspaces: () => Promise<void>
  refreshChats: () => Promise<void>
}

const ChatsContext = createContext<ChatsContextValue | null>(null)

const LS_ACTIVE = 'codey.activeChatId'
const LS_COLLAPSED = 'codey.collapsedWorkspaces'

export const ChatsProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [state, dispatch] = useReducer(reducer, {
    chats: {},
    order: [],
    selectedChatId: null,
    inFlight: {},
    collapsedWorkspaces: (() => {
      try { return JSON.parse(localStorage.getItem(LS_COLLAPSED) ?? '{}') } catch { return {} }
    })(),
    workspaces: [],
    pendingRestores: {},
    unreadChats: {},
    pendingPermissions: {},
    queuedMessages: {},
    pausedQueues: {},
  })

  const pendingAssistantId = useRef<Record<string, string>>({})
  /** Replies of turns this window did not start: the gateway saved those under
   *  ids of its own. */
  const adoptedReplies = useRef(new Set<string>())
  const resolvingPermissions = useRef<Set<string>>(new Set())
  // Chats whose externally-initiated turn we are mid-adopting (chats.get in
  // flight). Prevents duplicate fetches and lets a fast terminal event cancel
  // a pending adoption (see onEvent).
  const adopting = useRef<Set<string>>(new Set())

  useEffect(() => {
    ;(async () => {
      const [chats, workspaces] = await Promise.all([
        apiService.chats.list(),
        apiService.getWorkspaces(),
      ])
      dispatch({ type: 'loaded', chats })
      dispatch({ type: 'setWorkspaces', workspaces })
      const mode = readSidebarMode(localStorage.getItem(SIDEBAR_MODE_KEY))
      const stored = localStorage.getItem(`codey.sidebarChat.${mode}`) ?? localStorage.getItem(LS_ACTIVE)
      const initial = nextChatForSidebar(Object.fromEntries(chats.map(chat => [chat.id, chat])), chats.map(chat => chat.id), mode, stored)
      if (initial) dispatch({ type: 'select', chatId: initial })
    })()
  }, [])

  const selectedSidebarMode = state.selectedChatId && state.chats[state.selectedChatId]?.botChat ? 'bots' : 'workspaces'
  useEffect(() => {
    if (state.selectedChatId) {
      localStorage.setItem(LS_ACTIVE, state.selectedChatId)
      localStorage.setItem(`codey.sidebarChat.${selectedSidebarMode}`, state.selectedChatId)
    } else localStorage.removeItem(LS_ACTIVE)
  }, [state.selectedChatId, selectedSidebarMode])

  useEffect(() => {
    localStorage.setItem(LS_COLLAPSED, JSON.stringify(state.collapsedWorkspaces))
  }, [state.collapsedWorkspaces])

  useEffect(() => {
    const off = apiService.chats.onEvent((ev: ChatStreamEvent) => {
      if (ev.type === 'chat_redirect') {
        const lane = chatTurnKey(ev.chatId, ev.threadId)
        delete pendingAssistantId.current[lane]
        adopting.current.delete(lane)
        dispatch({ type: 'chatRedirect', threadId: ev.threadId, chat: ev.chat, target: ev.target })
        return
      }
      // A thread's events carry its id; they drive that thread's own turn and
      // leave a main-conversation turn running beside it alone.
      const threadId = ev.threadId
      const lane = chatTurnKey(ev.chatId, threadId)
      // Adopt turns started outside the renderer (quick-capture, paired
      // channels). Such chats have no local inFlight entry, so every live event
      // below would be dropped until 'done'. On the first live event, fetch the
      // chat (its user message is already persisted) and open an inFlight entry
      // so streaming/tool events render and the "working" indicator shows.
      if (shouldAdoptExternalTurn(
        ev,
        !!pendingAssistantId.current[lane],
        adopting.current.has(lane),
      )) {
        adopting.current.add(lane)
        apiService.chats.get(ev.chatId)
          .then(chat => {
            // A terminal event may have won the race and cancelled adoption.
            if (!adopting.current.has(lane)) return
            const assistantMessageId = `asst-${Date.now()}-${Math.random()}`
            pendingAssistantId.current[lane] = assistantMessageId
            adoptedReplies.current.add(assistantMessageId)
            dispatch({ type: 'adoptInFlight', chat, assistantMessageId, threadId })
          })
          .catch(() => { adopting.current.delete(lane) })
      }

      switch (ev.type) {
        case 'queued':
          dispatch({ type: 'queued', threadId, chatId: ev.chatId, position: ev.position })
          break
        case 'tool_start':
          dispatch({
            type: 'toolCall',
            threadId,
            chatId: ev.chatId,
            entry: { id: `tc-${Date.now()}-${Math.random()}`, type: 'tool_start', tool: ev.tool, message: ev.message, input: ev.input, callId: ev.callId },
            status: activityForTool(ev.tool),
            messageId: ev.messageId,
          })
          break
        case 'tool_end':
          dispatch({
            type: 'toolCall',
            threadId,
            chatId: ev.chatId,
            entry: {
              id: `tc-${Date.now()}-${Math.random()}`, type: 'tool_end', tool: ev.tool, message: ev.message, output: ev.output, callId: ev.callId, failed: ev.failed,
              ...(ev.writes?.length ? { writes: ev.writes } : {}),
              ...(ev.writeDiffs?.length ? { writeDiffs: ev.writeDiffs } : {}),
            },
            // Hold the tool's own activity rather than snapping back to
            // "Working": the label would flicker between every paired event.
            status: activityForTool(ev.tool),
            messageId: ev.messageId,
          })
          break
        case 'checklist':
          // State, not a tool row: it never enters the message transcript.
          dispatch({ type: 'patchChecklist', chatId: ev.chatId, items: ev.items })
          break
        case 'info':
          if (ev.skillNotice) {
            // The post-run pass mutates/persists the completed assistant's
            // toolCalls before emitting this notice. Refresh that completed
            // message; never manufacture a new in-flight assistant turn.
            apiService.chats.get(ev.chatId)
              .then(chat => dispatch({ type: 'upsert', chat }))
              .catch(() => {})
          } else {
            dispatch({
              type: 'toolCall',
              threadId,
              chatId: ev.chatId,
              entry: { id: `tc-${Date.now()}-${Math.random()}`, type: 'info', message: ev.message },
              status: 'working',
            })
          }
          break
        case 'stream':
          dispatch({ type: 'streamToken', threadId, chatId: ev.chatId, token: ev.token, messageId: ev.messageId })
          break
        case 'thinking':
          dispatch({ type: 'thinkingToken', threadId, chatId: ev.chatId, token: ev.token, step: ev.step, messageId: ev.messageId })
          break
        case 'team_start':
          dispatch({ type: 'teamStart', threadId, taskId: ev.taskId, chatId: ev.chatId, teamTurnId: ev.teamTurnId, teamName: ev.teamName, mode: ev.mode, bots: ev.bots })
          break
        case 'bot_interaction':
          dispatch({ type: 'botInteraction', chatId: ev.chatId, message: ev.message })
          break
        case 'bot_start':
          dispatch({ type: 'botStart', threadId, taskId: ev.taskId, chatId: ev.chatId, teamTurnId: ev.teamTurnId, messageId: ev.messageId, step: ev.step, bot: ev.bot, agent: ev.agent, model: ev.model, reason: ev.reason })
          break
        case 'bot_end':
          dispatch({ type: 'botEnd', chatId: ev.chatId, messageId: ev.messageId, step: ev.step, status: ev.status, content: ev.content, failureReason: ev.failureReason, nextUserAction: ev.nextUserAction, agent: ev.agent, model: ev.model, fallback: ev.fallback, authRequired: ev.authRequired })
          break
        case 'blackboard_update':
          dispatch({ type: 'blackboardUpdate', chatId: ev.chatId, teamTurnId: ev.teamTurnId, messageId: ev.messageId, blackboard: ev.blackboard })
          break
        case 'team_final':
          dispatch({ type: 'teamFinal', threadId, chatId: ev.chatId, message: ev.message })
          break
        case 'team_end':
          dispatch({ type: 'teamEnd', chatId: ev.chatId, teamTurnId: ev.teamTurnId, summary: ev.summary, taskBrief: ev.taskBrief })
          break
        case 'workspace_ready':
          apiService.chats.get(ev.chatId)
            .then(chat => dispatch({ type: 'upsert', chat }))
            .catch(() => {})
          break
        case 'done': {
          adopting.current.delete(lane)
          const asstId = pendingAssistantId.current[lane]
          if (asstId) {
            dispatch({
              type: 'completeSend',
              pendingTeam: ev.pendingTeam,
              threadId,
              taskId: ev.taskId,
              tasks: ev.tasks,
              chatId: ev.chatId,
              assistantMessageId: asstId,
              content: ev.response,
              attachments: ev.attachments,
              bot: ev.bot,
              botStatus: ev.botStatus,
              // The agent may report thinking only at the end rather than
              // streaming it (claude-code does exactly that when the deltas
              // arrive as whole assistant blocks). Without this the renderer
              // has no thinking for those turns even though the gateway
              // persisted it, so the disclosure never appears until refetch.
              thinking: ev.thinking,
              tokens: ev.tokens,
              memoryUsed: ev.memoryUsed, durationSec: ev.durationSec,
              agent: ev.agent,
              model: ev.model,
              title: ev.title,
              choices: ev.choices,
              userQuestion: ev.userQuestion,
              fallback: ev.fallback,
              authRequired: ev.authRequired,
              folderMissing: ev.folderMissing,
              teamTurnId: ev.teamTurnId,
            })
            delete pendingAssistantId.current[lane]
            // Swap the made-up id for the saved one: a thread started from this
            // reply, or an undo, names the message by it.
            if (adoptedReplies.current.delete(asstId)) {
              apiService.chats.get(ev.chatId)
                .then(chat => dispatch({ type: 'upsert', chat }))
                .catch(() => {})
            }
          } else {
            // Channel-driven turn (no Mac-side placeholder). Re-fetch the chat
            // so the new user + assistant messages show up in the sidebar/view.
            apiService.chats.get(ev.chatId)
              .then(chat => dispatch({ type: 'upsert', chat }))
              .catch(() => {})
          }
          break
        }
        case 'stopped': {
          adopting.current.delete(lane)
          dispatch({ type: 'stoppedSend', threadId, chatId: ev.chatId, text: ev.text, pendingTeam: ev.pendingTeam })
          delete pendingAssistantId.current[lane]
          break
        }
        case 'error': {
          adopting.current.delete(lane)
          const asstId = pendingAssistantId.current[lane]
          if (asstId) {
            dispatch({ type: 'errorSend', threadId, chatId: ev.chatId, assistantMessageId: asstId, error: ev.message, pendingTeam: ev.pendingTeam })
            delete pendingAssistantId.current[lane]
          } else {
            apiService.chats.get(ev.chatId)
              .then(chat => dispatch({ type: 'upsert', chat }))
              .catch(() => {})
          }
          break
        }
        case 'permission_denials': {
          const toolNames = [...new Set(ev.denials.map(d => d.toolName))]
          dispatch({ type: 'permissionRequest', threadId, chatId: ev.chatId, toolNames })
          break
        }
      }
    })
    return off
  }, [])

  useEffect(() => {
    const off = window.codey.notify.onOpenChat(({ chatId, threadId }) => {
      if (threadId) requestThread(chatId, threadId)
      dispatch({ type: 'select', chatId })
    })
    return off
  }, [])

  // The reducer state as of the last render, for callbacks that must not take
  // `state` as a dependency (sendMessage is handed to children and would churn).
  const stateRef = useRef(state)
  stateRef.current = state

  useEffect(() => {
    let disposed = false
    let checking = false
    const reconcile = async () => {
      if (checking || disposed) return
      checking = true
      try {
        await Promise.all(Object.entries(pendingAssistantId.current).map(async ([lane, assistantMessageId]) => {
          try {
            const chatId = turnKeyChatId(lane)
            const chat = await apiService.chats.settled(chatId)
            // A terminal event or a new send may have overtaken this IPC reply.
            if (!chat || disposed || pendingAssistantId.current[lane] !== assistantMessageId) return
            delete pendingAssistantId.current[lane]
            adopting.current.delete(lane)
            dispatch({ type: 'reconcileSettled', chat, assistantMessageId, threadId: lane === chatId ? undefined : lane.slice(chatId.length + 1) })
          } catch { /* Keep the run visible until the next recovery event. */ }
        }))
      } finally { checking = false }
    }
    const onVisible = () => { if (!document.hidden) void reconcile() }
    // A wake can happen without a focus/visibility transition. Each recovery
    // event checks once; active turns continue through their normal stream.
    const offResume = window.codey.chats.onResume(() => { void reconcile() })
    const onOnline = () => { void reconcile() }
    window.addEventListener('focus', onVisible)
    window.addEventListener('online', onOnline)
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      disposed = true
      offResume()
      window.removeEventListener('focus', onVisible)
      window.removeEventListener('online', onOnline)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [])

  const deliverMessage = useCallback(async (
    chatId: string,
    text: string,
    attachments?: FileAttachment[],
    identity?: { agent?: ChatMessage['agent']; model?: string },
    taskRoute?: ChatTaskRoute,
  ) => {
    const assistantMessageId = `asst-${Date.now()}-${Math.random()}`
    const userMessage: ChatMessage = {
      id: `user-${Date.now()}-${Math.random()}`,
      role: 'user',
      taskId: taskRoute?.taskId ?? undefined,
      replyToMessageId: taskRoute?.replyToMessageId,
      content: text,
      timestamp: Date.now(),
      attachments: attachments && attachments.length > 0 ? attachments : undefined,
      isComplete: true,
    }
    const threadId = threadIdOfRoute(stateRef.current.chats[chatId], taskRoute)
    const lane = chatTurnKey(chatId, threadId)
    pendingAssistantId.current[lane] = assistantMessageId
    dispatch({ type: 'startSend', threadId, chatId, userMessage, assistantMessageId, agent: identity?.agent, model: identity?.model })
    try {
      await apiService.chats.send(chatId, text, attachments, taskRoute, { userMessageId: userMessage.id, assistantMessageId })
    } catch (err) {
      if (pendingAssistantId.current[lane] === assistantMessageId) {
        dispatch({ type: 'errorSend', threadId, chatId, assistantMessageId, error: `Error: ${(err as Error).message}` })
        delete pendingAssistantId.current[lane]
      }
    }
  }, [])

  // Typing while the agent works does not block and does not interrupt: the
  // prompt joins a per-chat queue and is delivered when the turn finishes.
  const sendMessage = useCallback(async (
    chatId: string,
    text: string,
    attachments?: FileAttachment[],
    identity?: { agent?: ChatMessage['agent']; model?: string },
    taskRoute?: ChatTaskRoute,
  ) => {
    const chat = stateRef.current.chats[chatId]
    if (!chat) throw new Error('Chat not found.')
    // Automatic routing happens when the queued message runs, using the latest context.
    // Explicit reply/retry routes retain their original destination.
    if (taskRoute?.taskId !== undefined || taskRoute?.replyToMessageId) {
      const resolved = resolveChatTask(chat, text, taskRoute)
      if (resolved.kind === 'invalid') throw new Error(resolved.message)
    }
    // Each conversation waits only for itself: a thread's prompt goes out
    // while the main conversation is still working, and the other way round.
    const threadId = threadIdOfRoute(chat, taskRoute)
    const lane = chatTurnKey(chatId, threadId)
    const busy = !!stateRef.current.inFlight[lane] || (stateRef.current.queuedMessages[lane]?.length ?? 0) > 0
    // Sending again is how you say "carry on": a queue paused by a stop starts
    // moving once more, with the new prompt at the back of it.
    if (stateRef.current.pausedQueues[lane]) dispatch({ type: 'resumeQueue', chatId, threadId })
    if (busy) {
      dispatch({
        type: 'enqueueMessage',
        threadId,
        chatId,
        message: { id: `q-${Date.now()}-${Math.random()}`, text, attachments, identity, taskRoute },
      })
      return
    }
    await deliverMessage(chatId, text, attachments, identity, taskRoute)
  }, [deliverMessage])

  // Drain: one queued prompt per idle chat, per pass. `draining` guards against
  // a second pass firing the same head before `startSend` lands in state.
  const draining = useRef<Set<string>>(new Set())
  useEffect(() => {
    // The turn is on its way: from here the running turn itself holds the queue.
    // Waiting for the send call to return instead would hold it past the turn's
    // end, and nothing would look at the queue again.
    for (const lane of draining.current) if (state.inFlight[lane]) draining.current.delete(lane)
    // readyDeliveries walks the queues by their key: one per conversation.
    for (const { chatId: lane, message } of readyDeliveries(state.queuedMessages, state.inFlight, draining.current, state.pausedQueues)) {
      const chatId = turnKeyChatId(lane)
      draining.current.add(lane)
      dispatch({ type: 'dequeueMessage', chatId, threadId: lane === chatId ? undefined : lane.slice(chatId.length + 1) })
      void deliverMessage(chatId, message.text, message.attachments, message.identity, message.taskRoute)
        .finally(() => { draining.current.delete(lane) })
    }
  }, [state.queuedMessages, state.inFlight, state.pausedQueues, deliverMessage])

  const value = useMemo<ChatsContextValue>(() => ({
    state,
    async createTask(chatId, title) {
      const chat = await apiService.chats.createTask(chatId, title)
      dispatch({ type: 'tasksUpdated', chatId, tasks: chat.tasks })
      return chat.tasks![chat.tasks!.length - 1].id
    },
    async createThread(chatId, anchorMessageId, title) {
      const { chat, threadId } = await apiService.chats.createThread(chatId, anchorMessageId, title)
      // The first message is sent right after this returns, and sendMessage
      // checks the thread against stateRef, which only catches up on the next
      // render. Fold the new thread in now, or that send is refused.
      stateRef.current = reducer(stateRef.current, { type: 'tasksUpdated', chatId, tasks: chat.tasks })
      dispatch({ type: 'tasksUpdated', chatId, tasks: chat.tasks })
      return threadId
    },
    async openBot(name, select = true) {
      const chat = await apiService.chats.openBot(name)
      // Fetching an existing live chat must not replace its streaming placeholder.
      if (!chatFlight(stateRef.current.inFlight, chat.id)) dispatch({ type: 'upsert', chat })
      if (select) dispatch({ type: 'select', chatId: chat.id })
      return chat
    },
    async createBotGroup(title, members, select = true) {
      const chat = await apiService.chats.createBotGroup(title, members)
      dispatch({ type: 'upsert', chat })
      if (select) dispatch({ type: 'select', chatId: chat.id })
      return chat
    },
    async createChat(workspaceName) {
      const chat = await apiService.chats.create({ workspaceName })
      // stateRef only catches up on the next render, so a caller that sends
      // right away (Ask Agent on a fallback warning) would read a state with
      // no such chat and fail with "Chat not found". Fold it in now.
      stateRef.current = reducer(stateRef.current, { type: 'upsert', chat })
      dispatch({ type: 'upsert', chat })
      dispatch({ type: 'expandWorkspace', workspaceName: chat.workspaceName })
      dispatch({ type: 'select', chatId: chat.id })
      return chat
    },
    selectChat(chatId) { dispatch({ type: 'select', chatId }) },
    async openChatById(chatId) {
      // Automation chats are excluded from chats.list(), so fetch directly
      // and upsert before selecting — selection needs the chat in state.
      const chat = await apiService.chats.get(chatId)
      dispatch({ type: 'upsert', chat })
      dispatch({ type: 'select', chatId })
    },
    async renameChat(chatId, title) {
      const chat = await apiService.chats.rename(chatId, title)
      dispatch({ type: 'upsert', chat })
    },
    async deleteChat(chatId) {
      await apiService.chats.delete(chatId)
      dispatch({ type: 'remove', chatId })
    },
    async setSelection(chatId, selection) {
      const chat = await apiService.chats.updateSelection(chatId, selection)
      dispatch({ type: 'upsert', chat })
    },
    async setAgentModel(chatId, agent, model) {
      const chat = await apiService.chats.updateAgentModel(chatId, agent, model)
      dispatch({ type: 'upsert', chat })
    },
    async setEffort(chatId, effort) {
      const chat = await apiService.chats.updateEffort(chatId, effort)
      dispatch({ type: 'upsert', chat })
    },
    async setWorkingDir(chatId, dir) {
      // Mirrors setSelection: the gateway returns the updated chat (with the
      // new workingDirOverride), which we upsert so the header's BranchPicker
      // bound chip reflects the binding immediately.
      const chat = await apiService.chats.setWorkingDir(chatId, dir)
      dispatch({ type: 'upsert', chat })
    },
    async setExecutionMode(chatId, mode) {
      const chat = await apiService.chats.setExecutionMode(chatId, mode)
      dispatch({ type: 'upsert', chat })
      return chat
    },
    async bindWorktree(chatId, worktreePath, expectedBranch) {
      const chat = await apiService.chats.bindWorktree(chatId, worktreePath, expectedBranch)
      dispatch({ type: 'upsert', chat })
      return chat
    },
    async createWorktree(chatId, name) {
      const chat = await apiService.chats.createWorktree(chatId, name)
      dispatch({ type: 'upsert', chat })
      return chat
    },
    async undoTurn(chatId, userMessageId) {
      const chat = await apiService.chats.undoTurn(chatId, userMessageId)
      dispatch({ type: 'upsert', chat })
      return chat
    },
    async redoTurn(chatId, userMessageId) {
      const chat = await apiService.chats.redoTurn(chatId, userMessageId)
      dispatch({ type: 'upsert', chat })
      return chat
    },
    async setPullRequest(chatId, pullRequest) {
      dispatch({ type: 'patchPullRequest', chatId, pullRequest })
      try { await apiService.chats.setPullRequest(chatId, pullRequest) } catch { /* refresh is best effort */ }
    },
    async setContextPanelOpen(chatId, open) {
      // Optimistically patch the local state so we don't replace the chat
      // (which would clobber an in-flight streaming assistant message).
      // The server-side write happens in the background.
      dispatch({ type: 'patchContextPanelOpen', chatId, open })
      try { await apiService.chats.updateContextPanelOpen(chatId, open) } catch { /* swallow */ }
    },
    async setSoloAdvisor(chatId, enabled) {
      // Optimistically patch local state (same rationale as setContextPanelOpen):
      // avoid replacing the chat object and clobbering an in-flight streaming
      // assistant message. The server-side write happens in the background.
      dispatch({ type: 'patchSoloAdvisor', chatId, enabled })
      try { await apiService.chats.setSoloAdvisor(chatId, enabled) } catch { /* swallow */ }
    },
    async generateTaskBrief(chatId) {
      const brief = await apiService.chats.taskBrief(chatId)
      if (brief) dispatch({ type: 'patchTaskBrief', chatId, brief })
      return brief
    },
    async linkChannel(chatId, channel, channelUserId) {
      await apiService.linkChat(chatId, channel, channelUserId)
      // Re-pull all chats: addRoute on the gateway is exclusive and strips
      // the route from any previously-linked chat, so a single upsert would
      // leave stale link icons on the displaced chat.
      const chats = await apiService.chats.list()
      dispatch({ type: 'loaded', chats })
    },
    async unlinkChannel(chatId, channel, channelUserId) {
      const chat = await apiService.unlinkChat(chatId, channel, channelUserId)
      dispatch({ type: 'upsert', chat })
    },
    sendMessage,
    async renameThread(chatId, threadId, title) {
      const chat = await apiService.chats.renameThread(chatId, threadId, title)
      dispatch({ type: 'tasksUpdated', chatId, tasks: chat.tasks })
    },
    async deleteThread(chatId, threadId) {
      const chat = await apiService.chats.deleteThread(chatId, threadId)
      delete pendingAssistantId.current[chatTurnKey(chatId, threadId)]
      dispatch({ type: 'threadRemoved', chat, threadId })
    },
    removeQueuedMessage(chatId, id, threadId) { dispatch({ type: 'removeQueuedMessage', chatId, id, threadId }) },
    resumeQueue(chatId, threadId) { dispatch({ type: 'resumeQueue', chatId, threadId }) },
    async stopChat(chatId, threadId) {
      const lane = chatTurnKey(chatId, threadId)
      let stopped = false
      try { stopped = await apiService.chats.stop(chatId, threadId) } catch { /* treated as nothing to stop */ }
      if (stopped) return
      // The gateway had no turn to abort, so our in-flight state is stale — a
      // terminal event for this chat never reached us (channel-started turns
      // are especially prone to it: their events are the only thing that ever
      // clears the spinner). Pressing Stop must not leave the chat stuck on
      // "Thinking..." forever, so drop the local turn and re-sync from disk.
      delete pendingAssistantId.current[lane]
      adopting.current.delete(lane)
      dispatch({ type: 'clearInFlight', chatId, threadId })
      try {
        dispatch({ type: 'upsert', chat: await apiService.chats.get(chatId) })
      } catch { /* keep whatever we already show */ }
    },
    async resolvePermission(chatId, allow, threadId) {
      const lane = chatTurnKey(chatId, threadId)
      if (!allow) {
        dispatch({ type: 'dismissPermission', chatId, threadId })
        return
      }
      const toolNames = state.pendingPermissions[lane]
      if (!toolNames?.length) return
      if (resolvingPermissions.current.has(lane)) return
      resolvingPermissions.current.add(lane)
      try {
        const result = await window.codey.permissions.addAllowed(toolNames, chatId)
        if (!result.ok) throw new Error(result.error)
        dispatch({ type: 'dismissPermission', chatId, threadId })
        // Claude Code has already ended the denied turn. Resume its warm session
        // with an explicit continuation after the allow-list write completes.
        const chat = stateRef.current.chats[chatId]
        await sendMessage(chatId, 'Continue the previous task now that the requested permissions have been granted.', undefined, undefined, { taskId: threadId ?? (chat ? lastUserMessage(chat)?.taskId : undefined) ?? null })
      } finally {
        resolvingPermissions.current.delete(lane)
      }
    },
    clearRestore(chatId, threadId) { dispatch({ type: 'clearRestore', chatId, threadId }) },
    toggleWorkspace(workspaceName) { dispatch({ type: 'toggleWorkspace', workspaceName }) },
    async refreshWorkspaces() {
      const workspaces = await apiService.getWorkspaces()
      dispatch({ type: 'setWorkspaces', workspaces })
    },
    // Re-fetch the chat list from the gateway. Used after a workspace is deleted
    // (which also deletes its chats) so the sidebar groups, which are derived
    // from state.chats, drop the removed workspace instead of waiting for a
    // full app reload.
    async refreshChats() {
      const chats = await apiService.chats.list()
      dispatch({ type: 'loaded', chats })
    },
  }), [state, sendMessage])

  return <ChatsContext.Provider value={value}>{children}</ChatsContext.Provider>
}

export function useChats(): ChatsContextValue {
  const ctx = useContext(ChatsContext)
  if (!ctx) throw new Error('useChats must be used inside <ChatsProvider>')
  return ctx
}
