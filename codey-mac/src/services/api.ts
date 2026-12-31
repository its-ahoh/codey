// IPC proxy — all calls go through window.codey.* (Electron preload)

import type { ChatMessage, Chat, ChatSelection, ChecklistItem, TaskBrief, TeamRunSummary } from '../types'
import type { BlackboardSnapshot } from '@codey/core'
import type { TeamConfigRaw } from '../../../packages/core/src/workspace'

// Inline ChatStreamEvent to avoid cross-package import
export type ChatStreamEvent =
  | { type: 'bot_interaction'; chatId: string; message: ChatMessage }
  | { type: 'chat_redirect'; chatId: string; chat: Chat; target: Chat }
  | { type: 'team_final'; chatId: string; message: ChatMessage }
  | { type: 'team_termination'; chatId: string; reason: string }
  | { type: 'queued'; chatId: string; position: number }
  | { type: 'tool_start'; chatId: string; tool?: string; message: string; input?: Record<string, unknown>; messageId?: string; step?: number }
  | { type: 'tool_end'; chatId: string; tool?: string; message: string; output?: string; messageId?: string; step?: number; writes?: string[] }
  | { type: 'info'; chatId: string; message: string }
  | { type: 'checklist'; chatId: string; message: string; items: ChecklistItem[] }
  | { type: 'stream'; chatId: string; token: string; messageId?: string; step?: number }
  | { type: 'thinking'; chatId: string; token: string; step?: number; messageId?: string }
  | { type: 'team_start'; taskId?: string; chatId: string; teamTurnId: string; teamName: string; mode: 'sequential' | 'graph' | 'auto' | 'roundtable'; bots?: Array<{ messageId: string; step: number; bot: string; agent?: 'claude-code' | 'opencode' | 'codex' | 'pi' | 'cursor' | 'grok'; model?: string }> }
  | { type: 'bot_start'; taskId?: string; chatId: string; teamTurnId: string; messageId: string; step: number; bot: string; agent?: 'claude-code' | 'opencode' | 'codex' | 'pi' | 'cursor' | 'grok'; model?: string; reason?: string }
  | { type: 'bot_end'; chatId: string; messageId: string; step: number; status: 'running' | 'done' | 'failed' | 'askedUser'; content?: string; tokens?: number; durationSec?: number; failureReason?: string; nextUserAction?: { text: string; options?: string[] }; agent?: 'claude-code' | 'opencode' | 'codex' | 'pi' | 'cursor' | 'grok'; model?: string; fallback?: { from: string; to: string; reason?: string } }
  | { type: 'blackboard_update'; chatId: string; teamTurnId: string; messageId: string; blackboard: BlackboardSnapshot }
  | { type: 'team_end'; chatId: string; teamTurnId: string; summary: TeamRunSummary; taskBrief?: TaskBrief }
  | { type: 'workspace_ready'; chatId: string }
  | { type: 'done'; chatId: string; response: string; attachments?: ChatMessage['attachments']; bot?: string; botStatus?: 'pending' | 'running' | 'done' | 'failed' | 'askedUser'; thinking?: string; tokens?: number; durationSec?: number; agent?: 'claude-code' | 'opencode' | 'codex' | 'pi' | 'cursor' | 'grok'; model?: string; title?: string; choices?: string[]; userQuestion?: { question: string; options: Array<{ label: string; description?: string }> }; fallback?: { from: string; to: string; reason?: string }; teamTurnId?: string }
  | { type: 'stopped'; chatId: string; userMessageId: string; text: string }
  | { type: 'error'; chatId: string; message: string }
  | { type: 'permission_denials'; chatId: string; denials: Array<{ toolName: string; toolInput?: Record<string, unknown> }> };

export type QQStreamEvent =
  | { type: 'stream'; chatId: string; token: string }
  | { type: 'tool'; chatId: string; message: string; tool?: string }
  | { type: 'done'; chatId: string; response: string; bot?: string; botStatus?: 'pending' | 'running' | 'done' | 'failed' | 'askedUser'; tokens?: number; durationSec?: number }
  | { type: 'stopped'; chatId: string }
  | { type: 'error'; chatId: string; message: string };

function unwrap<T>(result: { ok: true; data: T } | { ok: false; error: string }): T {
  if (result.ok) return result.data
  throw new Error(result.error)
}

// Type aliases for the shapes returned by core
export interface BotPersonality { role: string; soul: string; instructions: string }
/** Optional per-Bot override of the agent/model it runs on. Unset fields follow the chat or gateway default. */
export interface BotExecution { agent?: string; model?: string }
export interface BotConfig { displayName?: string; avatar?: import('../components/botAvatarModel').BotAvatarConfig; tools: string[]; dispatchHint?: string; execution?: BotExecution }
export interface BotDto {
  name: string
  personality: BotPersonality
  config: BotConfig
}

export const apiService = {
  qq: {
    ask: async (
      chatId: string,
      question: string,
      history: Array<{ role: 'user' | 'assistant'; content: string }>,
      attachments?: Array<{ id: string; name: string; path: string; mimeType: string; size: number }>,
    ): Promise<{ response: string; tokens?: number; durationSec?: number }> =>
      unwrap(await window.codey.qq.ask({ chatId, question, history, attachments })),
    stop: async (chatId: string): Promise<boolean> =>
      unwrap(await window.codey.qq.stop(chatId)),
    onEvent: (handler: (ev: QQStreamEvent) => void): (() => void) =>
      window.codey.qq.onEvent(handler),
  },

  // Bots
  listBots: async (): Promise<BotDto[]> =>
    unwrap(await window.codey.bots.list()),

  updateBot: async (name: string, body: { personality: BotPersonality; config: BotConfig }): Promise<void> =>
    unwrap(await window.codey.bots.save(name, body.personality, body.config)),

  deleteBot: async (name: string): Promise<void> =>
    unwrap(await window.codey.bots.delete(name)),

  renameBot: async (oldName: string, newName: string): Promise<void> =>
    unwrap(await window.codey.bots.rename(oldName, newName)),

  generateBot: async (prompt: string): Promise<BotDto> =>
    unwrap(await window.codey.bots.generate(prompt)),

  // Workspaces
  getWorkspaces: async (): Promise<string[]> =>
    unwrap(await window.codey.workspaces.list()),

  getCurrentWorkspace: async (): Promise<string> =>
    unwrap(await window.codey.workspaces.current()),

  switchWorkspace: async (name: string): Promise<void> =>
    unwrap(await window.codey.workspaces.switch(name)),

  getWorkspaceInfo: async (name: string): Promise<{ workingDir: string }> =>
    unwrap(await window.codey.workspaces.info(name)),


  createWorkspaceFromDir: async (dir: string): Promise<string> =>
    unwrap(await window.codey.workspaces.create(dir)),

  deleteWorkspace: async (name: string): Promise<void> =>
    unwrap(await window.codey.workspaces.delete(name)),

  renameWorkspace: async (oldName: string, newName: string): Promise<void> =>
    unwrap(await window.codey.workspaces.rename(oldName, newName)),

  setWorkspaceFolder: async (name: string, dir: string): Promise<string> =>
    unwrap(await window.codey.workspaces.setFolder(name, dir)),

  revealWorkspace: async (name: string): Promise<void> =>
    unwrap(await window.codey.workspaces.reveal(name)),

  pickDirectory: async (): Promise<string | null> =>
    unwrap(await window.codey.dialog.pickDirectory()),

  revealInFolder: async (absPath: string): Promise<void> => {
    try { await window.codey.revealInFolder(absPath) } catch { /* silent no-op */ }
  },

  // Global team library — defined once, available to every workspace.
  getGlobalTeams: async (): Promise<Record<string, TeamConfigRaw>> =>
    unwrap(await window.codey.globalTeams.get()),

  setGlobalTeams: async (teams: Record<string, TeamConfigRaw>): Promise<void> =>
    unwrap(await window.codey.globalTeams.set(teams)),

  chats: {
    settled: async (id: string): Promise<Chat | null> =>
      unwrap(await window.codey.chats.settled(id)),
    list: async (workspaceName?: string): Promise<Chat[]> =>
      unwrap(await window.codey.chats.list(workspaceName)),
    get: async (id: string): Promise<Chat> =>
      unwrap(await window.codey.chats.get(id)),
    create: async (input: { workspaceName: string; selection?: ChatSelection; title?: string }): Promise<Chat> =>
      unwrap(await window.codey.chats.create(input)),
    rename: async (id: string, title: string): Promise<Chat> =>
      unwrap(await window.codey.chats.rename(id, title)),
    taskBrief: async (id: string): Promise<TaskBrief | null> =>
      unwrap(await window.codey.chats.taskBrief(id)),
    delete: async (id: string): Promise<void> => {
      unwrap(await window.codey.chats.delete(id))
    },
    updateSelection: async (id: string, selection: ChatSelection): Promise<Chat> =>
      unwrap(await window.codey.chats.updateSelection(id, selection)),
    updateAgentModel: async (id: string, agent: string | null, model: string | null): Promise<Chat> =>
      unwrap(await window.codey.chats.updateAgentModel(id, agent, model)),
    updateEffort: async (id: string, effort: string | null): Promise<Chat> =>
      unwrap(await window.codey.chats.updateEffort(id, effort)),
    updateContextPanelOpen: async (id: string, open: boolean | null): Promise<Chat> =>
      unwrap(await window.codey.chats.updateContextPanelOpen(id, open)),
    setSoloAdvisor: async (id: string, enabled: boolean): Promise<Chat> =>
      unwrap(await window.codey.chats.setSoloAdvisor(id, enabled)),
    setWorkingDir: async (id: string, dir: string | null): Promise<Chat> =>
      unwrap(await window.codey.chats.setWorkingDir(id, dir)),
    setExecutionMode: async (id: string, mode: 'shared-checkout' | 'isolated-worktree'): Promise<Chat> =>
      unwrap(await window.codey.chats.setExecutionMode(id, mode)),
    bindWorktree: async (id: string, worktreePath: string, expectedBranch?: string): Promise<Chat> =>
      unwrap(await window.codey.chats.bindWorktree(id, worktreePath, expectedBranch)),
    createWorktree: async (id: string, name: string): Promise<Chat> =>
      unwrap(await window.codey.chats.createWorktree(id, name)),
    setPullRequest: async (id: string, pullRequest: NonNullable<Chat['pullRequest']>): Promise<Chat> =>
      unwrap(await window.codey.chats.setPullRequest(id, pullRequest)),
    previewUndoTurn: async (id: string, messageId: string): Promise<{ ok: boolean; reason?: string; turns: number; files: number; threads?: string[] }> =>
      unwrap(await window.codey.chats.previewUndoTurn(id, messageId)),
    undoTurn: async (id: string, messageId: string): Promise<Chat> =>
      unwrap(await window.codey.chats.undoTurn(id, messageId)),
    redoTurn: async (id: string, messageId: string): Promise<Chat> =>
      unwrap(await window.codey.chats.redoTurn(id, messageId)),
    upload: async (chatId: string, fileName: string, mimeType: string, data: ArrayBuffer): Promise<{ id: string; name: string; path: string; mimeType: string; size: number }> =>
      unwrap(await window.codey.chats.upload(chatId, fileName, mimeType, data)),
    openBot: async (name: string): Promise<Chat> => unwrap(await window.codey.chats.openBot(name)),
    updateBotGroup: async (chatId: string, members: string[]): Promise<Chat> => unwrap(await window.codey.chats.updateBotGroup(chatId, members)),
    inviteBots: async (chatId: string, title: string, members: string[], context: string): Promise<Chat> => unwrap(await window.codey.chats.inviteBots(chatId, title, members, context)),
    createBotGroup: async (title: string, members: string[]): Promise<Chat> => unwrap(await window.codey.chats.createBotGroup(title, members)),
    createTask: async (chatId: string, title: string): Promise<Chat> => unwrap(await window.codey.chats.createTask(chatId, title)),
    createThread: async (chatId: string, anchorMessageId: string, title: string): Promise<{ chat: Chat; threadId: string }> =>
      unwrap(await window.codey.chats.createThread(chatId, anchorMessageId, title)),
    send: async (chatId: string, text: string, attachments?: { id: string; name: string; path: string; mimeType: string; size: number }[], taskRoute?: import('@codey/core').ChatTaskRoute, messageIds?: import('@codey/core').ChatTurnMessageIds): Promise<{ response: string; chatId: string; tokens?: number; durationSec?: number }> =>
      unwrap(await window.codey.chats.send({ chatId, text, attachments, taskRoute, messageIds })),
    renameThread: async (chatId: string, threadId: string, title: string): Promise<Chat> =>
      unwrap(await window.codey.chats.renameThread(chatId, threadId, title)),
    deleteThread: async (chatId: string, threadId: string): Promise<Chat> =>
      unwrap(await window.codey.chats.deleteThread(chatId, threadId)),
    stop: async (chatId: string, threadId?: string): Promise<boolean> =>
      unwrap(await window.codey.chats.stop(chatId, threadId)),
    onEvent: (handler: (ev: ChatStreamEvent) => void): (() => void) =>
      window.codey.chats.onEvent(handler),
  },

  linkChat: async (chatId: string, channel: 'telegram' | 'discord' | 'imessage', channelUserId: string): Promise<Chat> =>
    unwrap(await window.codey.chats.link(chatId, channel, channelUserId)),

  unlinkChat: async (chatId: string, channel: 'telegram' | 'discord' | 'imessage', channelUserId: string): Promise<Chat> =>
    unwrap(await window.codey.chats.unlink(chatId, channel, channelUserId)),

  startPairing: async (channel: 'telegram' | 'discord' | 'imessage'): Promise<{ code: string; deepLink?: string }> =>
    unwrap(await window.codey.pairing.start(channel)),

  listPairings: async (): Promise<Array<{
    channel: 'telegram' | 'discord' | 'imessage'
    channelUserId: string
    prefs?: { workspace?: string; agent?: string; model?: string }
    currentChatId?: string
    createdAt: number
  }>> => unwrap(await window.codey.pairing.list()),

  onPairingEvent: (handler: (ev: { type: 'completed'; channel: 'telegram' | 'discord' | 'imessage'; channelUserId: string }) => void): (() => void) =>
    window.codey.pairing.onEvent(handler),
}
