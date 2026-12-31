import { ComputerDesktopPanel } from './components/ComputerDesktopPanel'
import { ComputerControlIndicator } from './components/ComputerTab'
import React, { useEffect, useState } from 'react'
import { ChatTab } from './components/ChatTab'
import { BotListPanel } from './components/BotListPanel'
import { SIDEBAR_MODE_KEY, readSidebarMode, nextChatForSidebar, chatInSidebarMode, type SidebarMode } from './components/sidebarMode'
import { ChatListPanel } from './components/ChatListPanel'
import { SettingsOverlay } from './components/SettingsOverlay'
import { VoiceRecorder } from './components/VoiceRecorder'
import { NotificationCenter } from './components/NotificationCenter'
import { ChatsProvider, useChats } from './hooks/useChats'
import { usePullRequestWatcher } from './hooks/usePullRequestWatcher'
import { QuickQuestionProvider } from './hooks/useQuickQuestion'
import { VoiceTurnProvider } from './hooks/useVoiceTurn'
import { useGateway } from './hooks/useGateway'
import { CoreOfflineBanner } from './components/CoreOfflineBanner'
import { UIIcon } from './components/UIIcons'
import { AutomationsView } from './components/AutomationsView'
import { ToolsView } from './components/ToolsView'
import type { BrowserLoginWaitEvent } from './codey-api'
import { branchMessages } from './components/threadModel'
import type { WorkspaceDockTool } from './components/WorkspaceDock'
import { unwrap } from './components/settingsAtoms'
import {
  C,
  applyTheme,
  applyPalette,
  getStoredThemeMode,
  getStoredPalette,
  resolveEffectiveTheme,
  syncAccentToChrome,
  paletteThemeCss,
} from './theme'

// Clears the traffic lights and the floating sidebar toggle when the sidebar is hidden.
const COLLAPSED_HEADER_INSET = 128

const clampLeftPanelWidth = (width: number) => {
  const max = Math.max(180, Math.min(480, window.innerWidth - 320))
  return Math.min(max, Math.max(180, width))
}

const Shell: React.FC = () => {
  const { isRunning, coreState, relaunchApp } = useGateway()
  const { state, createChat, selectChat, openChatById, refreshWorkspaces, refreshChats, sendMessage } = useChats()
  // Keeps the ChatList PR badges current for chats the user isn't looking at.
  usePullRequestWatcher()
  const [sidebarMode, setSidebarMode] = useState<SidebarMode>(() => readSidebarMode(localStorage.getItem(SIDEBAR_MODE_KEY)))
  const [newBotRequested, setNewBotRequested] = useState(false)
  const switchSidebarMode = (mode: SidebarMode) => {
    if (mode === sidebarMode) return
    if (state.selectedChatId) localStorage.setItem(`codey.sidebarChat.${sidebarMode}`, state.selectedChatId)
    setSidebarMode(mode)
    localStorage.setItem(SIDEBAR_MODE_KEY, mode)
    selectChat(nextChatForSidebar(state.chats, state.order, mode, localStorage.getItem(`codey.sidebarChat.${mode}`)))
  }
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [settingsTab, setSettingsTab] = useState<string | undefined>(undefined)
  const [automationsOpen, setAutomationsOpen] = useState(false)
  const [toolsOpen, setToolsOpen] = useState(false)
  const [rightTool, setRightTool] = useState<WorkspaceDockTool | null>(null)
  const [rightDockWidth, setRightDockWidth] = useState<number>(() => {
    const stored = Number(localStorage.getItem('codey.rightDockWidth'))
    return Number.isFinite(stored) ? Math.max(420, Math.min(900, stored)) : 620
  })
  const [browserLoginWait, setBrowserLoginWait] = useState<BrowserLoginWaitEvent | null>(null)
  // Unseen automation-run keys (`${automationId}:${runId}`), for the sidebar
  // badge. A Set so the one-shot 'automation-unseen' push and the on-mount
  // recompute from history can both add to it without racing each other.
  const [unseenRunKeys, setUnseenRunKeys] = useState<Set<string>>(new Set())
  const [leftCollapsed, setLeftCollapsed] = useState<boolean>(
    () => localStorage.getItem('codey.leftPanelCollapsed') === '1'
  )
  const [leftPanelWidth, setLeftPanelWidth] = useState<number>(() => {
    const stored = Number(localStorage.getItem('codey.leftPanelWidth'))
    return clampLeftPanelWidth(stored > 0 ? stored : 280)
  })

  const activeChat = state.selectedChatId ? state.chats[state.selectedChatId] : null

  const selectRightTool = React.useCallback((tool: WorkspaceDockTool | null) => {
    setRightTool(tool)
  }, [])

  const resizeRightDock = (width: number) => {
    setRightDockWidth(width)
    localStorage.setItem('codey.rightDockWidth', String(Math.round(width)))
  }
  useEffect(() => {
    return window.codey.browser.onAgentOpen(() => {
      setSettingsOpen(false)
      setAutomationsOpen(false)
      setToolsOpen(false)
      selectRightTool('browser')
    })
  }, [selectRightTool])

  useEffect(() => {
    return window.codey.browser.onControlPermission(permission => {
      if (!permission.pending) return
      setSettingsOpen(false)
      setAutomationsOpen(false)
      setToolsOpen(false)
      selectRightTool('browser')
    })
  }, [selectRightTool])

  useEffect(() => {
    return window.codey.browser.onLoginWait(event => {
      setBrowserLoginWait(event)
      setSettingsOpen(false)
      setAutomationsOpen(false)
      setToolsOpen(false)
      selectRightTool('browser')
    })
  }, [selectRightTool])

  useEffect(() => {
    if (browserLoginWait?.status !== 'changed') return
    const timer = window.setTimeout(() => setBrowserLoginWait(current =>
      current?.id === browserLoginWait.id ? null : current
    ), 8000)
    return () => window.clearTimeout(timer)
  }, [browserLoginWait])

  const confirmExpiredLogin = async (event: BrowserLoginWaitEvent) => {
    const chat = state.chats[event.chatId]
    const lastMainPrompt = chat && [...branchMessages(chat, null)].reverse().find(m => m.role === 'user')
    await sendMessage(
      event.chatId,
      'I have finished signing in to the Codey Browser. Re-check the current page, retry the blocked website step, and continue the previous task.',
      undefined, undefined, { taskId: event.threadId ?? lastMainPrompt?.taskId ?? null },
    ).catch(() => { /* the chat or thread is gone: nothing left to continue */ })
    setBrowserLoginWait(current => current?.id === event.id ? null : current)
  }

  const openSettings = (tab?: string) => {
    setRightTool(null)
    setSettingsTab(tab)
    setSettingsOpen(true)
  }

  const toggleLeftPanel = () => {
    setLeftCollapsed((prev) => {
      const next = !prev
      localStorage.setItem('codey.leftPanelCollapsed', next ? '1' : '0')
      return next
    })
  }

  const resizeLeftPanel = (clientX: number) => {
    const next = clampLeftPanelWidth(clientX)
    setLeftPanelWidth(next)
    return next
  }

  const startLeftPanelResize = (e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault()
    const onMove = (event: PointerEvent) => resizeLeftPanel(event.clientX)
    const onUp = (event: PointerEvent) => {
      const next = resizeLeftPanel(event.clientX)
      localStorage.setItem('codey.leftPanelWidth', String(next))
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
      document.body.style.cursor = ''
      document.body.style.userSelect = ''
    }
    document.body.style.cursor = 'col-resize'
    document.body.style.userSelect = 'none'
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
  }

  const nudgeLeftPanel = (delta: number) => {
    setLeftPanelWidth((current) => {
      const next = clampLeftPanelWidth(current + delta)
      localStorage.setItem('codey.leftPanelWidth', String(next))
      return next
    })
  }

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const isMeta = e.metaKey || e.ctrlKey
      if (!isMeta) return
      if (e.key === 'n') {
        e.preventDefault()
        if (sidebarMode === 'bots') {
          setLeftCollapsed(false)
          setNewBotRequested(true)
        } else {
          const ws = localStorage.getItem('codey.lastWorkspace') ?? state.workspaces[0]
          if (ws) createChat(ws)
        }
      } else if (e.key === ',') {
        e.preventDefault()
        openSettings()
      } else if (e.key === '\\') {
        e.preventDefault()
        toggleLeftPanel()
      } else if (e.shiftKey && e.key.toLowerCase() === 'b') {
        e.preventDefault()
        selectRightTool(rightTool === 'browser' ? null : 'browser')
      } else if (/^[1-9]$/.test(e.key)) {
        const idx = parseInt(e.key, 10) - 1
        const id = state.order.filter(id => state.chats[id] && chatInSidebarMode(state.chats[id], sidebarMode))[idx]
        if (id) { e.preventDefault(); selectChat(id) }
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [state.order, state.chats, state.workspaces, sidebarMode, createChat, selectChat, activeChat, rightTool, selectRightTool])

  useEffect(() => {
    const off = window.codey.notify.onOpenSettings(() => {
      openSettings('general')
    })
    return off
  }, [])

  // Addition 3: the nav badge must not rely solely on the one-shot
  // 'automation-unseen' push (missed if it fires before this mounts, or if
  // the app was relaunched) — also recompute from history on mount, and
  // listen for live run completions. Without the live path the badge only
  // appeared after a relaunch, since the mount scan was its only source for
  // runs that finished while the app was open. All three paths merge into
  // the same Set, whichever arrives.
  useEffect(() => {
    let cancelled = false
    const offEvent = window.codey.automations.onEvent((ev) => {
      if (ev.type !== 'run-finished' && ev.type !== 'run-parked') return
      setUnseenRunKeys(prev => new Set(prev).add(`${ev.automationId}:${ev.runId}`))
    })
    const off = window.codey.automations.onUnseen((msg) => {
      setUnseenRunKeys(prev => {
        const next = new Set(prev)
        for (const runId of msg.runIds) next.add(`${msg.automationId}:${runId}`)
        return next
      })
    })
    void (async () => {
      try {
        const autos = unwrap(await window.codey.automations.list())
        const perAuto = await Promise.all(autos.map(async a => {
          try {
            const runs = unwrap(await window.codey.automations.history(a.id, 50))
            return runs.filter(r => r.endedAt && !r.seenAt).map(r => `${a.id}:${r.runId}`)
          } catch {
            return [] as string[]
          }
        }))
        if (cancelled) return
        setUnseenRunKeys(prev => {
          const next = new Set(prev)
          for (const keys of perAuto) for (const k of keys) next.add(k)
          return next
        })
      } catch {
        // gateway not ready yet — the push will still arrive when it fires
      }
    })()
    return () => { cancelled = true; off(); offEvent() }
  }, [])

  const openAutomations = () => {
    setRightTool(null)
    setUnseenRunKeys(new Set())
    setAutomationsOpen(true)
  }

  useEffect(() => {
    applyTheme(getStoredThemeMode())
    applyPalette(getStoredPalette())
    const mql = window.matchMedia('(prefers-color-scheme: dark)')
    const onChange = () => {
      if (getStoredThemeMode() === 'system') {
        document.documentElement.dataset.theme = resolveEffectiveTheme('system')
        syncAccentToChrome()
      }
    }
    mql.addEventListener('change', onChange)
    return () => mql.removeEventListener('change', onChange)
  }, [])

  const sidebarToggle = (
    <button
      type="button"
      onClick={toggleLeftPanel}
      title={leftCollapsed ? 'Show sidebar (⌘\\)' : 'Hide sidebar (⌘\\)'}
      aria-label={leftCollapsed ? 'Show sidebar' : 'Hide sidebar'}
      style={styles.sidebarToggle}
    >
      <UIIcon name="panel-left" size={16} filled={!leftCollapsed} />
    </button>
  )

  const sidebarActions = {
    onOpenSettings: openSettings,
    onOpenAutomations: openAutomations,
    onOpenTools: () => { setRightTool(null); setToolsOpen(true) },
    automationsUnseenCount: unseenRunKeys.size,
  }

  return (
    <div style={styles.root}>
      <div style={styles.body}>
        {!leftCollapsed && (
          <div style={{ ...styles.sidebarShell, width: leftPanelWidth }}>
            <div style={styles.sidebarStrip}>{sidebarToggle}</div>
            <div role="group" aria-label="Navigation mode" style={styles.modeTabs}>
              {(['bots', 'workspaces'] as const).map(mode => (
                <button key={mode} type="button" aria-pressed={sidebarMode === mode} onClick={() => switchSidebarMode(mode)}
                  style={{ ...styles.modeTab, color: sidebarMode === mode ? C.fg : C.fg3, fontWeight: sidebarMode === mode ? 600 : 400 }}>
                  {mode === 'bots' ? 'Bots' : 'Workspaces'}
                </button>
              ))}
            </div>
            <div style={{ flex: 1, minHeight: 0, overflow: 'hidden' }}>
            {sidebarMode === 'bots' ? <BotListPanel
              newBotRequested={newBotRequested} onNewBotHandled={() => setNewBotRequested(false)}
              {...sidebarActions}
            /> : <ChatListPanel
              {...sidebarActions}
              onSelectChat={() => { /* keep the selected workspace tool open across chats */ }}
              activeChatId={state.selectedChatId}
            />}
            </div>
            <div
              role="separator"
              aria-label="Resize sidebar"
              aria-orientation="vertical"
              aria-valuemin={180}
              aria-valuemax={480}
              aria-valuenow={leftPanelWidth}
              tabIndex={0}
              onPointerDown={startLeftPanelResize}
              onKeyDown={(e) => {
                if (e.key === 'ArrowLeft') { e.preventDefault(); nudgeLeftPanel(-10) }
                if (e.key === 'ArrowRight') { e.preventDefault(); nudgeLeftPanel(10) }
              }}
              style={styles.sidebarResizeHandle}
            />
          </div>
        )}
        <div style={styles.content}>
          <CoreOfflineBanner state={coreState} onRelaunch={relaunchApp} />
          {activeChat && (
            <div
              key={activeChat.id}
              style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column', overflow: 'hidden' }}
            >
              <ChatTab
                chatId={activeChat.id}
                headerInset={leftCollapsed ? COLLAPSED_HEADER_INSET : undefined}
                isGatewayRunning={isRunning}
                coreFailed={coreState.phase === 'failed'}
                rightPanelMode={rightTool}
                onRightPanelModeChange={selectRightTool}
                rightPanelWidth={rightDockWidth}
                onRightPanelResize={resizeRightDock}
                browserLoginWait={browserLoginWait}
                onConfirmBrowserLogin={event => { void confirmExpiredLogin(event) }}
                onDismissBrowserLogin={() => setBrowserLoginWait(null)}
              />
            </div>
          )}
          {!activeChat && <div style={styles.emptyStrip}><NotificationCenter /></div>}
          {!activeChat && (
            <div style={styles.emptyMain}>
              <div style={styles.emptyCard}>
                <div style={styles.emptyIcon}><UIIcon name="chat" size={30} /></div>
                <div style={styles.emptyTitle}>{sidebarMode === 'bots' ? 'Meet your Bots' : state.order.length === 0 ? 'Start your first chat' : 'Pick up where you left off'}</div>
                <div style={styles.emptyCopy}>{sidebarMode === 'bots' ? 'Choose a Bot to chat, or create a group to work together.' : state.order.length === 0 ? 'Create a chat from the sidebar to give Codey a task.' : null}</div>
              </div>
            </div>
          )}
        </div>
        <ComputerDesktopPanel />
        {/* Keep this after the content: Electron applies drag regions in page
            order, so the chat header's drag region would otherwise cover the
            button and swallow the click that shows the sidebar again. */}
        {leftCollapsed && <div style={styles.floatingToggle}>{sidebarToggle}</div>}
        {settingsOpen && <SettingsOverlay initialTab={settingsTab} onClose={() => { setSettingsOpen(false); setSettingsTab(undefined); refreshWorkspaces(); refreshChats(); window.dispatchEvent(new Event('codey:bots-changed')) }} />}
        {automationsOpen && (
          <AutomationsView
            onClose={() => setAutomationsOpen(false)}
            onOpenRunChat={(chatId) => { setAutomationsOpen(false); void openChatById(chatId) }}
          />
        )}
        {toolsOpen && <ToolsView onClose={() => setToolsOpen(false)} />}
        <VoiceRecorder />
        {!activeChat && <VoiceHotkeyFallback />}
      </div>
      <style>{`
  /* Fallback plus every palette's light/dark variant. */
  ${paletteThemeCss()}
  html, body, #root { height: 100%; margin: 0; background: ${C.bg}; }
  /* Roomy headings open a section with a large top margin. The first block in a
     turn has nothing above it to separate from, so that margin is dead space. */
  .md-roomy > :first-child { margin-top: 0 !important; }
  /* Same argument at the other end: the last block's bottom margin separates it
     from nothing, and it was the largest part of the gap before the timestamp. */
  .md-roomy > :last-child { margin-bottom: 0 !important; }
  /* User bubbles do not need a trailing Markdown block gap: it otherwise
     reads as extra bottom padding below short messages. */
  .md-user > :last-child { margin-bottom: 0 !important; }
  /* Tool-detail labels carry a top margin to separate consecutive blocks. On the
     first label that margin stacks with the card's padding and reads as a
     lopsided top gap. */
  .tool-detail > :first-child { margin-top: 0 !important; }
  /* Find-in-chat (⌘F). The ranges are registered from ChatFindBar via the CSS
     Custom Highlight API, which paints without touching the rendered Markdown.
     The current hit inverts to the accent so it reads apart from the rest. */
  ::highlight(codey-find) { background-color: ${C.yellow}; color: #1a1206; }
  ::highlight(codey-find-active) { background-color: ${C.accent}; color: ${C.onAccent}; }
  body { font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", "Helvetica Neue", sans-serif; color: ${C.fg}; }
  * { box-sizing: border-box; }
  ::-webkit-scrollbar { width: 5px; height: 5px; }
  ::-webkit-scrollbar-track { background: transparent; }
  ::-webkit-scrollbar-thumb { background: ${C.scrollbar}; border-radius: 3px; }
  textarea, input, select, button { font-family: inherit; }
  input, select, textarea { color: ${C.fg}; }
  button { transition: background 0.15s ease, color 0.15s ease, border-color 0.15s ease, transform 0.15s ease; }
  button:not(:disabled):active { transform: scale(0.97); }
  .sidebar-row:hover:not([data-active]):not(:disabled) { background: ${C.surface2} !important; }
  .sidebar-group-add, .bot-row-action { opacity: 0; }
  .sidebar-group:hover .sidebar-group-add, .sidebar-group-add:focus-visible,
  .bot-row:hover .bot-row-action, .bot-row-action:focus-visible, .bot-row-action[aria-pressed="true"] { opacity: 1; }
  button:focus-visible, input:focus-visible, select:focus-visible, textarea:focus-visible { outline: 2px solid ${C.accent}; outline-offset: 2px; }
  @keyframes codey-pulse {
    0%, 100% { opacity: 1; transform: scale(1); }
    50% { opacity: 0.4; transform: scale(0.8); }
  }
`}</style>
    </div>
  )
}

const App: React.FC = () => (
  <ChatsProvider>
    <ComputerControlIndicator />
    <QuickQuestionProvider>
      {/* Above the chat-keyed subtree: a spoken turn outlives the chat view it
          started in, so switching chats can't cut off its reply. */}
      <VoiceTurnProvider>
        <Shell />
      </VoiceTurnProvider>
    </QuickQuestionProvider>
  </ChatsProvider>
)

const styles: Record<string, React.CSSProperties> = {
  root: { display: 'flex', flexDirection: 'column', height: '100vh', background: C.bg, color: C.fg },
  sidebarStrip: {
    height: 44, flexShrink: 0, display: 'flex', alignItems: 'center', justifyContent: 'flex-end', padding: '0 8px',
    // @ts-ignore Electron
    WebkitAppRegion: 'drag',
  },
  sidebarToggle: {
    width: 28, height: 28, background: 'transparent', border: 'none', cursor: 'pointer',
    color: C.fg3, padding: 0, borderRadius: 8,
    display: 'flex', alignItems: 'center', justifyContent: 'center',
    // @ts-ignore Electron
    WebkitAppRegion: 'no-drag',
  },
  floatingToggle: { position: 'absolute', top: 8, left: 82, zIndex: 20 },
  modeTabs: { display: 'flex', gap: 14, padding: '0 16px 10px', flexShrink: 0 },
  modeTab: { padding: 0, border: 'none', background: 'transparent', cursor: 'pointer', fontSize: 13 },
  emptyStrip: {
    height: 44, flexShrink: 0, display: 'flex', alignItems: 'center', justifyContent: 'flex-end', padding: '0 8px',
    // @ts-ignore Electron
    WebkitAppRegion: 'drag',
  },
  body: { flex: 1, display: 'flex', overflow: 'hidden', position: 'relative' },
  sidebarShell: { position: 'relative', height: '100%', flexShrink: 0, display: 'flex', flexDirection: 'column', background: C.sidebarBg, borderRight: `1px solid ${C.border}` },
  sidebarResizeHandle: {
    position: 'absolute', top: 0, right: -7, width: 14, height: '100%', zIndex: 5,
    cursor: 'col-resize',
  },
  content: { flex: 1, overflow: 'hidden', display: 'flex', flexDirection: 'column' },
  emptyMain: { flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', color: C.fg3, padding: 24 },
  emptyCard: { display: 'flex', flexDirection: 'column', alignItems: 'center', maxWidth: 270, textAlign: 'center' },
  emptyIcon: { width: 62, height: 62, borderRadius: 20, display: 'grid', placeItems: 'center', color: C.fg3, background: C.surface2 },
  emptyTitle: { color: C.fg, fontSize: 18, fontWeight: 600, marginTop: 14 },
  emptyCopy: { color: C.fg2, fontSize: 12, lineHeight: 1.5, marginTop: 6 },
}

/**
 * The converse hotkey is handled inside ChatTab, which only mounts when a
 * chat is selected. Without this, pressing it on the empty state does
 * nothing at all — and since the feature is meant to be used while looking
 * away, a silent no-op reads as a broken hotkey.
 */
const VoiceHotkeyFallback: React.FC = () => {
  useEffect(() => window.codey.voice.onConverseHotkey(() => {
    void window.codey.voice.showError('Open a chat first — voice sends to the chat you have selected.')
  }), [])
  return null
}

export default App
