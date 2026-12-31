import { contextBridge, ipcRenderer } from 'electron'
import type { CoreState } from './core-state'

contextBridge.exposeInMainWorld('codey', {
  computer: {
    status: () => ipcRenderer.invoke('computer:status'),
    armStream: (sessionId: string, window: string) => ipcRenderer.invoke('computer:armStream', sessionId, window),
    streamStopped: (streamId: string) => ipcRenderer.invoke('computer:streamStopped', streamId),
    handoff: (sessionId: string, window: string, human: boolean) => ipcRenderer.invoke('computer:handoff', sessionId, window, human),
    reveal: (sessionId: string, window: string) => ipcRenderer.invoke('computer:reveal', sessionId, window),
    preview: (known?: number) => ipcRenderer.invoke('computer:preview', known),
    view: (command: unknown) => ipcRenderer.invoke('computer:view', command),
    configure: (enabled: boolean, apps: unknown) => ipcRenderer.invoke('computer:configure', enabled, apps),
    permissions: () => ipcRenderer.invoke('computer:permissions'),
    pickApp: () => ipcRenderer.invoke('computer:pickApp'),
    stop: () => ipcRenderer.invoke('computer:stop'),
    onChanged: (handler: (state: unknown) => void) => {
      const listener = (_event: unknown, state: unknown) => handler(state)
      ipcRenderer.on('computer:changed', listener)
      return () => ipcRenderer.removeListener('computer:changed', listener)
    },
  },
  bots: {
    list: () => ipcRenderer.invoke('bots:list'),
    get: (name: string) => ipcRenderer.invoke('bots:get', name),
    save: (name: string, personality: any, config: any) =>
      ipcRenderer.invoke('bots:save', name, personality, config),
    delete: (name: string) => ipcRenderer.invoke('bots:delete', name),
    rename: (oldName: string, newName: string) => ipcRenderer.invoke('bots:rename', oldName, newName),
    generate: (prompt: string) => ipcRenderer.invoke('bots:generate', prompt),
  },
  workspaces: {
    list: () => ipcRenderer.invoke('workspaces:list'),
    current: () => ipcRenderer.invoke('workspaces:current'),
    switch: (name: string) => ipcRenderer.invoke('workspaces:switch', name),
    info: (name: string) => ipcRenderer.invoke('workspaces:info', name),
    create: (dir: string) => ipcRenderer.invoke('workspaces:create', dir),
    delete: (name: string) => ipcRenderer.invoke('workspaces:delete', name),
    rename: (oldName: string, newName: string) => ipcRenderer.invoke('workspaces:rename', oldName, newName),
    setFolder: (name: string, dir: string) => ipcRenderer.invoke('workspaces:setFolder', name, dir),
    reveal: (name: string) => ipcRenderer.invoke('workspaces:reveal', name),
  },
  dialog: {
    pickDirectory: () => ipcRenderer.invoke('dialog:pickDirectory'),
  },
  editors: {
    list: () => ipcRenderer.invoke('editors:list'),
    open: (editorId: string, path: string) => ipcRenderer.invoke('editors:open', editorId, path),
  },
  fileRef: {
    locate: (path: string, cwd: string | null) => ipcRenderer.invoke('fileRef:locate', path, cwd),
    open: (path: string, cwd: string | null, options?: { editorId?: string; reveal?: boolean }) =>
      ipcRenderer.invoke('fileRef:open', path, cwd, options ?? {}),
  },
  globalTeams: {
    get: () => ipcRenderer.invoke('globalTeams:get'),
    set: (teams: Record<string, unknown>) => ipcRenderer.invoke('globalTeams:set', teams),
  },
  automations: {
    list: () => ipcRenderer.invoke('automations:list'),
    get: (id: string) => ipcRenderer.invoke('automations:get', id),
    create: (draft: any) => ipcRenderer.invoke('automations:create', draft),
    update: (id: string, patch: any) => ipcRenderer.invoke('automations:update', id, patch),
    delete: (id: string) => ipcRenderer.invoke('automations:delete', id),
    setEnabled: (id: string, enabled: boolean) => ipcRenderer.invoke('automations:setEnabled', id, enabled),
    runNow: (id: string) => ipcRenderer.invoke('automations:runNow', id),
    runChat: (id: string) => ipcRenderer.invoke('automations:runChat', id),
    resume: (id: string, runId: string, answer: string) => ipcRenderer.invoke('automations:resume', id, runId, answer),
    history: (id: string, limit?: number) => ipcRenderer.invoke('automations:history', id, limit),
    runLog: (id: string, runId: string) => ipcRenderer.invoke('automations:runLog', id, runId),
    markSeen: (id: string, runId: string) => ipcRenderer.invoke('automations:markSeen', id, runId),
    chatStart: (mode: 'create' | 'edit', automationId?: string) => ipcRenderer.invoke('automations:chat:start', mode, automationId),
    chatSend: (sessionId: string, text: string) => ipcRenderer.invoke('automations:chat:send', sessionId, text),
    chatPatch: (sessionId: string, patch: any) => ipcRenderer.invoke('automations:chat:patch', sessionId, patch),
    chatSave: (sessionId: string) => ipcRenderer.invoke('automations:chat:save', sessionId),
    recheck: (id: string) => ipcRenderer.invoke('automations:recheck', id),
    dismissCheck: (id: string) => ipcRenderer.invoke('automations:dismissCheck', id),
    chatCancel: (sessionId: string) => ipcRenderer.invoke('automations:chat:cancel', sessionId),
    onEvent: (handler: (ev: any) => void) => {
      const listener = (_e: Electron.IpcRendererEvent, ev: any) => handler(ev)
      ipcRenderer.on('automation-event', listener)
      return () => ipcRenderer.removeListener('automation-event', listener)
    },
    onUnseen: (handler: (msg: { automationId: string; runIds: string[] }) => void) => {
      const listener = (_e: Electron.IpcRendererEvent, msg: any) => handler(msg)
      ipcRenderer.on('automation-unseen', listener)
      return () => ipcRenderer.removeListener('automation-unseen', listener)
    },
  },
  conversations: {
    list: () => ipcRenderer.invoke('conversations:list'),
  },
  chat: {
    send: (payload: { conversationId: string; text: string; sender?: string }) =>
      ipcRenderer.invoke('chat:send', payload),
    onToken: (handler: (msg: { conversationId: string; token: string }) => void) => {
      const listener = (_e: Electron.IpcRendererEvent, msg: any) => handler(msg)
      ipcRenderer.on('chat:token', listener)
      return () => ipcRenderer.removeListener('chat:token', listener)
    },
    onDone: (handler: (msg: { conversationId: string; response: string; tokens?: number; durationSec?: number; choices?: string[] }) => void) => {
      const listener = (_e: Electron.IpcRendererEvent, msg: any) => handler(msg)
      ipcRenderer.on('chat:done', listener)
      return () => ipcRenderer.removeListener('chat:done', listener)
    },
    onStatus: (handler: (msg: { conversationId: string; update: string }) => void) => {
      const listener = (_e: Electron.IpcRendererEvent, msg: any) => handler(msg)
      ipcRenderer.on('chat:status', listener)
      return () => ipcRenderer.removeListener('chat:status', listener)
    },
  },
  config: {
    get: () => ipcRenderer.invoke('config:get'),
    set: (updates: any) => ipcRenderer.invoke('config:set', updates),
  },
  sound: {
    pick: () => ipcRenderer.invoke('sound:pick'),
    preview: (file?: string) => ipcRenderer.invoke('sound:preview', file),
  },
  models: {
    list: () => ipcRenderer.invoke('models:list'),
    save: (entry: any) => ipcRenderer.invoke('models:save', entry),
    delete: (name: string) => ipcRenderer.invoke('models:delete', name),
    rename: (oldName: string, newName: string) => ipcRenderer.invoke('models:rename', oldName, newName),
  },
  apiKeys: {
    list: () => ipcRenderer.invoke('apiKeys:list'),
    save: (entry: any) => ipcRenderer.invoke('apiKeys:save', entry),
    delete: (name: string) => ipcRenderer.invoke('apiKeys:delete', name),
    rename: (oldName: string, newName: string) => ipcRenderer.invoke('apiKeys:rename', oldName, newName),
  },
  providers: {
    list: () => ipcRenderer.invoke('providers:list'),
    catalogModels: (provider: string) => ipcRenderer.invoke('providers:catalogModels', provider),
    models: (keyName: string) => ipcRenderer.invoke('providers:models', keyName),
    balance: (keyName: string) => ipcRenderer.invoke('providers:balance', keyName),
  },
  usage: {
    summary: (days: number) => ipcRenderer.invoke('usage:summary', days),
  },
  fallback: {
    get: () => ipcRenderer.invoke('fallback:get'),
    set: (fb: any) => ipcRenderer.invoke('fallback:set', fb),
  },
  dispatcher: {
    get: () => ipcRenderer.invoke('dispatcher:get'),
    set: (updates: { agent?: string; model?: string }) => ipcRenderer.invoke('dispatcher:set', updates),
  },
  aide: {
    get: () => ipcRenderer.invoke('aide:get'),
    set: (updates: { agent?: string; model?: string }) => ipcRenderer.invoke('aide:set', updates),
  },
  threadSettings: {
    get: () => ipcRenderer.invoke('threads:get'),
    set: (updates: { agent?: string; model?: string }) => ipcRenderer.invoke('threads:set', updates),
  },
  plugins: {
    list: () => ipcRenderer.invoke('plugins:list'),
    install: (id: string, force?: boolean) => ipcRenderer.invoke('plugins:install', id, force),
    uninstall: (id: string, force?: boolean) => ipcRenderer.invoke('plugins:uninstall', id, force),
    setEnabled: (id: string, enabled: boolean) => ipcRenderer.invoke('plugins:setEnabled', id, enabled),
    check: (id: string) => ipcRenderer.invoke('plugins:check', id),
  },
  mcp: {
    list: () => ipcRenderer.invoke('mcp:list'),
    listAgent: () => ipcRenderer.invoke('mcp:listAgent'),
    save: (draft: any) => ipcRenderer.invoke('mcp:save', draft),
    remove: (name: string) => ipcRenderer.invoke('mcp:remove', name),
    setEnabled: (name: string, enabled: boolean) => ipcRenderer.invoke('mcp:setEnabled', name, enabled),
  },
  skills: {
    list: (agent?: string, workspace?: string) => ipcRenderer.invoke('skills:list', agent, workspace),
    usage: (agent?: string) => ipcRenderer.invoke('skills:usage', agent),
    install: (payload: { agent?: string; scope: 'user' | 'project'; workspace?: string; localDir?: string; gitUrl?: string }) =>
      ipcRenderer.invoke('skills:install', payload),
    remove: (dir: string) => ipcRenderer.invoke('skills:remove', dir),
    setEnabled: (dir: string, enabled: boolean) => ipcRenderer.invoke('skills:setEnabled', dir, enabled),
    reveal: (dir: string) => ipcRenderer.invoke('skills:reveal', dir),
  },
  skillPacks: {
    list: () => ipcRenderer.invoke('skillPacks:list'),
    install: (source: string, force?: boolean) => ipcRenderer.invoke('skillPacks:install', source, force),
    uninstall: (id: string, force?: boolean) => ipcRenderer.invoke('skillPacks:uninstall', id, force),
    setEnabled: (id: string, enabled: boolean) => ipcRenderer.invoke('skillPacks:setEnabled', id, enabled),
    check: (id: string) => ipcRenderer.invoke('skillPacks:check', id),
  },
  memory: {
    user: () => ipcRenderer.invoke('memory:user'),
    project: (workspace?: string) => ipcRenderer.invoke('memory:project', workspace),
    codey: {
      purge: (scope: 'workspace' | 'global', workspace: string | undefined, id: string, version: number) => ipcRenderer.invoke('codeyMemory:purge', scope, workspace, id, version),
      setPaused: (scope: 'workspace' | 'global', workspace: string | undefined, paused: boolean) => ipcRenderer.invoke('codeyMemory:setPaused', scope, workspace, paused),
      details: (scope: 'workspace' | 'global', workspace: string | undefined, id: string) => ipcRenderer.invoke('codeyMemory:details', scope, workspace, id),
      restore: (scope: 'workspace' | 'global', workspace: string | undefined, id: string, version: number) => ipcRenderer.invoke('codeyMemory:restore', scope, workspace, id, version),
      resolve: (scope: 'workspace' | 'global', workspace: string | undefined, id: string, revision: string, choice: { take: string } | { content: string }) => ipcRenderer.invoke('codeyMemory:resolve', scope, workspace, id, revision, choice),
      targets: (workspace: string) => ipcRenderer.invoke('codeyMemory:targets', workspace),
      list: (scope: 'workspace' | 'global', workspace?: string) => ipcRenderer.invoke('codeyMemory:list', scope, workspace),
      add: (scope: 'workspace' | 'global', workspace: string | undefined, content: string, type?: string) =>
        ipcRenderer.invoke('codeyMemory:add', scope, workspace, content, type),
      update: (scope: 'workspace' | 'global', workspace: string | undefined, id: string, content: string, version: number) =>
        ipcRenderer.invoke('codeyMemory:update', scope, workspace, id, content, version),
      remove: (scope: 'workspace' | 'global', workspace: string | undefined, id: string, version: number) =>
        ipcRenderer.invoke('codeyMemory:remove', scope, workspace, id, version),
      settings: () => ipcRenderer.invoke('codeyMemory:settings'),
      setSettings: (patch: { enabled?: boolean; autoExtract?: boolean; paused?: boolean }) =>
        ipcRenderer.invoke('codeyMemory:setSettings', patch),
    },
  },
  playbooks: {
    list: () => ipcRenderer.invoke('playbooks:list'),
    detail: (name: string) => ipcRenderer.invoke('playbooks:detail', name),
    history: (name: string) => ipcRenderer.invoke('playbooks:history', name),
    archive: (name: string) => ipcRenderer.invoke('playbooks:archive', name),
    restore: (name: string) => ipcRenderer.invoke('playbooks:restore', name),
    delete: (name: string) => ipcRenderer.invoke('playbooks:delete', name),
    rollback: (name: string) => ipcRenderer.invoke('playbooks:rollback', name),
  },
  agents: {
    get: () => ipcRenderer.invoke('agents:get'),
    set: (updates: any) => ipcRenderer.invoke('agents:set', updates),
    checkInstalled: (force?: boolean) => ipcRenderer.invoke('agents:checkInstalled', force),
    updateStatus: (force?: boolean) => ipcRenderer.invoke('agents:updateStatus', force),
    update: (agent: string) => ipcRenderer.invoke('agents:update', agent),
    authStatus: () => ipcRenderer.invoke('agents:authStatus'),
    login: (agent: string) => ipcRenderer.invoke('agents:login', agent),
    loginCancel: (agent: string) => ipcRenderer.invoke('agents:loginCancel', agent),
    loginInTerminal: (input: { agent: string; chatId: string; cwd: string }) => ipcRenderer.invoke('agents:loginInTerminal', input),
    onLoginProgress: (cb: (progress: { agent: string; phase: string; command: string; url?: string; output?: string }) => void) => {
      const listener = (_e: unknown, progress: Parameters<typeof cb>[0]) => cb(progress)
      ipcRenderer.on('agents:loginProgress', listener)
      return () => ipcRenderer.removeListener('agents:loginProgress', listener)
    },
    slashCommands: (agent: string) => ipcRenderer.invoke('agents:slashCommands', agent),
  },
  chats: {
    upload: (chatId: string, fileName: string, mimeType: string, data: ArrayBuffer) =>
      ipcRenderer.invoke('chats:upload', chatId, fileName, mimeType, data),
    list: (workspaceName?: string) => ipcRenderer.invoke('chats:list', workspaceName),
    get: (id: string) => ipcRenderer.invoke('chats:get', id),
    settled: (id: string) => ipcRenderer.invoke('chats:settled', id),
    create: (input: { workspaceName: string; selection?: any; title?: string }) =>
      ipcRenderer.invoke('chats:create', input),
    rename: (id: string, title: string) => ipcRenderer.invoke('chats:rename', id, title),
    taskBrief: (id: string) => ipcRenderer.invoke('chats:taskBrief', id),
    delete: (id: string) => ipcRenderer.invoke('chats:delete', id),
    updateSelection: (id: string, selection: any) =>
      ipcRenderer.invoke('chats:updateSelection', id, selection),
    updateAgentModel: (id: string, agent: string | null, model: string | null) =>
      ipcRenderer.invoke('chats:updateAgentModel', id, agent, model),
    updateEffort: (id: string, effort: string | null) =>
      ipcRenderer.invoke('chats:updateEffort', id, effort),
    link: (chatId: string, channel: 'telegram' | 'discord' | 'imessage', channelUserId: string) =>
      ipcRenderer.invoke('chats:link', chatId, channel, channelUserId),
    unlink: (chatId: string, channel: 'telegram' | 'discord' | 'imessage', channelUserId: string) =>
      ipcRenderer.invoke('chats:unlink', chatId, channel, channelUserId),
    updateContextPanelOpen: (id: string, open: boolean | null) =>
      ipcRenderer.invoke('chats:updateContextPanelOpen', id, open),
    setSoloAdvisor: (id: string, enabled: boolean) =>
      ipcRenderer.invoke('chats:setSoloAdvisor', id, enabled),
    setWorkingDir: (id: string, dir: string | null) =>
      ipcRenderer.invoke('chats:setWorkingDir', id, dir),
    setExecutionMode: (id: string, mode: 'shared-checkout' | 'isolated-worktree') => ipcRenderer.invoke('chats:setExecutionMode', id, mode),
    bindWorktree: (id: string, worktreePath: string, expectedBranch?: string) => ipcRenderer.invoke('chats:bindWorktree', id, worktreePath, expectedBranch),
    createWorktree: (id: string, name: string) => ipcRenderer.invoke('chats:createWorktree', id, name),
    setPullRequest: (id: string, pullRequest: any) =>
      ipcRenderer.invoke('chats:setPullRequest', id, pullRequest),
    previewUndoTurn: (id: string, messageId: string) =>
      ipcRenderer.invoke('chats:previewUndoTurn', id, messageId),
    undoTurn: (id: string, messageId: string) =>
      ipcRenderer.invoke('chats:undoTurn', id, messageId),
    redoTurn: (id: string, messageId: string) =>
      ipcRenderer.invoke('chats:redoTurn', id, messageId),
    openBot: (name: string) => ipcRenderer.invoke('chats:open-bot', name),
    updateBotGroup: (chatId: string, members: string[]) => ipcRenderer.invoke('chats:update-bot-group', chatId, members),
    inviteBots: (chatId: string, title: string, members: string[], context: string) => ipcRenderer.invoke('chats:invite-bots', chatId, title, members, context),
    createBotGroup: (title: string, members: string[]) => ipcRenderer.invoke('chats:create-bot-group', title, members),
    createTask: (chatId: string, title: string) => ipcRenderer.invoke('chats:create-task', chatId, title),
    createThread: (chatId: string, anchorMessageId: string, title: string) => ipcRenderer.invoke('chats:create-thread', chatId, anchorMessageId, title),
    send: (payload: { chatId: string; text: string; messageIds?: import('@codey/core').ChatTurnMessageIds; attachments?: any[]; taskRoute?: import('@codey/core').ChatTaskRoute }) =>
      ipcRenderer.invoke('chats:send', payload),
    renameThread: (chatId: string, threadId: string, title: string) => ipcRenderer.invoke('chats:rename-thread', chatId, threadId, title),
    deleteThread: (chatId: string, threadId: string) => ipcRenderer.invoke('chats:delete-thread', chatId, threadId),
    stop: (chatId: string, threadId?: string) => ipcRenderer.invoke('chats:stop', chatId, threadId),
    onResume: (handler: () => void) => {
      const listener = () => handler()
      ipcRenderer.on('chats:resume', listener)
      return () => ipcRenderer.removeListener('chats:resume', listener)
    },
    onEvent: (handler: (ev: any) => void) => {
      const listener = (_e: Electron.IpcRendererEvent, ev: any) => handler(ev)
      ipcRenderer.on('chats:event', listener)
      return () => ipcRenderer.removeListener('chats:event', listener)
    },
  },
  qq: {
    ask: (payload: { chatId: string; question: string; history: Array<{ role: 'user' | 'assistant'; content: string }>; attachments?: Array<{ id: string; name: string; path: string; mimeType: string; size: number }> }) =>
      ipcRenderer.invoke('qq:ask', payload),
    stop: (chatId: string) => ipcRenderer.invoke('qq:stop', chatId),
    onEvent: (handler: (ev: any) => void) => {
      const listener = (_e: Electron.IpcRendererEvent, ev: any) => handler(ev)
      ipcRenderer.on('qq:event', listener)
      return () => ipcRenderer.removeListener('qq:event', listener)
    },
  },
  permissions: {
    addAllowed: (toolNames: string[], chatId?: string) => ipcRenderer.invoke('permissions:addAllowed', toolNames, chatId),
  },
  pairing: {
    start: (channel: 'telegram' | 'discord' | 'imessage') => ipcRenderer.invoke('pairing:start', channel),
    list: () => ipcRenderer.invoke('pairing:list'),
    onEvent: (handler: (ev: { type: 'completed'; channel: 'telegram' | 'discord' | 'imessage'; channelUserId: string }) => void) => {
      const listener = (_e: Electron.IpcRendererEvent, ev: any) => handler(ev)
      ipcRenderer.on('pairing:event', listener)
      return () => ipcRenderer.removeListener('pairing:event', listener)
    },
  },
  workspaceFiles: {
    list: (workingDir: string) => ipcRenderer.invoke('workspace:files', workingDir),
  },
  git: {
    status: (workingDir: string) => ipcRenderer.invoke('git:status', workingDir),
    fileDiffs: (workingDir: string, paths: string[]) => ipcRenderer.invoke('git:fileDiffs', workingDir, paths),
    branches: (workingDir: string) => ipcRenderer.invoke('git:branches', workingDir),
    checkout: (workingDir: string, name: string, opts?: { create?: boolean; track?: boolean }) =>
      ipcRenderer.invoke('git:checkout', workingDir, name, opts),
    stash: (workingDir: string, message?: string) => ipcRenderer.invoke('git:stash', workingDir, message),
    fetch: (workingDir: string) => ipcRenderer.invoke('git:fetch', workingDir),
    pull: (workingDir: string) => ipcRenderer.invoke('git:pull', workingDir),
    worktrees: (workingDir: string) => ipcRenderer.invoke('git:worktrees', workingDir),
    worktreeAdd: (workingDir: string, args: { name: string; path: string }) =>
      ipcRenderer.invoke('git:worktreeAdd', workingDir, args),
    createPr: (workingDir: string, input: { title: string; body?: string }) =>
      ipcRenderer.invoke('git:createPr', workingDir, input),
    prStatus: (workingDir: string, url?: string, ownsCheckout?: boolean) =>
      ipcRenderer.invoke('git:prStatus', workingDir, url, ownsCheckout),
    watch: (workingDir: string) => ipcRenderer.invoke('git:watch', workingDir),
    unwatch: (workingDir: string) => ipcRenderer.invoke('git:unwatch', workingDir),
    onChanged: (handler: (ev: { workingDir: string }) => void) => {
      const listener = (_e: unknown, ev: { workingDir: string }) => handler(ev)
      ipcRenderer.on('git:changed', listener)
      return () => ipcRenderer.removeListener('git:changed', listener)
    },
  },
  gateway: {
    status: () => ipcRenderer.invoke('gateway:status'),
    recentLogs: () => ipcRenderer.invoke('gateway:recentLogs'),
  },
  core: {
    state: () => ipcRenderer.invoke('core:state'),
    relaunch: () => ipcRenderer.invoke('app:relaunch'),
    onState: (handler: (state: CoreState) => void) => {
      const listener = (_e: Electron.IpcRendererEvent, state: any) => handler(state)
      ipcRenderer.on('core:state', listener)
      return () => ipcRenderer.removeListener('core:state', listener)
    },
  },
  notify: {
    onOpenChat: (handler: (msg: { chatId: string; threadId?: string }) => void) => {
      const listener = (_e: Electron.IpcRendererEvent, msg: any) => handler(msg)
      ipcRenderer.on('notify:openChat', listener)
      return () => ipcRenderer.removeListener('notify:openChat', listener)
    },
    onOpenSettings: (handler: () => void) => {
      const listener = () => handler()
      ipcRenderer.on('notify:openSettings', listener)
      return () => ipcRenderer.removeListener('notify:openSettings', listener)
    },
  },
  capture: {
    submit: (payload: { workspaceName?: string; text: string; filePaths?: string[] }) => ipcRenderer.invoke('capture:submit', payload),
    pickFiles: () => ipcRenderer.invoke('capture:pickFiles'),
    thumbnail: (path: string) => ipcRenderer.invoke('capture:thumbnail', path),
    hide: () => ipcRenderer.invoke('capture:hide'),
    setHeight: (height: number) => ipcRenderer.invoke('capture:setHeight', height),
    onShown: (handler: (payload?: { files?: Array<{ path: string; name: string; size: number }> }) => void) => {
      const listener = (_e: Electron.IpcRendererEvent, payload?: any) => handler(payload)
      ipcRenderer.on('capture:shown', listener)
      return () => ipcRenderer.removeListener('capture:shown', listener)
    },
  },
  voice: {
    onHotkey: (handler: () => void) => {
      const listener = () => handler()
      ipcRenderer.on('voice:hotkey', listener)
      return () => ipcRenderer.removeListener('voice:hotkey', listener)
    },
    /** Fires when the converse hotkey is pressed — start/stop a spoken turn. */
    onConverseHotkey: (handler: () => void) => {
      const listener = () => handler()
      ipcRenderer.on('voice:converseHotkey', listener)
      return () => ipcRenderer.removeListener('voice:converseHotkey', listener)
    },
    /** Fires when Escape is pressed while the unfocused conversation HUD is visible. */
    onCancelConverse: (handler: () => void) => {
      const listener = () => handler()
      ipcRenderer.on('voice:cancelConverse', listener)
      return () => ipcRenderer.removeListener('voice:cancelConverse', listener)
    },
    notifyTranscribed: (text: string) => ipcRenderer.invoke('voice:transcribed', text),
    /** Transcribe recorded composer audio in the main process. */
    transcribe: (audio: ArrayBuffer, mime: string) => ipcRenderer.invoke('voice:transcribe', { audio, mime }),
    toggleNativeConversation: (fromHotkey = false) => ipcRenderer.invoke('voice:toggleNativeConversation', fromHotkey),
    cancelNativeConversation: () => ipcRenderer.invoke('voice:cancelNativeConversation'),
    toggleNativeDictation: () => ipcRenderer.invoke('voice:toggleNativeDictation'),
    cancelNativeDictation: () => ipcRenderer.invoke('voice:cancelNativeDictation'),
    onNativeConverseState: (handler: (state: string, fromHotkey: boolean) => void) => {
      const listener = (_e: Electron.IpcRendererEvent, state: string, fromHotkey: boolean) => handler(state, fromHotkey)
      ipcRenderer.on('voice:nativeConverseState', listener)
      return () => ipcRenderer.removeListener('voice:nativeConverseState', listener)
    },
    onNativeConverseLevel: (handler: (level: number) => void) => {
      const listener = (_e: Electron.IpcRendererEvent, level: number) => handler(level)
      ipcRenderer.on('voice:nativeConverseLevel', listener)
      return () => ipcRenderer.removeListener('voice:nativeConverseLevel', listener)
    },
    onNativeConverseTranscript: (handler: (text: string) => void) => {
      const listener = (_e: Electron.IpcRendererEvent, text: string) => handler(text)
      ipcRenderer.on('voice:nativeConverseTranscript', listener)
      return () => ipcRenderer.removeListener('voice:nativeConverseTranscript', listener)
    },
    onNativeConverseError: (handler: (message: string) => void) => {
      const listener = (_e: Electron.IpcRendererEvent, message: string) => handler(message)
      ipcRenderer.on('voice:nativeConverseError', listener)
      return () => ipcRenderer.removeListener('voice:nativeConverseError', listener)
    },
    onNativeDictationState: (handler: (state: string) => void) => {
      const listener = (_e: Electron.IpcRendererEvent, state: string) => handler(state)
      ipcRenderer.on('voice:nativeDictationState', listener)
      return () => ipcRenderer.removeListener('voice:nativeDictationState', listener)
    },
    onNativeDictationLevel: (handler: (level: number) => void) => {
      const listener = (_e: Electron.IpcRendererEvent, level: number) => handler(level)
      ipcRenderer.on('voice:nativeDictationLevel', listener)
      return () => ipcRenderer.removeListener('voice:nativeDictationLevel', listener)
    },
    onNativeDictationTranscript: (handler: (text: string) => void) => {
      const listener = (_e: Electron.IpcRendererEvent, text: string) => handler(text)
      ipcRenderer.on('voice:nativeDictationTranscript', listener)
      return () => ipcRenderer.removeListener('voice:nativeDictationTranscript', listener)
    },
    onNativeDictationError: (handler: (message: string) => void) => {
      const listener = (_e: Electron.IpcRendererEvent, message: string) => handler(message)
      ipcRenderer.on('voice:nativeDictationError', listener)
      return () => ipcRenderer.removeListener('voice:nativeDictationError', listener)
    },
    /** Speak `text` aloud through the gateway's digest + TTS pipeline.
     *  Events arrive via onSpeakEvent; resolves when the stream is done. */
    speak: (text: string, conversationId?: string, verbatim?: boolean) =>
      ipcRenderer.invoke('voice:speak', { text, conversationId, verbatim }),
    ack: (transcript: string) => ipcRenderer.invoke('voice:ack', transcript),
    /** Compare a dictated transcript against what the user actually sent and
     *  fold any mis-hearings into the Dictionary. No-op when auto-learn is off. */
    learnVocabulary: (spoken: string, edited: string) =>
      ipcRenderer.invoke('voice:learnVocabulary', { spoken, edited }),
    /** The warm running right now, or null. Needed because the startup warm
     *  can begin before this window exists and runs for minutes. */
    getWarmState: () => ipcRenderer.invoke('voice:warmState'),
    /** Undo a learned correction: removes it from the dictionary and from the
     *  waiting list, so it does not go active on the next sighting either. */
    forgetVocabulary: (term: string, alias: string) =>
      ipcRenderer.invoke('voice:forgetVocabulary', { term, alias }),
    onVocabularyLearned: (handler: (entries: Array<{ term: string; aliases: string[] }>) => void) => {
      const listener = (_e: Electron.IpcRendererEvent, entries: Array<{ term: string; aliases: string[] }>) => handler(entries)
      ipcRenderer.on('voice:vocabularyLearned', listener)
      return () => ipcRenderer.removeListener('voice:vocabularyLearned', listener)
    },
    stopSpeaking: () => ipcRenderer.invoke('voice:stopSpeaking'),
    /** Temporarily unregister voice hotkeys while a replacement is captured. */
    setHotkeyCaptureActive: (active: boolean) => ipcRenderer.invoke('voice:setHotkeyCaptureActive', active),
    /** Report converse state so the floating capsule can show/hide itself. */
    setHudState: (state: string) => ipcRenderer.invoke('voice:hudState', state),
    /** Live 0..1 audio level for the capsule's meter. Fire-and-forget. */
    setHudLevel: (level: number) => ipcRenderer.send('voice:hudLevel', level),
    onSpeakEvent: (handler: (event: any) => void) => {
      const listener = (_e: Electron.IpcRendererEvent, event: any) => handler(event)
      ipcRenderer.on('voice:speakEvent', listener)
      return () => ipcRenderer.removeListener('voice:speakEvent', listener)
    },
    showError: (message: string) => ipcRenderer.invoke('voice:error', message),
    downloadModel: (model: string) => ipcRenderer.invoke('voice:downloadModel', model),
    deleteModel: (model: string) => ipcRenderer.invoke('voice:deleteModel', model),
    listDownloadedModels: () => ipcRenderer.invoke('voice:listDownloadedModels'),
    onDownloadProgress: (handler: (msg: { model: string; fraction: number }) => void) => {
      const listener = (_e: Electron.IpcRendererEvent, msg: any) => handler(msg)
      ipcRenderer.on('voice:downloadProgress', listener)
      return () => ipcRenderer.removeListener('voice:downloadProgress', listener)
    },
    warmModel: (model: string) => ipcRenderer.invoke('voice:warmModel', model),
    listWarmedModels: () => ipcRenderer.invoke('voice:listWarmedModels'),
    onWarmStart: (handler: (msg: { model: string }) => void) => {
      const listener = (_e: Electron.IpcRendererEvent, msg: any) => handler(msg)
      ipcRenderer.on('voice:warmStart', listener)
      return () => ipcRenderer.removeListener('voice:warmStart', listener)
    },
    onWarmDone: (handler: (msg: { model: string; loadSeconds: number }) => void) => {
      const listener = (_e: Electron.IpcRendererEvent, msg: any) => handler(msg)
      ipcRenderer.on('voice:warmDone', listener)
      return () => ipcRenderer.removeListener('voice:warmDone', listener)
    },
    onWarmError: (handler: (msg: { model: string; error: string }) => void) => {
      const listener = (_e: Electron.IpcRendererEvent, msg: any) => handler(msg)
      ipcRenderer.on('voice:warmError', listener)
      return () => ipcRenderer.removeListener('voice:warmError', listener)
    },
    // "The on-device model is not usable yet", merging the one-shot warm
    // process and the resident helper's own load. `null` means ready.
    onPrepareChange: (handler: (msg: { model: string; startedAt: number } | null) => void) => {
      const listener = (_e: Electron.IpcRendererEvent, msg: any) => handler(msg)
      ipcRenderer.on('voice:prepareChange', listener)
      return () => ipcRenderer.removeListener('voice:prepareChange', listener)
    },
  },
  app: {
    version: () => ipcRenderer.invoke('app:version'),
    // Zoom changed from the View menu (⌘+ / ⌘− / ⌘0).
    onZoom: (handler: (factor: number) => void) => {
      const listener = (_e: Electron.IpcRendererEvent, factor: number) => handler(factor)
      ipcRenderer.on('ui:zoom', listener)
      return () => ipcRenderer.removeListener('ui:zoom', listener)
    },
  },
  terminal: {
    list: (chatId: string) => ipcRenderer.invoke('terminal:list', chatId),
    open: (input: { sessionId?: string; chatId: string; cwd: string; cols: number; rows: number }) => ipcRenderer.invoke('terminal:open', input),
    write: (sessionId: string, data: string) => ipcRenderer.invoke('terminal:write', sessionId, data),
    resize: (sessionId: string, cols: number, rows: number) => ipcRenderer.invoke('terminal:resize', sessionId, cols, rows),
    status: (sessionId: string) => ipcRenderer.invoke('terminal:status', sessionId),
    restart: (input: { sessionId: string; chatId: string; cwd: string; cols: number; rows: number }) => ipcRenderer.invoke('terminal:restart', input),
    close: (sessionId: string) => ipcRenderer.invoke('terminal:close', sessionId),
    onData: (handler: (event: { sessionId: string; chatId: string; data: string }) => void) => {
      const listener = (_e: Electron.IpcRendererEvent, event: { sessionId: string; chatId: string; data: string }) => handler(event)
      ipcRenderer.on('terminal:data', listener)
      return () => ipcRenderer.removeListener('terminal:data', listener)
    },
    onExit: (handler: (event: { sessionId: string; chatId: string; exitCode: number; signal?: number }) => void) => {
      const listener = (_e: Electron.IpcRendererEvent, event: { sessionId: string; chatId: string; exitCode: number; signal?: number }) => handler(event)
      ipcRenderer.on('terminal:exit', listener)
      return () => ipcRenderer.removeListener('terminal:exit', listener)
    },
    // An agent opened or typed into a terminal through the Terminal plugin.
    onAgentOpen: (handler: (event: { chatId: string; sessionId?: string; cwd?: string }) => void) => {
      const listener = (_e: Electron.IpcRendererEvent, event: { chatId: string; sessionId?: string; cwd?: string }) => handler(event)
      ipcRenderer.on('terminal:agentOpen', listener)
      return () => ipcRenderer.removeListener('terminal:agentOpen', listener)
    },
    controlPermission: {
      get: () => ipcRenderer.invoke('terminal:controlPermission:get'),
      approve: (scope: 'once' | 'always') => ipcRenderer.invoke('terminal:controlPermission:approve', scope),
      deny: () => ipcRenderer.invoke('terminal:controlPermission:deny'),
      revoke: () => ipcRenderer.invoke('terminal:controlPermission:revoke'),
    },
    onControlPermission: (handler: (state: unknown) => void) => {
      const listener = (_e: Electron.IpcRendererEvent, state: unknown) => handler(state)
      ipcRenderer.on('terminal:controlPermission', listener)
      return () => ipcRenderer.removeListener('terminal:controlPermission', listener)
    },
  },
  chromeCompanion: {
    status: () => ipcRenderer.invoke('chromeCompanion:status'),
    disconnect: (profileId?: string | null) => ipcRenderer.invoke('chromeCompanion:disconnect', profileId ?? null),
    clients: () => ipcRenderer.invoke('browser:chrome:clients'),
    renameClient: (profileId: string, label: string) => ipcRenderer.invoke('browser:chrome:renameClient', profileId, label),
    activeTab: () => ipcRenderer.invoke('chromeCompanion:activeTab'),
    snapshot: () => ipcRenderer.invoke('chromeCompanion:snapshot'),
    listSessionSites: () => ipcRenderer.invoke('chromeCompanion:listSessionSites'),
    importSites: (name: string, sites: string[], openMissing?: boolean) => ipcRenderer.invoke('chromeCompanion:importSites', name, sites, openMissing === true),
    navigate: (url: string) => ipcRenderer.invoke('chromeCompanion:navigate', url),
    setAccent: (hex: string) => ipcRenderer.invoke('chromeCompanion:setAccent', hex),
    showExtensionFolder: () => ipcRenderer.invoke('chromeCompanion:showExtensionFolder'),
    openExtensionsPage: () => ipcRenderer.invoke('chromeCompanion:openExtensionsPage'),
    installExtensionTo: () => ipcRenderer.invoke('chromeCompanion:installExtensionTo'),
    onStatus: (handler: (state: any) => void) => {
      const listener = (_e: Electron.IpcRendererEvent, state: any) => handler(state)
      ipcRenderer.on('chromeCompanion:status', listener)
      return () => ipcRenderer.removeListener('chromeCompanion:status', listener)
    },
  },
  browser: {
    getState: () => ipcRenderer.invoke('browser:getState'),
    show: (bounds: { x: number; y: number; width: number; height: number }) =>
      ipcRenderer.invoke('browser:show', bounds),
    hide: () => ipcRenderer.invoke('browser:hide'),
    setBounds: (bounds: { x: number; y: number; width: number; height: number }) =>
      ipcRenderer.invoke('browser:setBounds', bounds),
    navigate: (url: string) => ipcRenderer.invoke('browser:navigate', url),
    back: () => ipcRenderer.invoke('browser:back'),
    forward: () => ipcRenderer.invoke('browser:forward'),
    reload: () => ipcRenderer.invoke('browser:reload'),
    stop: () => ipcRenderer.invoke('browser:stop'),
    getPageContext: () => ipcRenderer.invoke('browser:getPageContext'),
    downloads: () => ipcRenderer.invoke('browser:downloads'),
    tabs: () => ipcRenderer.invoke('browser:tabs'),
    newTab: (url?: string, profile?: string | null) => ipcRenderer.invoke('browser:newTab', url, profile),
    switchTab: (id: string) => ipcRenderer.invoke('browser:switchTab', id),
    closeTab: (id: string) => ipcRenderer.invoke('browser:closeTab', id),
    resetSession: () => ipcRenderer.invoke('browser:resetSession'),
    profiles: {
      list: () => ipcRenderer.invoke('browser:profiles:list'),
      save: (name: string) => ipcRenderer.invoke('browser:profiles:save', name),
      setActive: (name: string, enabled: boolean) => ipcRenderer.invoke('browser:profiles:setActive', name, enabled === true),
      setAvatar: (name: string, avatar: string) => ipcRenderer.invoke('browser:profiles:setAvatar', name, avatar),
      delete: (name: string) => ipcRenderer.invoke('browser:profiles:delete', name),
      import: () => ipcRenderer.invoke('browser:profiles:import'),
      syncProfile: (name: string) => ipcRenderer.invoke('browser:profiles:syncProfile', name),
      setExcludedSites: (name: string, sites: string[]) => ipcRenderer.invoke('browser:profiles:setExcludedSites', name, sites),
      setChromeBinding: (name: string, chromeProfileId: string | null) => ipcRenderer.invoke('browser:profiles:setChromeBinding', name, chromeProfileId),
      contents: (name: string) => ipcRenderer.invoke('browser:profiles:contents', name),
    },
    extensions: {
      list: () => ipcRenderer.invoke('browser:extensions:list'),
      discoverChrome: () => ipcRenderer.invoke('browser:extensions:discoverChrome'),
      pick: () => ipcRenderer.invoke('browser:extensions:pick'),
      install: (path: string) => ipcRenderer.invoke('browser:extensions:install', path),
      importFromChrome: (path: string) => ipcRenderer.invoke('browser:extensions:importFromChrome', path),
      setEnabled: (key: string, enabled: boolean) => ipcRenderer.invoke('browser:extensions:setEnabled', key, enabled),
      reload: (key: string) => ipcRenderer.invoke('browser:extensions:reload', key),
      remove: (key: string) => ipcRenderer.invoke('browser:extensions:remove', key),
    },
    controlPermission: {
      get: () => ipcRenderer.invoke('browser:controlPermission:get'),
      approve: (level?: 'write' | 'full') => ipcRenderer.invoke('browser:controlPermission:approve', level ?? 'write'),
      deny: () => ipcRenderer.invoke('browser:controlPermission:deny'),
      revoke: (surface?: 'browser' | 'chrome') => ipcRenderer.invoke('browser:controlPermission:revoke', surface),
    },
    sitePermission: {
      get: () => ipcRenderer.invoke('browser:sitePermission:get'),
      allowForSession: (id: string) => ipcRenderer.invoke('browser:sitePermission:allowForSession', id),
      alwaysAllow: (id: string) => ipcRenderer.invoke('browser:sitePermission:alwaysAllow', id),
      block: (id: string) => ipcRenderer.invoke('browser:sitePermission:block', id),
    },
    onState: (handler: (state: any) => void) => {
      const listener = (_e: Electron.IpcRendererEvent, state: any) => handler(state)
      ipcRenderer.on('browser:state', listener)
      return () => ipcRenderer.removeListener('browser:state', listener)
    },
    onAgentOpen: (handler: (message: { url: string }) => void) => {
      const listener = (_e: Electron.IpcRendererEvent, message: { url: string }) => handler(message)
      ipcRenderer.on('browser:agentOpen', listener)
      return () => ipcRenderer.removeListener('browser:agentOpen', listener)
    },
    onControlPermission: (handler: (state: any) => void) => {
      const listener = (_e: Electron.IpcRendererEvent, state: any) => handler(state)
      ipcRenderer.on('browser:controlPermission', listener)
      return () => ipcRenderer.removeListener('browser:controlPermission', listener)
    },
    onSitePermission: (handler: (state: any) => void) => {
      const listener = (_e: Electron.IpcRendererEvent, state: any) => handler(state)
      ipcRenderer.on('browser:sitePermission', listener)
      return () => ipcRenderer.removeListener('browser:sitePermission', listener)
    },
    onLoginWait: (handler: (event: any) => void) => {
      const listener = (_e: Electron.IpcRendererEvent, event: any) => handler(event)
      ipcRenderer.on('browser:loginWait', listener)
      return () => ipcRenderer.removeListener('browser:loginWait', listener)
    },
    onDownload: (handler: (download: any) => void) => {
      const listener = (_e: Electron.IpcRendererEvent, download: any) => handler(download)
      ipcRenderer.on('browser:download', listener)
      return () => ipcRenderer.removeListener('browser:download', listener)
    },
  },
  updater: {
    check: () => ipcRenderer.invoke('updater:check'),
    download: () => ipcRenderer.invoke('updater:download'),
    install: () => ipcRenderer.invoke('updater:install'),
    lastState: () => ipcRenderer.invoke('updater:lastState'),
    onState: (handler: (state: any) => void) => {
      const listener = (_e: Electron.IpcRendererEvent, state: any) => handler(state)
      ipcRenderer.on('updater:state', listener)
      return () => ipcRenderer.removeListener('updater:state', listener)
    },
  },
  openExternal: (url: string) => ipcRenderer.invoke('open-external', url),
  openPath: (path: string) => ipcRenderer.invoke('shell:openPath', path),
  linkPreview: (url: string) => ipcRenderer.invoke('link-preview', url),
  revealInFolder: (path: string) => ipcRenderer.invoke('shell:showItemInFolder', path),
  readTextFile: (path: string) => ipcRenderer.invoke('file:readText', path),
  readImageFile: (path: string) => ipcRenderer.invoke('file:readImage', path),
  onLog: (handler: (msg: string) => void) => {
    const listener = (_e: Electron.IpcRendererEvent, msg: string) => handler(msg)
    ipcRenderer.on('gateway-log', listener)
    return () => ipcRenderer.removeListener('gateway-log', listener)
  },
})
