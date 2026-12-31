import { TeamAvatar } from './TeamAvatar'
import { BotInteractionCard } from './BotInteractionCard'
import { AgentSignInCard } from './AgentSignInCard'
import { FolderMissingCard } from './FolderMissingCard'
import { ChatHeaderActions } from './ChatHeaderActions'
import { NotificationCenter } from './NotificationCenter'
import { BotMembers } from './BotMembers'
import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { chatOwnedPrUrl } from './chatPrUrl'
import type { Chat, ChatMessage, ChatSelection, FileAttachment } from '../types'
import type { TeamConfigRaw } from '../../../packages/core/src/workspace'
import { apiService, BotDto } from '../services/api'
import { useChats, chatFlight as chatFlightOf, type QueuedMessage } from '../hooks/useChats'
import { onConfigChanged } from './configChanged'
import { C } from '../theme'
import { Markdown } from './Markdown'
import { LinkPreviewCards } from './LinkPreviewCards'
import { FilePathCwd } from './FilePathLink'
import { PairingModal } from './PairingModal'
import { AttachmentPreview } from './AttachmentPreview'
import { consumePendingPairing } from './pendingPairing'
import { consumePendingThread, onThreadRequest } from './pendingThread'
import { NowPanel } from './NowPanel'
import { FilesPanel, changedFileCount } from './FilesPanel'
import { QuickQuestionView } from './QuickQuestionView'
import { useQuickQuestion } from '../hooks/useQuickQuestion'
import { parseTeamMessage } from './teamMessageFormat'
import { groupMessages } from './teamGroup'
import { InlineRenameTitle } from './InlineRenameTitle'
import { renameBotChat } from './renameBotChat'
import { BotAvatar } from './BotAvatar'
import { botAvatarState } from './botAvatarModel'
import { StatusSidecar } from './StatusSidecar'
import { useStatusPanelEnabled } from './statusPanelPref'
import { isTaskBriefStale, extractSidecarBrief } from './taskHudView'
import { onTeamsChanged } from './teamsChanged'
import { formatHeadline, normalizeTool, ToolDetail, hasDetail } from './toolFormat'
import { defaultThinkingExpanded } from './thinkingState'
import { getThinkingToggles, rememberThinkingToggle } from './thinkingToggles'
import {
  TurnHeader, MESSAGE_ROW_INSET, TURN_TEXT_PADDING, TURN_TEXT_INSET,
  USER_BUBBLE_PADDING_X,
} from './TurnHeader'
import { ACTIVITY_LABEL } from './agentActivity'
import { ShimmerStatus } from './ShimmerStatus'
import { statusLine } from './checklistView'
import { composerPlaceholder } from './coreOfflineView'
import { getDraft, setDraft, subscribeDrafts } from './chatDrafts'
import { isBottomTerminalOpen, setBottomTerminalOpen as rememberBottomTerminalOpen } from './terminalVisibility'
import { modelFitsAgent, AGENT_API_TYPE, AGENT_NAMES, ApiType, CLI_DEFAULT_MODEL, modelFitsApiType } from './modelApiType'
import { useInstalledAgents } from './installedAgents'
import {
  appendMentionContext, applyMention, filterEntries, findActiveMention, findResourceMentions,
  resourceEntry, splitMentionSegments,
} from './mentions'
import { ChatFindBar } from './ChatFindBar'
import type { ActiveMention, MentionEntry, MentionFile } from './mentions'
import { clampFloatingLeft, floatingViewportRight } from './floatingLayer'
import { useGitStatus } from '../hooks/useGitStatus'
import { BranchPicker } from './BranchPicker'
import { CreatePrModal } from './CreatePrModal'
import { UIIcon } from './UIIcons'
import { useVoiceWarm } from './useVoiceWarm'
import { warmBlocksPress, warmTooltip } from './voiceWarmStatus'
import { chatInputHistory, moveInInputHistory } from './chatInputHistory'
import vscodeLogo from '../assets/editors/vscode.svg'
import cursorLogo from '../assets/editors/cursor.svg'
import xcodeLogo from '../assets/editors/xcode.svg'
import type { BrowserLoginWaitEvent } from '../codey-api'
import { WorkspaceDock, type WorkspaceDockTool } from './WorkspaceDock'
import { resolveWorkspaceDockLayout } from './workspaceDockLayout'
import { TerminalPanel } from './TerminalPanel'
import { splitWhiteboardMarkers } from './teamWhiteboardFormat'
import { useVoiceTurn } from '../hooks/useVoiceTurn'
import { VoiceMeter } from './VoiceMeter'
import { ChatMessageNavigator, navigationItemsFor } from './ChatMessageNavigator'
import { EffortLevelLabel, EffortSlider } from './EffortSlider'
import { flushSync } from 'react-dom'
import { fmtTime } from './clockTime'
import { useLatestActions } from '../hooks/useLatestActions'
import { ThreadChips } from './ChatThreads'
import { ThreadPanel } from './ThreadPanel'
import { branchMessages, canStartThread, resolveThreadView, threadInfos, threadViewForMessage, type ThreadInfo, type ThreadView } from './threadModel'
import { chatTurnKey, threadExecution } from '../../../packages/core/src/chat-tasks'

const NO_QUEUED: QueuedMessage[] = []
const NO_MESSAGES: ChatMessage[] = []

const EDITOR_LOGOS: Partial<Record<string, string>> = {
  vscode: vscodeLogo,
  cursor: cursorLogo,
  xcode: xcodeLogo,
}

const STATUS_SIDECAR_HIDDEN_KEY = 'codey.statusSidecarHidden'
const VOICE_GRADIENT_COLORS = ['#ff5f6d', '#ffc371', '#47e6b1', '#38a3f5', '#a86bf5']

interface Props {
  chatId: string
  isGatewayRunning: boolean
  coreFailed?: boolean
  rightPanelMode: WorkspaceDockTool | null
  onRightPanelModeChange: (mode: WorkspaceDockTool | null) => void
  rightPanelWidth: number
  onRightPanelResize: (width: number) => void
  browserLoginWait?: BrowserLoginWaitEvent | null
  onConfirmBrowserLogin?: (event: BrowserLoginWaitEvent) => void
  onDismissBrowserLogin?: () => void
  /** Left padding that clears the traffic lights when the sidebar is hidden. */
  headerInset?: number
}

const SendIcon: React.FC<{ color: string }> = ({ color }) => (
  <svg width={14} height={14} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round">
    <path d="M22 2L11 13M22 2L15 22 11 13 2 9l20-7z" />
  </svg>
)

const StopIcon: React.FC<{ color: string }> = ({ color }) => (
  <svg width={12} height={12} viewBox="0 0 24 24" fill={color}>
    <rect x="4" y="4" width="16" height="16" rx="2" />
  </svg>
)

const ArrowDownIcon: React.FC<{ color: string }> = ({ color }) => (
  <svg width={16} height={16} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
    <path d="M12 5v14M6 13l6 6 6-6" />
  </svg>
)


interface PermissionCardProps {
  toolNames: string[]
  onAllow: () => Promise<void>
  onDeny: () => Promise<void>
}

/** A permission denial ends the current Claude turn, so this card makes the
 * persistence and resume behaviour explicit instead of presenting an
 * ambiguous Accept/Deny pair. */
const PermissionCard: React.FC<PermissionCardProps> = ({ toolNames, onAllow, onDeny }) => {
  const [decision, setDecision] = useState<'allow' | 'deny' | null>(null)
  const [error, setError] = useState<string | null>(null)

  const decide = async (next: 'allow' | 'deny') => {
    if (decision) return
    setDecision(next)
    setError(null)
    try {
      await (next === 'allow' ? onAllow() : onDeny())
    } catch (err) {
      setDecision(null)
      setError((err as Error).message || 'Something went wrong. Please try again.')
    }
  }

  return (
    <div style={styles.permissionBanner} role="alertdialog" aria-label="Tool permission request">
      <div style={styles.permissionHeader}>
        <span style={styles.permissionIcon} aria-hidden="true">
          <UIIcon name="key" size={17} strokeWidth={1.9} />
        </span>
        <div style={styles.permissionCopy}>
          <div style={styles.permissionTitle}>Permission needed to continue</div>
          <div style={styles.permissionText}>
            Allow {toolNames.length === 1 ? 'this tool' : 'these tools'} for this project?
          </div>
        </div>
      </div>
      <div style={styles.permissionTools} aria-label="Requested tools">
        {toolNames.map((name, index) => (
          <code key={`${name}-${index}`} style={styles.permissionTool}>{name}</code>
        ))}
      </div>
      <div style={styles.permissionNote}>
        Allowing saves these tools for this project, then resumes the interrupted task.
      </div>
      {error && <div style={styles.permissionError} role="alert">Couldn’t update permissions: {error}</div>}
      <div style={styles.permissionActions}>
        <button
          style={{ ...styles.permissionDeny, ...(decision ? styles.permissionButtonDisabled : null) }}
          disabled={decision !== null}
          onClick={() => { void decide('deny') }}
        >
          {decision === 'deny' ? 'Blocking…' : 'Keep blocked'}
        </button>
        <button
          style={{ ...styles.permissionAllow, ...(decision ? styles.permissionButtonDisabled : null) }}
          disabled={decision !== null}
          onClick={() => { void decide('allow') }}
        >
          {decision === 'allow' ? 'Allowing…' : 'Allow & continue'}
        </button>
      </div>
    </div>
  )
}

/** Elapsed recording time. A counter answers "is it still listening?" without
 *  a sentence of prose, and reassures during a long dictation. */
const VoiceElapsed: React.FC<{ since: number }> = ({ since }) => {
  const [now, setNow] = useState(Date.now())
  useEffect(() => {
    setNow(Date.now())
    const id = setInterval(() => setNow(Date.now()), 250)
    return () => clearInterval(id)
  }, [since])
  const total = Math.max(0, Math.floor((now - since) / 1000))
  const mm = Math.floor(total / 60)
  const ss = String(total % 60).padStart(2, '0')
  return <span style={styles.voiceStatusText}>{mm}:{ss}</span>
}

const UploadCloudIcon: React.FC<{ color: string; size?: number }> = ({ color, size = 32 }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={1.6} strokeLinecap="round" strokeLinejoin="round">
    <path d="M16 16l-4-4-4 4" />
    <path d="M12 12v9" />
    <path d="M20.39 18.39A5 5 0 0018 9h-1.26A8 8 0 103 16.3" />
    <path d="M16 16l-4-4-4 4" />
  </svg>
)

const FileIcon: React.FC<{ color: string; size?: number }> = ({ color, size = 14 }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round">
    <path d="M14 2H6a2 2 0 00-2 2v16a2 2 0 002 2h12a2 2 0 002-2V8z" />
    <path d="M14 2v6h6" />
  </svg>
)

const FolderIcon: React.FC<{ color: string; size?: number }> = ({ color, size = 14 }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round">
    <path d="M3 7a2 2 0 012-2h4l2 2h8a2 2 0 012 2v8a2 2 0 01-2 2H5a2 2 0 01-2-2z" />
  </svg>
)

const assetUrl = (absPath: string): string =>
  `codey-asset://file/${encodeURIComponent(absPath)}`

const formatBytes = (n: number): string => {
  if (!Number.isFinite(n) || n < 0) return ''
  if (n < 1024) return `${n} B`
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(n < 10 * 1024 ? 1 : 0)} KB`
  return `${(n / (1024 * 1024)).toFixed(n < 10 * 1024 * 1024 ? 1 : 0)} MB`
}

// A long user message is folded into a small preview by default; the user can
// expand it on demand so the transcript isn't dominated by one big paste.
const USER_MSG_COLLAPSE_CHARS = 600
const USER_MSG_COLLAPSE_LINES = 12

const UserMessageContent: React.FC<{ content: string }> = ({ content }) => {
  const lineCount = content.split('\n').length
  const isLong = content.length > USER_MSG_COLLAPSE_CHARS || lineCount > USER_MSG_COLLAPSE_LINES
  const [expanded, setExpanded] = useState(false)

  if (!isLong) return <Markdown variant="user">{content}</Markdown>

  if (expanded) {
    return (
      <div>
        <Markdown variant="user">{content}</Markdown>
        <div style={userFoldStyles.lessRow}>
          <button style={userFoldStyles.btn} onClick={() => setExpanded(false)}>Show less ▲</button>
        </div>
      </div>
    )
  }

  return (
    <div style={userFoldStyles.wrap}>
      <div style={userFoldStyles.clamp}>
        <Markdown variant="user">{content}</Markdown>
      </div>
      <div style={userFoldStyles.fade}>
        <button style={userFoldStyles.btn} onClick={() => setExpanded(true)} title={`${lineCount} lines · ${content.length.toLocaleString()} chars`}>
          Show more ▾
        </button>
      </div>
    </div>
  )
}

const userFoldStyles: Record<string, React.CSSProperties> = {
  wrap: { position: 'relative' },
  // Clamp the real message to a few lines; the fade block below hides the cut.
  clamp: { maxHeight: '7.5em', overflow: 'hidden' },
  // A short gradient block at the bottom that fades into the bubble and holds
  // the unfold button. The gradient ignores clicks; the button takes them.
  fade: {
    position: 'absolute', left: 0, right: 0, bottom: 0, height: 44,
    display: 'flex', alignItems: 'flex-end', justifyContent: 'center',
    background: `linear-gradient(to bottom, transparent, ${C.userBg})`,
    pointerEvents: 'none',
  },
  // Center the "Show less" button to match the centered "Show more" above.
  lessRow: { display: 'flex', justifyContent: 'center', marginTop: 6 },
  btn: {
    pointerEvents: 'auto', background: 'rgba(255,255,255,0.18)', border: 'none',
    color: C.onUser, fontSize: 12, fontWeight: 600,
    padding: '2px 10px', borderRadius: 8, cursor: 'pointer',
    backdropFilter: 'blur(2px)',
  },
}

type ModelEntry = { apiType: ApiType; model: string }

const LiveActivity: React.FC<{ toolCalls?: import('../types').ToolCallEntry[] }> = ({ toolCalls }) => {
  const [expanded, setExpanded] = useState(false)
  if (!toolCalls || toolCalls.length === 0) return null
  const pending = new Map<string, { id: string; tool?: string; input?: Record<string, unknown> }>()
  let lastDone: { tool?: string; input?: Record<string, unknown>; output?: string } | null = null
  for (const tc of toolCalls) {
    if (tc.type === 'tool_start') {
      pending.set(normalizeTool(tc.tool), { id: tc.id, tool: tc.tool, input: tc.input })
    } else if (tc.type === 'tool_end') {
      const key = normalizeTool(tc.tool)
      const p = pending.get(key)
      if (p) { lastDone = { tool: p.tool, input: p.input, output: tc.output }; pending.delete(key) }
      else { lastDone = { tool: tc.tool, output: tc.output } }
    }
  }
  const active = pending.size > 0 ? Array.from(pending.values()).pop()! : null
  const target = active ?? lastDone
  if (!target) return null
  const headline = formatHeadline(target.tool, target.input ?? {})
  const detailTarget = active
    ? { tool: active.tool, input: active.input ?? {}, output: undefined as string | undefined }
    : lastDone
      ? { tool: lastDone.tool, input: lastDone.input ?? {}, output: lastDone.output }
      : null
  const canExpand = !!detailTarget && hasDetail(detailTarget.tool, detailTarget.input, detailTarget.output)
  return (
    <div>
      <div
        style={{ ...styles.liveActivity, cursor: canExpand ? 'pointer' : 'default' }}
        onClick={canExpand ? () => setExpanded(v => !v) : undefined}
      >
        <span style={active ? styles.liveActivityMarkerActive : styles.liveActivityMarker}>
          {canExpand ? (
            <span style={{ ...styles.liveActivityChevron, transform: expanded ? 'rotate(90deg)' : 'rotate(0deg)' }}>
              <UIIcon name="disclosure" size={12} />
            </span>
          ) : (
            <span style={active ? styles.liveActivityDotActive : styles.liveActivityDot} />
          )}
        </span>
        <span style={styles.liveActivityText}>{headline}</span>
      </div>
      {expanded && canExpand && detailTarget && (
        <div className="tool-detail" style={styles.liveActivityDetail}>
          <ToolDetail rawTool={detailTarget.tool} input={detailTarget.input} output={detailTarget.output} />
        </div>
      )}
    </div>
  )
}

const ThinkingBlock: React.FC<{
  thinking: string
  hasAnswer: boolean
  isComplete: boolean
}> = ({ thinking, hasAnswer, isComplete }) => {
  const [userToggled, setUserToggled] = useState<boolean | null>(null)
  if (!thinking.trim()) return null
  const expanded = userToggled ?? defaultThinkingExpanded({ hasAnswer, isComplete })
  return (
    <div>
      <div style={styles.thinkingToggle} onClick={() => setUserToggled(!expanded)}>
        <span style={{ ...styles.teamStepChevron, transform: expanded ? 'rotate(90deg)' : 'rotate(0deg)' }}>▶</span>
        <span>{expanded ? 'Hide thinking' : 'Show thinking'}</span>
      </div>
      {expanded && (
        <div style={styles.thinkingWrap}>
          <div style={{ ...styles.thinkingBody, marginLeft: 0, marginBottom: 0, paddingBottom: 40 }}>{thinking}</div>
          <div style={styles.thinkingFade}>
            <button
              type="button"
              style={styles.thinkingFadeBtn}
              onClick={() => setUserToggled(false)}
            >
              Hide thinking ▲
            </button>
          </div>
        </div>
      )}
    </div>
  )
}

const stepDomId = (messageId: string, stepNum: number) => `step-${messageId}-${stepNum}`

const TeamMessage: React.FC<{
  bots: BotDto[]
  messageId: string
  parsed: NonNullable<ReturnType<typeof parseTeamMessage>>
  isStreaming: boolean
  isComplete: boolean
  thinkingByStep?: Record<number, string>
  expanded: Set<string>
  setExpanded: React.Dispatch<React.SetStateAction<Set<string>>>
}> = ({ bots, messageId, parsed, isStreaming, isComplete, thinkingByStep, expanded, setExpanded }) => {
  const lastIdx = parsed.steps.length - 1
  return (
    <div>
      {parsed.summary && (
        <div style={styles.teamSummary}>🧭 {parsed.summary}</div>
      )}
      {parsed.steps.map((s, i) => {
        const baseKey = `${messageId}::${s.step}`
        const bodyKey = `${baseKey}::body`
        const isLastDuringStream = isStreaming && i === lastIdx
        const cardStyle = isLastDuringStream
          ? { ...styles.teamStepCard, ...styles.teamStepCardActive }
          : styles.teamStepCard
        return (
          <div key={baseKey} id={stepDomId(messageId, s.step)} style={cardStyle}>
            <div style={styles.teamStepHeader}>
              <BotAvatar name={s.bot} config={bots.find(w => w.name === s.bot)?.config.avatar} state={/^❌/.test(s.output.trim()) ? 'failed' : isLastDuringStream ? 'working' : isComplete ? 'done' : 'stopped'} /><span style={styles.teamStepLabel}>{bots.find(w => w.name === s.bot)?.config.displayName || s.bot}</span>
              {isLastDuringStream && <span style={styles.teamStepRunning}>● running</span>}
            </div>
            <div style={styles.teamStepBody}>
              {isLastDuringStream ? (
                <Markdown variant="assistant">{s.output || '…'}</Markdown>
              ) : (
                <div>
                  {thinkingByStep?.[s.step] && (
                    <ThinkingBlock
                      thinking={thinkingByStep[s.step]}
                      hasAnswer={!!s.output.trim()}
                      isComplete={isComplete}
                    />
                  )}
                  <Markdown variant="assistant">{s.output}</Markdown>
                </div>
              )}
            </div>
          </div>
        )
      })}
    </div>
  )
}

// Slack-style scroll following: anything within this many pixels of the bottom
// counts as "pinned to the latest message", so tiny sub-pixel gaps and the odd
// rounding error don't break the follow.
const BOTTOM_STICK_PX = 24

const NO_CHOICES: string[] = []
/** Enough to fill the tallest window. */
const FIRST_ROWS = 30
const ROWS_PER_STEP = 40

/** What a row can ask of the chat. The functions never change identity (see
 *  `useLatestActions`), so they never make a row draw again. */
interface RowActions {
  select: (msg: ChatMessage) => void
  setThinking: (messageId: string, open: boolean) => void
  askAgentAboutFallback: (detail: string, fallback: { from: string; to: string }) => void
  setEditDraft: (text: string) => void
  cancelEdit: () => void
  startEdit: (msg: ChatMessage) => void
  saveEdit: (msg: ChatMessage) => Promise<void>
  copyMessage: (msg: ChatMessage) => Promise<void>
  resendMessage: (text: string, attachments?: FileAttachment[], taskId?: string) => Promise<void>
  rerunUserMessage: (userMessageId: string) => void
  undoFromMessage: (msg: ChatMessage) => Promise<void>
  redoFromMessage: (msg: ChatMessage) => Promise<void>
  openThread: (view: ThreadView | null) => void
  preview: (attachment: FileAttachment) => void
  setExpandedSteps: React.Dispatch<React.SetStateAction<Set<string>>>
  folderChanged: (dir: string) => void
  setMultiChoice: React.Dispatch<React.SetStateAction<string[]>>
  answer: (msg: ChatMessage, text: string) => void
  permission: (allow: boolean) => Promise<void>
}

interface RowProps {
  msg: ChatMessage
  chatId: string
  workspaceName: string
  workingDir?: string
  isolated: boolean
  bots: BotDto[]
  /** A bot reply's turn is the one running now. */
  memberActive: boolean
  /** The last message of the chat. */
  isNewest: boolean
  /** The newest message while the main turn runs. */
  live: boolean
  isSelected: boolean
  isEditing: boolean
  editDraft: string
  undone: boolean
  canRedo: boolean
  canResend: boolean
  copied: boolean
  thinkingToggle: boolean | undefined
  offerThread: boolean
  threadOpenHere: boolean
  anchoredThreads: ThreadInfo[] | undefined
  /** Set only on a row that has threads. */
  runningThreads: ReadonlySet<string> | undefined
  askingThreads: ReadonlySet<string> | undefined
  expandedSteps: Set<string>
  /** The next three matter to the newest row only; the rest get constants. */
  busy: boolean
  multiChoice: string[]
  permissionTools: string[] | undefined
  /** The conversation, for the cards of a failed turn. */
  cardMessages: ChatMessage[]
  act: RowActions
}

/**
 * One message of the transcript. Memoized on plain values, so typing, a tick of
 * the clock or a streamed word draws the rows it changes and no others. A new
 * thing a row shows has to come in as a prop here, never through a closure.
 */
const TranscriptRow = React.memo(function TranscriptRow({
  msg, chatId, workspaceName, workingDir, isolated, bots, memberActive, isNewest, live, isSelected, isEditing, editDraft,
  undone, canRedo, canResend, copied, thinkingToggle, offerThread, threadOpenHere, anchoredThreads, runningThreads,
  askingThreads, expandedSteps, busy, multiChoice, permissionTools, cardMessages, act,
}: RowProps) {
  // Reveals a user's footer or an assistant turn's agent/model identity
  // without giving either feature a narrower hit area.
  const [hovered, setHovered] = useState(false)
  const isBotMessage = !!msg.bot && !msg.builtinMember && !msg.teamFinal
  const member = isBotMessage ? bots.find(w => w.name.toLowerCase() === msg.bot!.toLowerCase()) : undefined
  const memberState = botAvatarState(msg, memberActive)
  const isUser = msg.role === 'user'
  return (
    <div data-chat-navigation-id={msg.id}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      onDoubleClick={isUser ? undefined : () => act.select(msg)}
      style={{
        display: 'flex', flexDirection: 'column',
        alignItems: isUser ? 'flex-end' : 'flex-start',
        marginBottom: isUser ? 4 : 20,
        cursor: isUser ? 'default' : 'pointer',
        paddingLeft: !isUser ? MESSAGE_ROW_INSET : 0,
        transform: isSelected ? 'translateY(-3px)' : 'translateY(0)',
        transition: 'transform 0.18s ease, opacity 0.18s ease',
        opacity: undone ? 0.5 : 1,
      }}
    >
      <div style={isUser ? {
        minWidth: 0, maxWidth: 'min(84%, 88ch)', padding: `10px ${USER_BUBBLE_PADDING_X}px`,
        borderRadius: 14,
        background: C.userBg,
        color: C.onUser, fontSize: 14, lineHeight: 1.55,
        overflowWrap: 'anywhere', wordBreak: 'break-word',
      } : {
        // The bubble marks "what the user said". An assistant reply
        // reads as a document, in the transcript's centered column.
        minWidth: 0, width: '100%', maxWidth: '100%',
        // Padding on all four sides so the selected highlight reads as a
        // card rather than a rectangle cut through the text. It is
        // unconditional — applying it only when selected would shift the
        // whole reply the moment you click it.
        padding: `8px ${TURN_TEXT_PADDING}px 6px`,
        // A neutral tint: selecting a turn is a quiet state, so it does not
        // spend the accent, which is kept for the next action.
        borderRadius: 8,
        background: isSelected ? C.surface2 : 'transparent',
        // The reply a thread is open on is marked on its left edge, so
        // the panel beside the chat visibly belongs to it.
        boxShadow: threadOpenHere ? `inset 2px 0 0 ${C.accent}` : undefined,
        // fontSize/lineHeight stay compact: non-Markdown children
        // inherit them. Roomy applies inside <Markdown layout="roomy">.
        color: C.fg, fontSize: 14, lineHeight: 1.55,
        overflowWrap: 'anywhere', wordBreak: 'break-word',
        transition: 'border-color 0.18s ease, background 0.18s ease, box-shadow 0.18s ease',
      }}>
        {/* Aide, Advisor and the team final answer read like a plain
            Codey reply: no member header at all. Only real bots
            get a name and an avatar, folded into TurnHeader's own row
            so the name sits directly above the reply instead of on a
            separate row with a gap under it. */}
        {!isUser && (() => {
          const thinking = msg.thinking?.trim() ?? ''
          // Keyed off the in-flight turn rather than msg.isComplete:
          // messages persisted before isComplete existed would
          // otherwise lose their rule and timestamp for good.
          const streaming = isBotMessage ? memberActive && msg.botStatus !== 'done' && msg.botStatus !== 'failed' : live
          const expanded = thinkingToggle
            ?? defaultThinkingExpanded({
              hasAnswer: !!msg.content.trim(),
              isComplete: msg.isComplete ?? false,
            })
          const setThinkingExpanded = (next: boolean) => act.setThinking(msg.id, next)
          return (
            <>
              <TurnHeader
                msg={msg}
                hasThinking={!!thinking}
                turnComplete={!streaming}
                expanded={expanded}
                onToggle={() => setThinkingExpanded(!expanded)}
                onAskAgentAboutFallback={act.askAgentAboutFallback}
                leftAvatar={isBotMessage ? (
                  <BotAvatar name={msg.bot!} config={member?.config.avatar} state={memberState} />
                ) : undefined}
                leftLabel={isBotMessage ? <strong>{member?.config.displayName || msg.bot}</strong> : undefined}
                messageHovered={hovered}
              />
              {!!thinking && expanded && (
                <div style={styles.thinkingWrap}>
                  <div style={{ ...styles.thinkingBody, marginLeft: 0, marginBottom: 0, paddingBottom: 40 }}>{thinking}</div>
                  <div style={styles.thinkingFade}>
                    <button
                      type="button"
                      style={styles.thinkingFadeBtn}
                      onClick={() => setThinkingExpanded(false)}
                    >
                      Hide thinking ▲
                    </button>
                  </div>
                </div>
              )}
            </>
          )
        })()}
        {!isUser && (isBotMessage ? memberActive && memberState === 'working' : live) && (
          <LiveActivity toolCalls={msg.toolCalls} />
        )}
        {!msg.authRequired && !msg.folderMissing && (msg.content || (!isUser && msg.userQuestion?.question)) && (() => {
          if (isUser) {
            if (isEditing) return (
              <div style={styles.msgEditBox}>
                <textarea
                  autoFocus
                  value={editDraft}
                  onChange={e => act.setEditDraft(e.target.value)}
                  onKeyDown={e => {
                    if (e.key === 'Escape') { e.preventDefault(); act.cancelEdit() }
                    if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); void act.saveEdit(msg) }
                  }}
                  rows={Math.min(12, Math.max(2, editDraft.split('\n').length))}
                  style={styles.msgEditArea}
                />
                <div style={styles.msgEditActions}>
                  <button style={styles.msgEditCancel} onClick={() => act.cancelEdit()}>Cancel</button>
                  <button
                    style={{ ...styles.msgEditSave, opacity: canResend && editDraft.trim() ? 1 : 0.5 }}
                    disabled={!canResend || !editDraft.trim()}
                    onClick={() => { void act.saveEdit(msg) }}
                    title="Send the edited message (⌘↵)"
                  >Save & send</button>
                </div>
              </div>
            )
            return <UserMessageContent content={msg.content} />
          }
          const raw = msg.content || msg.userQuestion?.question || ''
          // A bot reply is an ordinary assistant reply. The only
          // thing it does not share with one is the marker protocol,
          // which is whiteboard bookkeeping rather than prose.
          const text = isBotMessage ? (splitWhiteboardMarkers(raw).stripped || '…') : raw
          const parsed = isBotMessage || msg.builtinMember || msg.teamFinal ? null : parseTeamMessage(text)
          const isStreaming = isBotMessage
            ? memberActive && msg.botStatus !== 'done' && msg.botStatus !== 'failed'
            : live
          if (!parsed) return (
            <div>
              <Markdown variant="assistant" layout="roomy">{text}</Markdown>
              {/* Cards wait for the stream to settle — a half-typed
                  URL would fetch a page the reply never meant. */}
              {!isStreaming && <LinkPreviewCards text={text} />}
            </div>
          )
          return (
            <TeamMessage
              bots={bots}
              messageId={msg.id}
              parsed={parsed}
              isStreaming={isStreaming}
              isComplete={msg.isComplete ?? false}
              thinkingByStep={msg.thinkingByStep}
              expanded={expandedSteps}
              setExpanded={act.setExpandedSteps}
            />
          )
        })()}
        {!isUser && msg.botFailureReason && msg.botFailureReason !== msg.content && <div role="alert" style={{ color: C.red }}>{msg.botFailureReason}</div>}
        {isUser && msg.attachments && msg.attachments.length > 0 && (
          <div style={styles.attachmentsContainer}>
            {msg.attachments.map(att => {
              const isImage = att.mimeType.startsWith('image/')
              const open = () => act.preview(att)
              if (isImage) {
                return (
                  <img
                    key={att.id}
                    src={assetUrl(att.path)}
                    alt={att.name}
                    title={att.name}
                    style={styles.attachmentImage}
                    onClick={open}
                  />
                )
              }
              return (
                <div key={att.id} style={styles.attachmentFileChip} onClick={open} title={`${att.name} · ${formatBytes(att.size)}`}>
                  <div style={styles.attachmentFileIcon}><FileIcon color={C.onUser} /></div>
                  <div style={styles.attachmentFileMeta}>
                    <span style={styles.attachmentFileName}>{att.name}</span>
                    <span style={styles.attachmentFileSize}>{formatBytes(att.size)}</span>
                  </div>
                </div>
              )
            })}
          </div>
        )}
      </div>
      {msg.botInteraction && <BotInteractionCard chatId={chatId} message={msg} />}
      {/* Signed out: the card stands in for the raw error, which stays one click away. */}
      {/* Folder gone: the card offers to repoint the workspace instead of the raw error. */}
      {msg.folderMissing && !msg.authRequired && (
        <FolderMissingCard
          workspaceName={workspaceName}
          message={msg}
          messages={cardMessages}
          busy={!canResend}
          onRerun={act.rerunUserMessage}
          onFolderChanged={act.folderChanged}
        />
      )}
      {msg.authRequired && (
        <AgentSignInCard
          chatId={chatId}
          cwd={workingDir}
          message={msg}
          messages={cardMessages}
          busy={!canResend}
          onRerun={act.rerunUserMessage}
        />
      )}
      {msg.role === 'assistant'
        && isNewest
        && msg.userQuestion
        && msg.userQuestion.options.length > 0
        && (
          msg.userQuestion.multiSelect ? (
            <div style={styles.choiceRow} onDoubleClick={e => e.stopPropagation()}>
              {msg.userQuestion.options.map((opt, i) => {
                const picked = multiChoice.includes(opt.label)
                return (
                  <button
                    key={i}
                    style={{
                      ...styles.choiceButton,
                      ...(picked ? styles.choiceButtonPicked : null),
                    }}
                    disabled={busy}
                    onClick={() => act.setMultiChoice(prev =>
                      prev.includes(opt.label)
                        ? prev.filter(l => l !== opt.label)
                        : [...prev, opt.label]
                    )}
                  >
                    <span style={styles.choiceLabel}>
                      <span style={styles.choiceCheck}>{picked ? '☑' : '☐'}</span>
                      {opt.label}
                    </span>
                    {opt.description && <span style={styles.choiceDesc}>{opt.description}</span>}
                  </button>
                )
              })}
              <button
                style={{
                  ...styles.choiceSubmit,
                  opacity: multiChoice.length === 0 ? 0.5 : 1,
                  cursor: multiChoice.length === 0 ? 'default' : 'pointer',
                }}
                disabled={busy || multiChoice.length === 0}
                onClick={() => { act.answer(msg, multiChoice.join(', ')) }}
              >
                Submit{multiChoice.length > 0 ? ` (${multiChoice.length})` : ''}
              </button>
            </div>
          ) : (
            <div style={styles.choiceRow} onDoubleClick={e => e.stopPropagation()}>
              {msg.userQuestion.options.map((opt, i) => (
                <button
                  key={i}
                  style={styles.choiceButton}
                  disabled={busy}
                  onClick={() => { act.answer(msg, opt.label) }}
                >
                  <span style={styles.choiceLabel}>{opt.label}</span>
                  {opt.description && <span style={styles.choiceDesc}>{opt.description}</span>}
                </button>
              ))}
            </div>
          )
        )
      }
      {msg.role === 'assistant'
        && !msg.userQuestion
        && msg.choices
        && msg.choices.length > 0
        && isNewest
        && (
          <div style={styles.choiceRow}>
            {msg.choices.map((label, i) => (
              <button
                key={i}
                style={styles.choiceButton}
                disabled={busy}
                onClick={() => { act.answer(msg, label) }}
              >
                {label}
              </button>
            ))}
          </div>
        )
      }
      {msg.role === 'assistant'
        && isNewest
        && permissionTools
        && (
          <PermissionCard
            toolNames={permissionTools}
            onAllow={() => act.permission(true)}
            onDeny={() => act.permission(false)}
          />
        )
      }
      {/* Model, fallback, tokens and duration now live in TurnHeader.
          The timestamp stays here so it does not compete with the
          turn's identity for the reader's attention. */}
      {/* The timestamp records when the turn landed, so it waits until
          the turn has landed. */}
      {!(!isUser && live) && (
      <div
        style={{
          ...styles.tsLabel,
          // A user turn is right-aligned, so its timestamp lines up on
          // the bubble's right text edge; an assistant turn is
          // left-aligned, so its timestamp lines up on the left. The
          // footer sits inside the message row, which already carries
          // MESSAGE_ROW_INSET, so only the remainder is needed there.
          paddingLeft: isUser ? 0 : TURN_TEXT_INSET - MESSAGE_ROW_INSET,
          paddingRight: isUser ? USER_BUBBLE_PADDING_X : 0,
          ...(isUser ? null : { justifyContent: 'flex-start' as const, gap: 12 }),
          // A user footer is revealed on hover. It stays in the layout
          // at zero opacity so hovering never nudges the transcript.
          ...(isUser ? {
            // Pinned to the bubble's right text edge: actions first,
            // timestamp last, so the row ends where the bubble ends.
            justifyContent: 'flex-end' as const,
            opacity: hovered || isEditing ? 1 : 0,
            pointerEvents: (hovered || isEditing ? 'auto' : 'none') as React.CSSProperties['pointerEvents'],
            transition: 'opacity 0.12s ease',
          } : null),
        }}
      >
        {isUser && !isEditing && (
          <div style={styles.msgActions}>
            <button
              style={styles.msgActionBtn}
              onClick={() => { void act.copyMessage(msg) }}
              title="Copy message"
              aria-label="Copy message"
            >
              <UIIcon name={copied ? 'check' : 'copy'} size={13} color={C.fg3} />
            </button>
            <button
              style={{ ...styles.msgActionBtn, opacity: canResend ? 1 : 0.4, cursor: canResend ? 'pointer' : 'default' }}
              disabled={!canResend}
              onClick={() => { void act.resendMessage(msg.content, msg.attachments, msg.taskId) }}
              title={canResend ? 'Send this message again' : 'Wait for the current turn to finish'}
              aria-label="Retry message"
            >
              <UIIcon name="refresh" size={13} color={C.fg3} />
            </button>
            {(isolated
              ? msg.checkpoint && !msg.checkpoint.undone
              // Shared checkout: only turns with a complete file record.
              : msg.turnFiles && !msg.undone) && (
              <button
                style={{ ...styles.msgActionBtn, opacity: canResend ? 1 : 0.4, cursor: canResend ? 'pointer' : 'default' }}
                disabled={!canResend}
                onClick={() => { void act.undoFromMessage(msg) }}
                title={canResend ? 'Undo the file changes from this turn on' : 'Wait for the current turn to finish'}
                aria-label="Undo file changes from this turn"
              >
                <UIIcon name="undo" size={13} color={C.fg3} />
              </button>
            )}
            <button
              style={{ ...styles.msgActionBtn, opacity: canResend ? 1 : 0.4, cursor: canResend ? 'pointer' : 'default' }}
              disabled={!canResend}
              onClick={() => act.startEdit(msg)}
              title={canResend ? 'Edit and send again' : 'Wait for the current turn to finish'}
              aria-label="Edit message"
            >
              <UIIcon name="edit" size={13} color={C.fg3} />
            </button>
          </div>
        )}
        <span>{fmtTime(msg.timestamp)}</span>
        {offerThread && (
          <button
            style={{
              ...styles.threadStartBtn,
              // Always offered on the newest reply, where a side
              // question is most likely; on hover everywhere else. It
              // keeps its place either way so nothing shifts.
              opacity: hovered || isNewest ? 1 : 0,
              pointerEvents: (hovered || isNewest ? 'auto' : 'none') as React.CSSProperties['pointerEvents'],
            }}
            onClick={e => { e.stopPropagation(); act.openThread({ kind: 'draft', anchorMessageId: msg.id }) }}
            onDoubleClick={e => e.stopPropagation()}
            title="Ask about this reply in a side thread, in the right panel. The main chat stays as it is. Double-clicking the reply does the same."
          >
            <UIIcon name="thread" size={13} />
            <span>Reply in thread</span>
          </button>
        )}
      </div>
      )}
      {anchoredThreads && (
        <div style={{ paddingLeft: TURN_TEXT_INSET - MESSAGE_ROW_INSET, alignSelf: 'stretch' }}>
          <ThreadChips
            threads={anchoredThreads}
            running={runningThreads!}
            asking={askingThreads}
            onOpen={threadId => act.openThread({ kind: 'thread', threadId })}
          />
        </div>
      )}
      {isUser && canRedo && (
        <div style={styles.undoneChip}>
          <UIIcon name="undo" size={12} color={C.fg3} />
          <span>Files undone from here</span>
          <button
            style={{ ...styles.undoneRedoBtn, opacity: canResend ? 1 : 0.4, cursor: canResend ? 'pointer' : 'default' }}
            disabled={!canResend}
            onClick={() => { void act.redoFromMessage(msg) }}
            title="Bring the file changes back"
          >Redo</button>
        </div>
      )}
    </div>
  )
})

export const ChatTab: React.FC<Props> = (props) => {
  const { state } = useChats()
  const chat = state.chats[props.chatId]
  // The guard lives out here, above any hook that depends on the chat, so the
  // body below always runs the same hooks in the same order. Keeping it inside
  // ChatTabView would put an early return above ~20 hooks and break the rules
  // of hooks the moment a chat is removed while mounted.
  if (!chat) return null
  return <ChatTabBranch {...props} chat={chat} />
}

/**
 * The chat column is the main conversation; a thread opens beside it, in the
 * right panel. The view below is handed a chat whose `messages` are the main
 * conversation only, so everything it derives from the transcript (latest
 * message, undo, input history, the turn overview) leaves the threads out
 * without knowing about them.
 */
const ChatTabBranch: React.FC<Props & { chat: Chat }> = ({ chat: fullChat, ...props }) => {
  const [requestedView, setThreadView] = useState<ThreadView | null>(null)
  const threadView = resolveThreadView(fullChat, requestedView)
  const chat = useMemo(() => {
    const messages = branchMessages(fullChat, null)
    return messages === fullChat.messages ? fullChat : { ...fullChat, messages }
  }, [fullChat])
  return <ChatTabView {...props} chat={chat} fullChat={fullChat} threadView={threadView} setThreadView={setThreadView} />
}

interface BranchProps {
  /** `chat` narrowed to the main conversation. */
  chat: Chat
  /** The whole chat: every branch's messages. */
  fullChat: Chat
  /** The thread open in the right panel, if any. */
  threadView: ThreadView | null
  setThreadView: (view: ThreadView | null) => void
}

const ChatTabView: React.FC<Props & BranchProps> = ({
  chatId, isGatewayRunning, coreFailed,
  rightPanelMode, onRightPanelModeChange, rightPanelWidth, onRightPanelResize,
  browserLoginWait, onConfirmBrowserLogin, onDismissBrowserLogin, headerInset,
  chat, fullChat, threadView, setThreadView,
}) => {
  const outerRef = useRef<HTMLDivElement>(null)
  const { state, createChat, renameChat, sendMessage, removeQueuedMessage, resumeQueue, stopChat, clearRestore, setSelection, setAgentModel, setEffort, setExecutionMode, bindWorktree, createWorktree, setPullRequest, setContextPanelOpen, setSoloAdvisor, linkChannel, unlinkChannel, resolvePermission, generateTaskBrief, undoTurn, redoTurn } = useChats()
  // The main conversation and each thread run their own turns, side by side.
  // `flight` is the main conversation's: this column's Stop / Esc never reach
  // a thread. `chatFlight` is any of them, for what needs the whole chat idle.
  const flight = state.inFlight[chatId]
  const chatFlight = chatFlightOf(state.inFlight, chatId)
  const threads = useMemo(() => threadInfos(fullChat), [fullChat])
  const runningThreadKey = threads.filter(t => state.inFlight[chatTurnKey(chatId, t.id)]).map(t => t.id).join(' ')
  const runningThreads = useMemo(() => new Set(runningThreadKey ? runningThreadKey.split(' ') : []), [runningThreadKey])
  const viewedThreadId = threadView?.kind === 'thread' ? threadView.threadId : undefined
  const viewedThreadKey = viewedThreadId ? chatTurnKey(chatId, viewedThreadId) : undefined
  const threadFlight = viewedThreadKey ? state.inFlight[viewedThreadKey] : undefined
  const askingThreadKey = threads.filter(t => state.pendingPermissions[chatTurnKey(chatId, t.id)]).map(t => t.id).join(' ')
  const askingThreads = useMemo(() => new Set(askingThreadKey ? askingThreadKey.split(' ') : []), [askingThreadKey])
  const threadsByAnchor = useMemo(() => {
    const map = new Map<string, ThreadInfo[]>()
    for (const thread of threads) map.set(thread.anchorMessageId, [...(map.get(thread.anchorMessageId) ?? []), thread])
    return map
  }, [threads])
  // The main conversation's own queue; each thread keeps its own.
  const queuedMessages = state.queuedMessages[chatId] ?? NO_QUEUED
  // A stop holds the queue instead of emptying it, so these prompts stay put
  // until you resume them, send something new, or drop them one by one.
  const queuePaused = !!state.pausedQueues[chatId]

  // Voice: capture, playback and the turn itself live above this component
  // (see VoiceTurnProvider) so they survive switching chats. What stays here
  // is the composer half — a transcript has to land in this chat's text box.
  const voiceAutoSendRef = useRef(false)
  // Dictated text still waiting to be sent. On send we diff it against what
  // actually went out and take the words the user fixed — only dictation,
  // because a converse turn sends itself and never gives the user a chance to
  // correct it.
  const dictatedPendingRef = useRef<string[]>([])
  // Words the learner just picked up, shown as a pill above the composer.
  // Learning is silent otherwise, and a dictionary that edits itself without
  // saying so is the kind of thing you only discover when it goes wrong.
  const [learnedWords, setLearnedWords] = useState<Array<{ term: string; alias: string }>>([])
  const learnedTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const voice = useVoiceTurn()
  const { setTranscriptHandler, beginSpokenTurn } = voice
  useEffect(() => {
    setTranscriptHandler((text, mode) => {
      if (mode === 'converse') {
        voiceAutoSendRef.current = true
        setInput(text)
      } else {
        // Dictation appends, so a second pass adds to what's already there.
        dictatedPendingRef.current.push(text)
        setInput(prev => (prev.trim() ? `${prev.trim()} ${text}` : text))
      }
    })
    return () => setTranscriptHandler(null)
  }, [setTranscriptHandler])
  // Seed from the per-chat draft store so unsent text/attachments survive the
  // remount that happens when switching chats (App.tsx keys ChatTab by chat id).
  const [input, setInput] = useState(() => getDraft(chatId).text)
  const [inputHistoryIndex, setInputHistoryIndex] = useState<number | null>(null)
  // "@" file mentions: the workspace index, the token the caret is inside, and
  // the highlighted row in the menu.
  const [fileIndex, setFileIndex] = useState<MentionFile[]>([])
  // Installed skills/plugins/MCP servers, offered by the same "@" menu under a
  // `skill:` / `plugin:` / `mcp:` prefix.
  const [resourceIndex, setResourceIndex] = useState<MentionEntry[]>([])
  const [mention, setMention] = useState<ActiveMention | null>(null)
  const [mentionIdx, setMentionIdx] = useState(0)
  const [taskError, setTaskError] = useState('')
  useEffect(() => { setTaskError('') }, [chat.id])
  const [bots, setBots] = useState<BotDto[]>([])
  // The full global team library — names drive the picker, members the "@" menu.
  const [teamLib, setTeamLib] = useState<Record<string, TeamConfigRaw>>({})
  const teamNames = React.useMemo(() => Object.keys(teamLib), [teamLib])
  const [models, setModels] = useState<ModelEntry[]>([])
  const [defaultAgent, setDefaultAgent] = useState<string | null>(null)
  // Shared install-probe store — an agent whose CLI isn't on PATH is greyed
  // out (and unselectable) in the agent picker. `status` is null until the
  // probe answers, so nothing is disabled until then.
  const { status: installStatus } = useInstalledAgents(isGatewayRunning)
  const [agentDefaultModels, setAgentDefaultModels] = useState<Record<string, string | undefined>>({})
  // Per-agent default effort lives in the agents config, not in fallback.order
  // (which carries no effort), so it needs its own lookup.
  const [agentDefaultEfforts, setAgentDefaultEfforts] = useState<Record<string, string | undefined>>({})
  const [advisorConfig, setAdvisorConfig] = useState<{ agent?: string; model?: string }>({})
  // Settings → Threads: what a side thread runs on. Empty means the main chat's.
  const [threadConfig, setThreadConfig] = useState<{ agent?: string; model?: string }>({})
  const [pendingAttachments, setPendingAttachments] = useState<FileAttachment[]>(() => getDraft(chatId).attachments)
  const [isDragging, setIsDragging] = useState(false)
  // The attachment the user clicked, shown in a full preview overlay.
  const [previewAttachment, setPreviewAttachment] = useState<FileAttachment | null>(null)
  const [slashCommands, setSlashCommands] = useState<Array<{ name: string; description: string; source: 'agent' | 'gateway' | 'skill' }>>([])
  const [slashIdx, setSlashIdx] = useState(0)
  const slashMenuRef = useRef<HTMLDivElement>(null)
  const mentionMenuRef = useRef<HTMLDivElement>(null)
  const highlightRef = useRef<HTMLDivElement>(null)
  const qqInputRef = useRef<HTMLTextAreaElement>(null)
  const { ask: askQuickQuestion, getThread: getQuickThread } = useQuickQuestion()
  const [uploadError, setUploadError] = useState<string | null>(null)
  const [pairings, setPairings] = useState<Array<{ channel: 'telegram'|'discord'|'imessage'; channelUserId: string }>>([])
  const [pairingModal, setPairingModal] = useState<null | 'telegram' | 'discord' | 'imessage'>(null)
  // Channel the user clicked "Connect" for in the link menu. If the pairing
  // didn't exist yet we open the modal; once it does, auto-link this chat.
  const pendingLinkChannelRef = useRef<null | 'telegram' | 'discord' | 'imessage'>(null)
  const [linkMenuOpen, setLinkMenuOpen] = useState(false)
  const [editorMenuOpen, setEditorMenuOpen] = useState(false)
  const [editors, setEditors] = useState<Array<{ id: string; name: string; installed: boolean }>>([])
  const [editorsLoaded, setEditorsLoaded] = useState(false)
  const [openingEditor, setOpeningEditor] = useState<string | null>(null)
  const [preferredEditorId, setPreferredEditorId] = useState(() => localStorage.getItem('codey.preferredEditor') ?? '')
  const [runSettingsOpen, setRunSettingsOpen] = useState(false)
  const runSettingsButtonRef = useRef<HTMLButtonElement>(null)
  const runSettingsMenuRef = useRef<HTMLDivElement>(null)
  const [runSettingsPosition, setRunSettingsPosition] = useState({ top: 0, left: 0, ready: false })
  useLayoutEffect(() => {
    if (!runSettingsOpen) return
    const button = runSettingsButtonRef.current
    const menu = runSettingsMenuRef.current
    if (!button || !menu) return
    const place = () => {
      const anchor = button.getBoundingClientRect()
      const composerTop = button.closest('[data-composer]')?.getBoundingClientRect().top ?? anchor.top
      const width = menu.offsetWidth
      setRunSettingsPosition({
        top: composerTop - menu.offsetHeight - 6,
        left: clampFloatingLeft(anchor.left + width, width, floatingViewportRight()),
        ready: true,
      })
    }
    place()
    const observer = new ResizeObserver(place)
    observer.observe(button)
    observer.observe(menu)
    window.addEventListener('resize', place)
    return () => {
      observer.disconnect()
      window.removeEventListener('resize', place)
    }
  }, [runSettingsOpen])
  useEffect(() => {
    if (!isGatewayRunning || !runSettingsOpen) return
    let stale = false
    window.codey.dispatcher.get().then(result => {
      if (!stale && result.ok) setAdvisorConfig(result.data)
    }).catch(() => {})
    return () => { stale = true }
  }, [isGatewayRunning, runSettingsOpen])
  const [followLatest, setFollowLatest] = useState(true)
  // The message being edited in place, plus its working text. Saving sends the
  // edited text as a fresh turn; the original stays in the transcript.
  const [editingMsgId, setEditingMsgId] = useState<string | null>(null)
  const [editDraft, setEditDraft] = useState('')
  // Id of the message whose copy button just fired, so the icon can confirm.
  const [copiedMsgId, setCopiedMsgId] = useState<string | null>(null)
  // Selected option labels for the active multi-select AskUserQuestion. Reset
  // whenever a new message arrives (the prompt is always the last message).
  const [multiChoice, setMultiChoice] = useState<string[]>([])
  const [selectedTurnIdState, setSelectedTurnIdState] = useState<string | null>(null)
  const [expandedSteps, setExpandedSteps] = useState<Set<string>>(new Set())
  // The turn header owns the thinking chevron, so the disclosure state has to
  // live above it. Only a user's explicit toggle is stored; `undefined` means
  // fall back to defaultThinkingExpanded, which auto-opens thinking while the
  // agent is still working and has produced no answer yet. Seeded from the
  // module store (thinkingToggles.ts) so an explicit toggle survives the
  // remount that happens when switching chats.
  const [thinkingToggles, setThinkingToggles] = useState<Record<string, boolean>>(() => getThinkingToggles())
  const [taskBriefLoading, setTaskBriefLoading] = useState(false)
  // This is a single app-wide display preference, not chat state. ChatTab is
  // remounted on chat switches, so seed it from localStorage and write changes
  // synchronously before a switch can occur.
  const [statusSidecarHidden, setStatusSidecarHidden] = useState(
    () => localStorage.getItem(STATUS_SIDECAR_HIDDEN_KEY) === '1',
  )
  // Settings switch. Off hides both status surfaces and suppresses brief generation.
  const statusPanelEnabled = useStatusPanelEnabled()
  // Seeded from the module store so a Terminal left open survives the remount
  // that a chat switch causes (App.tsx keys ChatTab by chat id).
  const [bottomTerminalOpen, setBottomTerminalOpen] = useState(() => isBottomTerminalOpen(chatId))
  const [bottomTerminalHeight, setBottomTerminalHeight] = useState<number>(() => {
    const value = Number(localStorage.getItem('codey.bottomTerminalHeight'))
    return Number.isFinite(value) ? Math.max(180, Math.min(560, value)) : 280
  })
  // Manual composer height (px). null = auto-grow up to 120px (default
  // behavior). Once the user drags the handle we pin an explicit height so
  // long, multi-line commands stay fully visible.
  const [composerHeight, setComposerHeight] = useState<number | null>(() => {
    const v = localStorage.getItem('codey.composerHeight')
    const n = v ? parseInt(v, 10) : NaN
    return Number.isFinite(n) ? n : null
  })
  const [composerHandleHover, setComposerHandleHover] = useState(false)
  // Which of the two stacked panes (composer / bottom terminal) has the caret.
  // The drop shadow between them points away from whichever is focused, so the
  // focused pane always reads as the one sitting on top.
  const [composerFocused, setComposerFocused] = useState(false)
  const [composerResizing, setComposerResizing] = useState(false)
  const dragDepthRef = useRef(0)
  const composerResizeRef = useRef<{ y: number; h: number } | null>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)
  const messagesRef = useRef<HTMLDivElement>(null)
  const taRef = useRef<HTMLTextAreaElement>(null)
  const [showLatestMessage, setShowLatestMessage] = useState(false)
  // The composer floats over the transcript instead of sitting in a strip below
  // it. Its own height is pulled back out of the layout with a negative margin,
  // so the transcript keeps the full height and the composer overlaps its
  // bottom edge. Everything downstream (last message resting place, the fade
  // that dissolves text sliding underneath) is driven off this measurement.
  const inputContainerRef = useRef<HTMLDivElement>(null)
  const [composerOverlayH, setComposerOverlayH] = useState(0)

  useEffect(() => {
    const el = inputContainerRef.current
    if (!el) return
    const measure = () => setComposerOverlayH(el.offsetHeight)
    measure()
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  // Opaque down to where the last message rests, then a 28px dissolve into the
  // band the composer floats over.
  const transcriptFade = `linear-gradient(to bottom, #000 calc(100% - ${composerOverlayH + 12}px), transparent calc(100% - ${Math.max(composerOverlayH - 16, 0)}px))`

  useEffect(() => {
    if (composerHeight != null) localStorage.setItem('codey.composerHeight', String(composerHeight))
  }, [composerHeight])

  const startComposerResize = (e: React.MouseEvent) => {
    e.preventDefault()
    const startH = composerHeight ?? taRef.current?.offsetHeight ?? 40
    composerResizeRef.current = { y: e.clientY, h: startH }
    setComposerResizing(true)
    const onMove = (ev: MouseEvent) => {
      const s = composerResizeRef.current
      if (!s) return
      const dy = s.y - ev.clientY // drag up => taller
      setComposerHeight(Math.max(40, Math.min(window.innerHeight * 0.6, s.h + dy)))
    }
    const onUp = () => {
      composerResizeRef.current = null
      setComposerResizing(false)
      window.removeEventListener('mousemove', onMove)
      window.removeEventListener('mouseup', onUp)
    }
    window.addEventListener('mousemove', onMove)
    window.addEventListener('mouseup', onUp)
  }

  useEffect(() => {
    const refresh = () => { void apiService.listBots().then(setBots).catch(() => {}) }
    refresh()
    window.addEventListener('codey:bots-changed', refresh)
    return () => window.removeEventListener('codey:bots-changed', refresh)
  }, [])
  const refreshPairings = async () => {
    try {
      const p = await apiService.listPairings()
      setPairings(p as any)
      return p as Array<{ channel: 'telegram'|'discord'|'imessage'; channelUserId: string }>
    } catch {
      return [] as Array<{ channel: 'telegram'|'discord'|'imessage'; channelUserId: string }>
    }
  }
  useEffect(() => { refreshPairings() }, [])
  useEffect(() => {
    // Push event from the gateway when a user completes /pair on a channel.
    // Refresh pairings, dismiss any open pairing modal, and auto-link this
    // chat if the user had clicked "Connect" for the same channel.
    const off = apiService.onPairingEvent(async (ev) => {
      if (ev.type !== 'completed') return
      const fresh = await refreshPairings()
      if (pairingModal === ev.channel) setPairingModal(null)
      const pending = pendingLinkChannelRef.current
      if (pending && pending === ev.channel) {
        pendingLinkChannelRef.current = null
        const newly = fresh.find(p => p.channel === ev.channel) ?? { channel: ev.channel, channelUserId: ev.channelUserId }
        const alreadyOnChat = chat.routes?.some(r => r.channel === ev.channel && r.channelUserId === newly.channelUserId)
        if (!alreadyOnChat) {
          try { await linkChannel(chat.id, ev.channel, newly.channelUserId) } catch { /* noop */ }
        }
      }
    })
    return off
  }, [chat.id, chat.routes, pairingModal, linkChannel])
  useEffect(() => {
    const ws = chat?.workspaceName
    if (!ws) return
    // Teams are global — every workspace can run every team — so list the full
    // global library rather than a per-workspace enabled subset.
    const refresh = () =>
      apiService.getGlobalTeams()
        .then(lib => setTeamLib(lib))
        .catch(() => setTeamLib({}))
    refresh()
    // Re-fetch when teams are enabled/edited in the Settings overlay, which
    // stays mounted alongside this tab so workspaceName never changes.
    return onTeamsChanged(refresh)
  }, [chat?.workspaceName])
  const [workspaceDir, setWorkspaceDir] = useState<string | undefined>(undefined)
  useEffect(() => {
    if (chat.botChat) { setWorkspaceDir(chat.botChat.homeDir); return }
    if (!chat?.workspaceName) return
    apiService.getWorkspaceInfo(chat.workspaceName)
      .then(info => setWorkspaceDir(info.workingDir))
      .catch(() => setWorkspaceDir(undefined))
  }, [chat?.workspaceName, chat.botChat?.homeDir])
  // The effective working dir is the chat's per-chat override (a bound
  // worktree) when set, otherwise the workspace's repo root. Git status and the
  // header BranchPicker both operate on this effective dir.
  const workingDir = chat?.executionMode === 'isolated-worktree'
    ? chat.chatWorkspace?.workingDir
    : chat?.workingDirOverride || workspaceDir

  const changeRightPanelMode = useCallback((mode: WorkspaceDockTool | null) => {
    onRightPanelModeChange(mode)
    if (chat) void setContextPanelOpen(chat.id, mode !== null)
  }, [chat?.id, onRightPanelModeChange, setContextPanelOpen])

  // Browser requests can originate in the main shell (agent control,
  // permissions, sidebar). Persist the shared panel's open state on the chat
  // when one of those requests selects a tool.
  useEffect(() => {
    if (rightPanelMode && chat && !chat.contextPanelOpen) void setContextPanelOpen(chat.id, true)
  }, [rightPanelMode, chat?.id, chat?.contextPanelOpen, setContextPanelOpen])

  const loadEditors = useCallback(async () => {
    if (editorsLoaded) return editors
    const result = await window.codey.editors.list()
    const next = result.ok ? result.data : []
    if (result.ok) setEditors(next)
    setEditorsLoaded(true)
    return next
  }, [editors, editorsLoaded])

  useEffect(() => { void loadEditors() }, [])

  useEffect(() => {
    if (!editorsLoaded) return
    const installed = editors.filter(editor => editor.installed)
    if (installed.length === 0 || installed.some(editor => editor.id === preferredEditorId)) return
    setPreferredEditorId(installed[0].id)
    localStorage.setItem('codey.preferredEditor', installed[0].id)
  }, [editors, editorsLoaded, preferredEditorId])

  const toggleEditorMenu = async () => {
    if (!editorsLoaded) await loadEditors()
    setEditorMenuOpen(open => !open)
  }

  const openInEditor = async (editor: { id: string; name: string }) => {
    if (!workingDir) return
    setOpeningEditor(editor.id)
    const result = await window.codey.editors.open(editor.id, workingDir)
    setOpeningEditor(null)
    if (!result.ok) {
      alert(`Couldn’t open ${editor.name}: ${result.error}`)
      return
    }
    setPreferredEditorId(editor.id)
    localStorage.setItem('codey.preferredEditor', editor.id)
    setEditorMenuOpen(false)
  }

  const openPreferredEditor = async () => {
    const available = (editorsLoaded ? editors : await loadEditors()).filter(editor => editor.installed)
    const preferred = available.find(editor => editor.id === preferredEditorId) ?? available[0]
    if (preferred) await openInEditor(preferred)
  }

  const preferredEditor = editors.find(editor => editor.id === preferredEditorId && editor.installed)

  const { status: gitStatus, refresh: refreshGit } = useGitStatus(workingDir)
  const [showPrModal, setShowPrModal] = useState(false)
  // Only an isolated worktree belongs to this chat. In a shared checkout the
  // branch is global — "whatever PR the current branch has" is whoever moved
  // that branch last, so the chat has to prove which PR is its own instead.
  const ownsCheckout = chat?.executionMode === 'isolated-worktree'
  // Evidence beats the pin: a chat that once adopted the wrong PR (or opened a
  // second one) corrects itself from its own transcript.
  const ownedPrUrl = useMemo(() => (ownsCheckout ? undefined : chatOwnedPrUrl(chat)), [ownsCheckout, chat])
  const refreshPullRequestStatus = useCallback(async (opts: { url?: string } = {}) => {
    const url = opts.url || ownedPrUrl || chat?.pullRequest?.url
    if (!workingDir) return
    const branch = gitStatus?.branch
    // Resolving a PR from the branch is only honest when the branch is ours.
    const canDiscover = ownsCheckout
      && !!branch && branch !== 'HEAD' && branch !== (gitStatus?.defaultBranch ?? 'main')
    if (!url && !canDiscover) return
    try {
      const result = await window.codey.git.prStatus(workingDir, url, ownsCheckout)
      if (result.ok) await setPullRequest(chatId, result.data)
    } catch { /* PR status is best effort */ }
  }, [workingDir, chatId, ownedPrUrl, chat?.pullRequest?.url, ownsCheckout, gitStatus?.branch, gitStatus?.defaultBranch])

  useEffect(() => {
    void refreshPullRequestStatus()
  }, [chat?.id, chat?.pullRequest?.url, ownedPrUrl, workingDir, gitStatus?.branch])

  useEffect(() => {
    const onFocus = () => void refreshPullRequestStatus()
    window.addEventListener('focus', onFocus)
    return () => window.removeEventListener('focus', onFocus)
  }, [refreshPullRequestStatus])

  // An agent that opens the PR itself (`gh pr create` in a shell step) leaves
  // no trace the other triggers watch, so the badge used to stay blank until
  // the window lost and regained focus. Re-check the moment a run settles —
  // by then the reply carrying the PR url has landed.
  const wasRunningRef = useRef(false)
  useEffect(() => {
    const running = !!flight
    if (wasRunningRef.current && !running) void refreshPullRequestStatus()
    wasRunningRef.current = running
  }, [!!flight]) // eslint-disable-line react-hooks/exhaustive-deps

  // Same blind spot for a PR opened outside Codey (github.com, another
  // terminal). One quiet poll per minute, only while the chat is on screen.
  // It refreshes a PR the chat already owns; it never adopts a new one.
  useEffect(() => {
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible') void refreshPullRequestStatus()
    }, 60_000)
    return () => clearInterval(timer)
  }, [refreshPullRequestStatus])
  // Derived from the gitStatus useGitStatus already fetches — no extra IPC round-trip.
  // PR-able: on a non-default branch with commits the default branch doesn't have
  // (ahead is null when there's no remote default ref — fall back to branch check only).
  const branchAhead = !!gitStatus
    && gitStatus.branch !== (gitStatus.defaultBranch ?? 'main')
    && gitStatus.branch !== 'HEAD'
    && (gitStatus.ahead == null || gitStatus.ahead > 0)
  // Bumped when Settings saves, so models, defaults and the Threads setting
  // are read again here without reopening the chat.
  const [configVersion, setConfigVersion] = useState(0)
  useEffect(() => onConfigChanged(() => setConfigVersion(v => v + 1)), [])
  useEffect(() => {
    if (!isGatewayRunning) return
    ;(async () => {
      try {
        const [m, fb] = await Promise.all([
          window.codey.models.list(),
          window.codey.fallback.get(),
        ])
        if (m.ok) setModels(m.data as ModelEntry[])
        // fallback.order carries the defaults: order[0] is the gateway default
        // agent; the first entry per agent that pins a model is that agent's
        // default model. Membership does not gate the agent picker — every
        // agent is selectable as a per-chat override.
        if (fb.ok) {
          const order = fb.data.order ?? []
          setDefaultAgent(order[0]?.agent ?? null)
          const defaults: Record<string, string | undefined> = {}
          for (const n of AGENT_NAMES) {
            defaults[n] = order.find(e => e.agent === n && !!e.model)?.model
          }
          setAgentDefaultModels(defaults)
        }
        // Effort isn't part of fallback.order — read it off the agents config.
        try {
          const th = await window.codey.threadSettings.get()
          if (th.ok) setThreadConfig(th.data)
        } catch { /* threads then follow the main chat */ }
        // Fetched separately so a failure here still leaves models populated.
        try {
          const ag = await window.codey.agents.get()
          if (ag.ok) {
            const slots = ag.data
            const efforts: Record<string, string | undefined> = {}
            for (const n of AGENT_NAMES) efforts[n] = slots[n]?.defaultEffort
            setAgentDefaultEfforts(efforts)
          }
        } catch { /* leave the effort dropdown on its medium baseline */ }
      } catch { /* surface via dropdown placeholders */ }
    })()
  }, [isGatewayRunning, configVersion])
  const lastMsg = chat?.messages?.[chat.messages.length - 1]
  const renderItems = useMemo(() => groupMessages(chat?.messages ?? []), [chat?.messages])
  // Opening a long chat draws its end first, which is where it opens, and adds
  // the rest above in small steps that a key press or a click can come between.
  const [mountedRows, setMountedRows] = useState(FIRST_ROWS)
  const allMounted = mountedRows >= renderItems.length
  useEffect(() => {
    if (allMounted) return
    const timer = setTimeout(() => React.startTransition(() => setMountedRows(n => n + ROWS_PER_STEP < renderItems.length ? n + ROWS_PER_STEP : Infinity)), 0)
    return () => clearTimeout(timer)
  }, [allMounted, mountedRows, renderItems.length])
  /** Everything the running main turn has said: its rows are the active ones. */
  const runningTurnIds = useMemo(() => {
    if (!flight) return undefined
    const start = chat.messages.findIndex(m => m.id === flight.userMessageId) + 1
    return new Set(chat.messages.slice(start).map(m => m.id))
  }, [flight?.userMessageId, chat.messages])
  // Messages of undone turns are dimmed. The first user message of each undo
  // carries the Redo chip (one undo can cover several turns).
  const { undoneIds, redoAnchors } = useMemo(() => {
    const messages = chat?.messages ?? []
    const ids = new Set<string>()
    const anchors = new Set<string>()
    let inUndone = false
    for (const m of messages) {
      if (m.role === 'user') inUndone = !!(m.checkpoint?.undone || m.filesUndone)
      // `undone` is what the gateway goes by; a turn without an undo point
      // of its own is still undone along with the turns around it.
      if (m.undone || inUndone) ids.add(m.id)
    }
    // Only a pending undo can be redone, and the gateway redoes the earliest
    // first. An undo is final once it was rewound or a live turn follows it.
    let liveAfter = false
    // A turn in a thread counts too: it ends the undo just the same.
    const all = fullChat.messages
    const shown = new Set(messages)
    let firstRedo: ChatMessage | undefined
    for (let i = all.length - 1; i >= 0; i--) {
      const m = all[i]
      if (m.role === 'user' && !m.undone) liveAfter = true
      if (m.role === 'user' && !liveAfter && !m.rewound && (m.checkpoint?.undone || m.filesUndone) && shown.has(m)) firstRedo = m
    }
    if (firstRedo) anchors.add(firstRedo.id)
    return { undoneIds: ids, redoAnchors: anchors }
  }, [chat?.messages, fullChat.messages])
  const pendingBotRequests = chat.messages.filter(m => m.botInteraction?.status === 'pending')
  const pendingRunIds = new Set(pendingBotRequests.map(m => m.teamTurnId))
  const runningBotCount = chat.messages.filter(m => pendingRunIds.has(m.teamTurnId) && m.bot && !m.botInteraction && m.botStatus === 'running').length
  const navigationItems = useMemo(() => navigationItemsFor(renderItems.map(item => item.message)), [renderItems])
  // Cheap stand-in for "the rendered conversation changed": switching chats,
  // a new message, or a streaming reply growing. Find-in-chat re-scans on it,
  // because its highlight ranges point at text nodes React may have replaced.
  const findRevision = `${Math.min(mountedRows, renderItems.length)}:${chatId}:${chat?.messages?.length ?? 0}:${lastMsg?.id ?? ''}:${lastMsg?.content?.length ?? 0}`
  // A fresh prompt clears any pending multi-select picks from a prior question.
  useEffect(() => { setMultiChoice([]) }, [chatId, lastMsg?.id])

  // Whether the transcript is currently following new content. Kept in a ref so
  // the growth effect below reads it without re-subscribing on every scroll.
  const stickToBottomRef = useRef(true)

  const updateLatestMessageVisibility = useCallback(() => {
    const messages = messagesRef.current
    if (!messages) return
    const distanceFromBottom = messages.scrollHeight - messages.scrollTop - messages.clientHeight
    const pinned = distanceFromBottom <= BOTTOM_STICK_PX
    stickToBottomRef.current = pinned
    setShowLatestMessage(!pinned)
  }, [])

  // ChatTab is remounted for every chat selection: entering a chat always opens
  // at its latest message, following from there.
  useLayoutEffect(() => {
    const messages = messagesRef.current
    if (!messages) return
    messages.scrollTop = messages.scrollHeight
    stickToBottomRef.current = true
    setShowLatestMessage(false)
  }, [chatId])

  // New messages and streaming growth: keep the view glued to the bottom while
  // the user is already there, and otherwise leave their scroll position alone
  // and offer the jump button instead.
  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      const messages = messagesRef.current
      if (messages && stickToBottomRef.current) messages.scrollTop = messages.scrollHeight
      updateLatestMessageVisibility()
    })
    return () => cancelAnimationFrame(frame)
  }, [chat?.messages?.length, lastMsg?.content, lastMsg?.toolCalls?.length, chat?.contextPanelOpen, updateLatestMessageVisibility])

  // The deps above can't see every way the transcript moves: a tool card
  // expanding, a status row appearing mid-turn, or the composer growing as the
  // user types (which shrinks the viewport and pushes the last message out of
  // sight without any React state changing). Observe the boxes instead, so a
  // pinned view stays pinned whatever caused the shift.
  useEffect(() => {
    const messages = messagesRef.current
    if (!messages) return
    const stick = () => {
      if (stickToBottomRef.current) messages.scrollTop = messages.scrollHeight
      updateLatestMessageVisibility()
    }
    const resize = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(stick) : null
    resize?.observe(messages)
    const mutate = typeof MutationObserver !== 'undefined' ? new MutationObserver(stick) : null
    mutate?.observe(messages, { childList: true, subtree: true, characterData: true })
    return () => { resize?.disconnect(); mutate?.disconnect() }
  }, [updateLatestMessageVisibility])

  const scrollToLatestMessage = useCallback(() => {
    const messages = messagesRef.current
    if (!messages) return
    stickToBottomRef.current = true
    setShowLatestMessage(false)
    messages.scrollTo({ top: messages.scrollHeight, behavior: 'smooth' })
  }, [])
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      // Escape stops the running turn, and — once nothing is running — still
      // holds back anything queued behind it, so one press ends the whole run.
      // An already-paused queue has nothing left to stop. A press something
      // else already used (closing a file, a menu, a thread) is not for us.
      if (e.key === 'Escape' && !e.defaultPrevented && !e.isComposing && (flight || (queuedMessages.length > 0 && !queuePaused))) stopChat(chatId)
    }
    window.addEventListener('keydown', handler)
    return () => window.removeEventListener('keydown', handler)
  }, [flight, chatId, queuedMessages.length, queuePaused])
  // Refresh the task brief at both ends of a turn while the Now tab is open: at
  // the start so it is about the new request, at the end so it reflects the
  // finished work. Opening the tab alone misses this: a completed
  // assistant message keeps its send-time timestamp, so the staleness check
  // can't see the finished turn.
  // Key off the boolean (not `flight` itself, which churns every token).
  const turnActive = !!flight
  const nowPageOpen = (rightPanelMode ?? (chat.contextPanelOpen ? 'now' : null)) === 'now'
  const prevTurnActiveRef = useRef(turnActive)
  useEffect(() => {
    const toggled = prevTurnActiveRef.current !== turnActive
    prevTurnActiveRef.current = turnActive
    if (!toggled) return
    if (!turnActive) void refreshGit()
    if (!nowPageOpen || !statusPanelEnabled) return
    const sharedDigestIsCurrent = !turnActive
      && !!chat.taskBrief?.teamTurnId
      && chat.messages.some(message =>
        message.teamTurnId === chat.taskBrief?.teamTurnId && !!message.teamSummary)
    if (sharedDigestIsCurrent) return
    setTaskBriefLoading(true)
    generateTaskBrief(chat.id).finally(() => setTaskBriefLoading(false))
  }, [turnActive, nowPageOpen, chatId, statusPanelEnabled])
  // Keep the per-chat draft store in sync so the current text/attachments are
  // preserved when ChatTab remounts on a chat switch. setDraft drops the entry
  // once both are empty (e.g. after send), so this also clears sent drafts.
  useEffect(() => {
    setDraft(chatId, { text: input, attachments: pendingAttachments })
  }, [chatId, input, pendingAttachments])
  // Drafts pushed from outside the composer (browser panel "Use in chat") land
  // in the store while this ChatTab is already mounted, so the mount-time seed
  // above would never see them — pull them into the live composer instead.
  useEffect(() => subscribeDrafts((id, draft) => {
    if (id !== chatId) return
    setInput(draft.text)
    setPendingAttachments(draft.attachments)
    requestAnimationFrame(() => {
      const ta = taRef.current
      if (!ta) return
      ta.focus()
      const len = ta.value.length
      try { ta.setSelectionRange(len, len) } catch { /* not supported */ }
    })
  }), [chatId])
  useEffect(() => { setInputHistoryIndex(null) }, [chatId, chat?.messages.length])
  // When a turn is interrupted, lift the original prompt back into the input
  // and focus the textarea so the user can edit/resend without retyping.
  const restoreText = state.pendingRestores[chatId]
  useEffect(() => {
    if (restoreText === undefined) return
    // What was typed since goes below it rather than being replaced.
    setInput(typed => typed.trim() ? `${restoreText}\n\n${typed}` : restoreText)
    clearRestore(chatId)
    requestAnimationFrame(() => {
      const ta = taRef.current
      if (!ta) return
      ta.focus()
      const len = ta.value.length
      try { ta.setSelectionRange(len, len) } catch { /* not supported */ }
    })
  }, [restoreText, chatId])
  useEffect(() => { localStorage.setItem('codey.bottomTerminalHeight', String(bottomTerminalHeight)) }, [bottomTerminalHeight])
  useEffect(() => { rememberBottomTerminalOpen(chatId, bottomTerminalOpen) }, [chatId, bottomTerminalOpen])
  // Track window width so the context panel can shrink (or be hidden) when
  // the user resizes Codey down — at small widths the middle column was
  // collapsing to ~200px and wrapping CJK characters one per line.
  const [windowWidth, setWindowWidth] = useState<number>(() => window.innerWidth)
  // Start closed rather than borrowing the full window width for one frame.
  // A native BrowserView can otherwise flash across the sidebar before the
  // first ResizeObserver measurement arrives.
  const [containerWidth, setContainerWidth] = useState(0)
  useEffect(() => {
    const onResize = () => setWindowWidth(window.innerWidth)
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [])
  useLayoutEffect(() => {
    const outer = outerRef.current
    if (!outer) return
    const updateWidth = () => setContainerWidth(Math.round(outer.getBoundingClientRect().width))
    const observer = new ResizeObserver(updateWidth)
    observer.observe(outer)
    updateWidth()
    return () => observer.disconnect()
  }, [])
  useEffect(() => {
    setFollowLatest(true)
    setSelectedTurnIdState(null)
  }, [chatId])
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && e.key === '\\') {
        e.preventDefault()
        changeRightPanelMode((rightPanelMode ?? (chat?.contextPanelOpen ? 'now' : null)) ? null : 'now')
      } else if ((e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'j') {
        e.preventDefault()
        setBottomTerminalOpen(open => {
          const next = !open
          if (next && rightPanelMode === 'terminal') changeRightPanelMode('now')
          return next
        })
      }
    }
    window.addEventListener('keydown', h)
    return () => window.removeEventListener('keydown', h)
  }, [chat?.id, chat?.contextPanelOpen, rightPanelMode, changeRightPanelMode])

  const drainPendingPairing = React.useCallback(() => {
    const ch = consumePendingPairing(chatId)
    if (!ch) return
    ;(async () => {
      const fresh = await refreshPairings()
      const existing = fresh.find(p => p.channel === ch)
      const alreadyOnChat = chat?.routes?.some(r => r.channel === ch)
      if (existing && !alreadyOnChat) {
        try { await linkChannel(chatId, ch, existing.channelUserId) } catch { /* noop */ }
        return
      }
      pendingLinkChannelRef.current = ch
      setPairingModal(ch)
    })()
  }, [chatId, chat?.routes, linkChannel])

  useEffect(() => { drainPendingPairing() }, [chatId])

  useEffect(() => {
    const handler = () => drainPendingPairing()
    window.addEventListener('pendingPairing', handler)
    return () => window.removeEventListener('pendingPairing', handler)
  }, [drainPendingPairing])

  const latestAssistantId: string | null = (() => {
    for (let i = chat.messages.length - 1; i >= 0; i--) {
      if (chat.messages[i].role === 'assistant') return chat.messages[i].id
    }
    return null
  })()
  const selectedTurnId: string | null = followLatest ? latestAssistantId : selectedTurnIdState
  const resolvedRightPanelMode: WorkspaceDockTool | null = rightPanelMode
    ?? (chat?.contextPanelOpen ? 'now' : null)
  const panelOpen = resolvedRightPanelMode !== null
  // An agent working in this chat's Terminal (the Terminal plugin): make sure
  // the user can see it. A Terminal already docked on the right stays there.
  const terminalDockedRight = resolvedRightPanelMode === 'terminal'
  useEffect(() => window.codey.terminal.onAgentOpen(event => {
    if (event.chatId !== chatId || !workingDir || terminalDockedRight) return
    if (event.cwd && event.cwd !== workingDir) return
    setBottomTerminalOpen(true)
  }), [chatId, workingDir, terminalDockedRight])
  // Now and Files both follow the selected turn.
  const turnPageOpen = resolvedRightPanelMode === 'now' || resolvedRightPanelMode === 'files'
  const threadPanelOpen = resolvedRightPanelMode === 'threads'
  const toolCallTotal = chat.messages.reduce((n, m) => n + (m.toolCalls?.length ?? 0), 0)
  const changedFiles = useMemo(() => changedFileCount(chat, workingDir), [chatId, toolCallTotal, workingDir]) // eslint-disable-line react-hooks/exhaustive-deps

  // The Status sidecar floats over the chat's top-right when the panel is
  // closed (it's absolutely positioned, so it takes no layout space). The full
  // card stays off narrow windows; its compact global control always fits.
  const SIDECAR_W = 264
  const sidecarFits = windowWidth >= 720
  const hasAssistantMsg = chat.messages.some(m => m.role === 'assistant')
  const sidecarVisible = statusPanelEnabled
    && !panelOpen
    && (statusSidecarHidden || sidecarFits)
    && hasAssistantMsg

  const setGlobalStatusSidecarHidden = (hidden: boolean) => {
    localStorage.setItem(STATUS_SIDECAR_HIDDEN_KEY, hidden ? '1' : '0')
    setStatusSidecarHidden(hidden)
  }

  // Self-populate the Status sidecar's brief while the panel is closed. Mirrors
  // the panel's turn-boundary refresh but gates on the sidecar being visible
  // instead of the Status tab being open. One brief, two views. Waits for the
  // turn to settle (!turnActive) so we never regenerate mid-stream, and skips
  // when a generation is already running to avoid double-firing with the panel.
  useEffect(() => {
    if (!sidecarVisible || turnActive || taskBriefLoading) return
    if (!isTaskBriefStale(chat)) return
    setTaskBriefLoading(true)
    generateTaskBrief(chat.id).finally(() => setTaskBriefLoading(false))
  }, [sidecarVisible, turnActive, chatId, chat.messages.length, chat.taskBrief?.generatedAt])

  const selectionValue: string = chat.selection.type === 'bot'
    ? `bot:${chat.selection.name}`
    : chat.selection.type === 'team'
      ? `team:${chat.selection.name ?? ''}`
      : 'none'

  const onSelectionChange = async (v: string) => {
    let next: ChatSelection
    if (v === 'none') next = { type: 'none' }
    else if (v.startsWith('team:')) next = { type: 'team', name: v.slice('team:'.length) }
    else next = { type: 'bot', name: v.slice('bot:'.length) }
    await setSelection(chat.id, next)
  }

  // Resolve which agent/model are *actually* used for this chat.
  // Priority: per-chat override → gateway fallback default.
  const effectiveAgent: string = chat.agent ?? defaultAgent ?? 'claude-code'
  // Same rule as the gateway: the model pinned in Settings, else none (the
  // agent's own default). Codey never guesses one from the catalog.
  const inheritedModel: string | undefined = agentDefaultModels[effectiveAgent]
  const effectiveModel: string | undefined = chat.model ?? inheritedModel
  const effectiveEffort: string = chat.effort ?? agentDefaultEfforts[effectiveAgent] ?? 'medium'
  // What each run setting resolves to with no per-chat override — the value the
  // dropdown's first entry stands for, and the entry the list below it omits so
  // the same name never shows up twice.
  // Undefined until fallback.order loads, so the dropdown says "default agent"
  // for that first render instead of naming a fallback that may not be the
  // configured default.
  const inheritedAgent: string | undefined = defaultAgent ?? undefined
  const inheritedEffort: string = agentDefaultEfforts[effectiveAgent] ?? 'medium'
  const effectiveAdvisorAgent = advisorConfig.agent ?? defaultAgent ?? 'claude-code'
  const effectiveAdvisorModel = advisorConfig.model ?? agentDefaultModels[effectiveAdvisorAgent] ?? 'Default model'
  // Seeds the streaming turn's header. A team run has no single identity — its
  // members each carry their own — so it opts out and waits for the real values.
  const turnIdentity = chat.selection.type === 'team'
    ? undefined
    : { agent: effectiveAgent as ChatMessage['agent'], model: effectiveModel ?? 'default' }
  // What a thread of this chat runs on: the Threads setting, else this chat.
  const threadRun = threadExecution({ agent: effectiveAgent, model: chat.model }, threadConfig, (agent, model) => {
    const entry = models.find(m => m.model === model)
    return !entry || modelFitsAgent(entry.apiType, agent)
  })
  const threadIdentity = {
    agent: threadRun.agent as ChatMessage['agent'],
    model: threadRun.model ?? agentDefaultModels[threadRun.agent] ?? 'default',
  }
  const apiTypeForAgent = AGENT_API_TYPE[effectiveAgent]
  const modelsForAgent = models.filter(m => modelFitsApiType(m.apiType, apiTypeForAgent))

  useEffect(() => {
    let stale = false
    window.codey.agents.slashCommands(effectiveAgent).then(r => {
      if (stale) return
      if (r.ok) setSlashCommands(r.data)
    })
    return () => { stale = true }
  }, [effectiveAgent])

  // Skills can be installed while this chat remains mounted behind Settings.
  // Re-scan when the slash menu is opened so newly loaded skills appear
  // immediately without requiring an agent switch or app restart.
  useEffect(() => {
    if (input !== '/') return
    let stale = false
    window.codey.agents.slashCommands(effectiveAgent).then(r => {
      if (!stale && r.ok) setSlashCommands(r.data)
    })
    return () => { stale = true }
  }, [input, effectiveAgent])

  useEffect(() => { setSlashIdx(0) }, [input])
  useEffect(() => {
    const el = slashMenuRef.current?.children[slashIdx] as HTMLElement | undefined
    el?.scrollIntoView({ block: 'nearest' })
  }, [slashIdx])
  const slashQuery = input.match(/^\/(\S*)$/)?.[1]?.toLowerCase() ?? null
  const filteredSlash = slashQuery !== null
    ? slashCommands.filter(c => c.name.toLowerCase().includes(slashQuery)).slice(0, 12)
    : []
  const showSlashMenu = filteredSlash.length > 0

  // ── "@" file mentions ─────────────────────────────────────────────
  // The index is fetched lazily: only once the user actually opens a mention,
  // and never while the composer has no working dir to index.
  useEffect(() => {
    if (!mention || !workingDir) return
    let stale = false
    window.codey.workspaceFiles.list(workingDir).then(r => {
      if (!stale && r.ok) setFileIndex(r.data)
    })
    return () => { stale = true }
  }, [mention !== null, workingDir]) // eslint-disable-line react-hooks/exhaustive-deps

  // Skills/plugins/MCP servers, loaded on the same lazy trigger as the file
  // index. All three lists are small and already cached in the main process,
  // so one fetch per opened mention is cheap.
  useEffect(() => {
    if (!mention) return
    let stale = false
    void (async () => {
      const [skills, plugins, mcp, agentMcp, bots] = await Promise.all([
        window.codey.skills.list(effectiveAgent, workingDir ?? undefined),
        window.codey.plugins.list(),
        window.codey.mcp.list(),
        window.codey.mcp.listAgent(),
        window.codey.bots.list(),
      ])
      if (stale) return
      const entries: MentionEntry[] = []
      // Bots come first: "@alice ..." hands the turn to that bot, and
      // "@alice @bob ..." forms an ad-hoc team the Advisor dispatches.
      if (bots.ok) {
        for (const bot of bots.data) {
          const role = (bot.personality?.role ?? '').split('\n')[0].trim()
          entries.push(resourceEntry('bot', bot.name, bot.config?.dispatchHint?.trim() || role))
        }
      }
      // Teams sit next to bots: "@team:release ..." runs that team with its
      // configured dispatch instead of an ad-hoc one.
      for (const [name, raw] of Object.entries(teamLib)) {
        const members: string[] = Array.isArray(raw) ? raw : (raw.members ?? [])
        entries.push(resourceEntry('team', name, members.join(' → ')))
      }
      if (skills.ok) {
        for (const skill of skills.data.skills) {
          if (!skill.enabled) continue
          entries.push(resourceEntry('skill', skill.qualifiedName || skill.name, skill.description))
        }
      }
      if (plugins.ok) {
        for (const plugin of plugins.data) {
          if (plugin.state !== 'installed') continue
          entries.push(resourceEntry('plugin', plugin.id, plugin.description))
        }
      }
      // A server the user thinks of by name may be configured in Codey or
      // straight in the agent; both are offered, Codey's wins on a name clash.
      const seenMcp = new Set<string>()
      if (mcp.ok) {
        for (const server of mcp.data) {
          if (!server.enabled || seenMcp.has(server.name)) continue
          seenMcp.add(server.name)
          entries.push(resourceEntry('mcp', server.name, server.url ?? server.command ?? server.transport))
        }
      }
      if (agentMcp.ok) {
        for (const server of agentMcp.data) {
          if (!server.enabled || seenMcp.has(server.name)) continue
          seenMcp.add(server.name)
          entries.push(resourceEntry('mcp', server.name, `${server.agent} · ${server.url ?? server.command ?? server.transport}`))
        }
      }
      setResourceIndex(entries)
    })()
    return () => { stale = true }
  }, [mention !== null, effectiveAgent, workingDir, teamLib]) // eslint-disable-line react-hooks/exhaustive-deps

  // A chat can be rebound to a different worktree while mounted; the old
  // repo's paths must not linger in the menu.
  useEffect(() => { setFileIndex([]) }, [workingDir])

  // Scoring touches every indexed entry, so keep it tied to the query rather
  // than to render count — this component re-renders on every streamed token.
  const mentionMatches = React.useMemo(
    () => mention ? [
      ...filterEntries([...resourceIndex, ...fileIndex], mention.query),
      ...(chat.botChat ? [{ path: '__pick_folder__', name: 'Choose folder…', isDir: true, detail: 'Reference a folder on your computer' }] : []),
    ] : [],
    [mention?.query, fileIndex, resourceIndex, !!chat.botChat], // eslint-disable-line react-hooks/exhaustive-deps
  )
  const showMentionMenu = mentionMatches.length > 0
  useEffect(() => { setMentionIdx(0) }, [mention?.query, mention?.start])
  useEffect(() => {
    const el = mentionMenuRef.current?.children[mentionIdx] as HTMLElement | undefined
    el?.scrollIntoView({ block: 'nearest' })
  }, [mentionIdx])

  /** Re-read the caret after any edit/selection change and refresh the token. */
  const syncMention = useCallback((text?: string) => {
    const ta = taRef.current
    if (!ta) return
    setMention(findActiveMention(text ?? ta.value, ta.selectionStart ?? 0))
  }, [])

  // Sending, clearing, or restoring a draft all go through setInput without a
  // caret event, so close the menu whenever the composer empties out.
  useEffect(() => { if (!input) setMention(null) }, [input])

  const mentionByPath = React.useMemo(
    () => new Map<string, MentionEntry>([...fileIndex, ...resourceIndex].map(e => [e.path, e])),
    [fileIndex, resourceIndex],
  )
  const knownPaths = React.useMemo(() => new Set(mentionByPath.keys()), [mentionByPath])
  const inputSegments = React.useMemo(
    () => splitMentionSegments(input, p => knownPaths.has(p)),
    [input, knownPaths],
  )

  const chooseMention = async (entry: MentionEntry) => {
    if (!mention) return
    if (entry.path === '__pick_folder__') {
      try {
        const folder = await apiService.pickDirectory()
        if (!folder) return
        entry = { path: folder, name: folder.split('/').filter(Boolean).pop() ?? folder, isDir: true }
        setFileIndex(current => [...current.filter(item => item.path !== folder), entry])
      } catch (error) { setTaskError((error as Error).message); return }
    }
    const next = applyMention(input, mention, entry.path, entry.isDir)
    setInputHistoryIndex(null)
    setInput(next.text)
    requestAnimationFrame(() => {
      const ta = taRef.current
      if (!ta) return
      ta.focus()
      try { ta.setSelectionRange(next.caret, next.caret) } catch { /* unsupported */ }
      // A directory keeps the menu open so the next segment can be picked.
      setMention(findActiveMention(next.text, next.caret))
    })
  }

  const onAgentChange = async (v: string) => {
    const nextAgent = v === '' ? null : v
    // Clear the model override when switching agents — the previous model id
    // is unlikely to be valid for the new agent's apiType.
    await setAgentModel(chat.id, nextAgent, null)
  }
  const onModelChange = async (v: string) => {
    await setAgentModel(chat.id, chat.agent ?? null, v === '' ? null : v)
  }
  const onEffortChange = async (v: string) => {
    // '' is the inherited-effort option — clears the chat override.
    await setEffort(chat.id, v === '' ? null : v)
  }

  const uploadFiles = async (files: FileList | File[]) => {
    const fileArray = Array.from(files)
    const maxSize = 10 * 1024 * 1024 // 10MB
    const maxAttachments = 10
    let count = pendingAttachments.length
    const errors: string[] = []

    for (const file of fileArray) {
      if (count >= maxAttachments) {
        errors.push(`Limit of ${maxAttachments} attachments reached`)
        break
      }
      if (file.size > maxSize) {
        errors.push(`${file.name} exceeds 10 MB`)
        continue
      }

      try {
        const buffer = await file.arrayBuffer()
        const attachment = await apiService.chats.upload(chatId, file.name, file.type || 'application/octet-stream', buffer)
        setPendingAttachments(prev => [...prev, attachment])
        count++
      } catch (err) {
        errors.push(`${file.name}: ${(err as Error).message}`)
      }
    }
    if (errors.length > 0) {
      setUploadError(errors.join(' · '))
      window.setTimeout(() => setUploadError(null), 4000)
    }
  }

  const removeAttachment = (id: string) => {
    setPendingAttachments(prev => prev.filter(a => a.id !== id))
  }

  // Without this, dropping a file outside the chat's own drop zone (or on the
  // composer/textarea) makes Electron navigate to file:// and "open" the file.
  // Swallow file drags window-wide; the chat's onDrop still handles the upload
  // for drops inside the conversation column.
  useEffect(() => {
    const prevent = (e: DragEvent) => {
      if (e.dataTransfer && Array.from(e.dataTransfer.types).includes('Files')) {
        e.preventDefault()
      }
    }
    window.addEventListener('dragover', prevent)
    window.addEventListener('drop', prevent)
    return () => {
      window.removeEventListener('dragover', prevent)
      window.removeEventListener('drop', prevent)
    }
  }, [])

  const handleDragEnter = (e: React.DragEvent) => {
    e.preventDefault()
    e.stopPropagation()
    if (!e.dataTransfer.types.includes('Files')) return
    dragDepthRef.current += 1
    setIsDragging(true)
  }

  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault()
    e.stopPropagation()
    if (e.dataTransfer.types.includes('Files')) {
      e.dataTransfer.dropEffect = 'copy'
    }
  }

  const handleDragLeave = (e: React.DragEvent) => {
    e.preventDefault()
    e.stopPropagation()
    dragDepthRef.current = Math.max(0, dragDepthRef.current - 1)
    if (dragDepthRef.current === 0) setIsDragging(false)
  }

  const handleDrop = async (e: React.DragEvent) => {
    e.preventDefault()
    e.stopPropagation()
    dragDepthRef.current = 0
    setIsDragging(false)
    if (e.dataTransfer.files.length > 0) {
      await uploadFiles(e.dataTransfer.files)
    }
  }

  const handleFilePick = async (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files.length > 0) {
      await uploadFiles(e.target.files)
      e.target.value = '' // reset so same file can be re-selected
    }
  }

  const openQuickQuestion = (initial?: string) => {
    changeRightPanelMode('quick')
    if (initial && initial.trim()) {
      void askQuickQuestion(chat.id, initial.trim())
    } else {
      // Focus the QQ composer on the next paint, once the panel has mounted.
      setTimeout(() => qqInputRef.current?.focus(), 50)
    }
  }

  const startBottomTerminalResize = (event: React.PointerEvent<HTMLDivElement>) => {
    event.preventDefault()
    const startY = event.clientY
    const startHeight = bottomTerminalHeight
    const move = (next: PointerEvent) => {
      setBottomTerminalHeight(Math.max(180, Math.min(window.innerHeight * 0.7, startHeight + startY - next.clientY)))
    }
    const up = (next: PointerEvent) => {
      move(next)
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
      document.body.style.cursor = ''
      document.body.style.userSelect = ''
    }
    document.body.style.cursor = 'row-resize'
    document.body.style.userSelect = 'none'
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
  }

  const send = async () => {
    // No `flight` guard: sendMessage queues the prompt when a turn is running
    // and delivers it once the chat goes idle.
    if ((!input.trim() && pendingAttachments.length === 0) || !isGatewayRunning) return

    // Quick Question triggers — these never go to the main chat.
    const trimmed = input.trim()
    if (trimmed.toLowerCase() === 'qq') {
      setInput('')
      if (taRef.current && composerHeight == null) taRef.current.style.height = 'auto'
      openQuickQuestion()
      return
    }
    const qqMatch = trimmed.match(/^\/qq(?:\s+([\s\S]*))?$/i)
    if (qqMatch) {
      setInput('')
      if (taRef.current && composerHeight == null) taRef.current.style.height = 'auto'
      openQuickQuestion(qqMatch[1] ?? '')
      return
    }

    // "@skill:x" means nothing to an agent on its own, so the referenced
    // capabilities are spelled out at the end of the prompt. Nothing is
    // enabled or configured — it is a hint the agent may ignore.
    const typed = input
    const text = appendMentionContext(typed, findResourceMentions(typed, p => mentionByPath.get(p)))
    setTaskError('')
    const dictated = dictatedPendingRef.current
    dictatedPendingRef.current = []
    // Fire-and-forget: a dictionary update must never delay or fail the send.
    for (const spoken of dictated) {
      void window.codey.voice.learnVocabulary(spoken, typed)
        .then(res => {
          if (!res.ok || res.data.learned.length === 0) return
          setLearnedWords(prev => [...prev, ...res.data.learned])
        })
        .catch(() => { /* best-effort */ })
    }
    const atts = pendingAttachments.length > 0 ? [...pendingAttachments] : undefined
    setInput('')
    setPendingAttachments([])
    if (taRef.current && composerHeight == null) taRef.current.style.height = 'auto'
    setFollowLatest(true)
    await sendMessage(chat.id, text, atts, turnIdentity)
  }

  // "Ask Agent" on a fallback warning: the error is already in hand, so the
  // useful move is a fresh chat in the same workspace that starts from it,
  // rather than making the user copy the text into a chat they open themselves.
  // createChat selects the new chat, so this component unmounts mid-await; the
  // send still lands because sendMessage lives in the provider, not here.
  const askAgentAboutFallback = async (detail: string, fallback: { from: string; to: string }) => {
    if (!chat) return
    try {
      const fresh = chat.botChat ? chat : await createChat(chat.workspaceName)
      const prompt = [
        'A Codey fallback occurred.',
        `Failed agent/model: \`${fallback.from}\``,
        `Fallback agent/model: \`${fallback.to}\``,
        '',
        'Diagnose why it failed and tell me how to fix it.',
        '',
        'Failure reported by the gateway:',
        '```',
        detail,
        '```',
      ].join('\n')
      await sendMessage(fresh.id, prompt, undefined, undefined, { taskId: null })
    } catch (e) {
      alert(e instanceof Error ? e.message : 'Failed to open a chat for this error')
    }
  }

  const handleKey = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    // The mention menu claims the arrow/Enter keys first — it is only open when
    // the caret is inside an "@" token, so it never shadows history navigation.
    if (showMentionMenu) {
      if (e.key === 'ArrowDown') {
        e.preventDefault()
        setMentionIdx(i => Math.min(i + 1, mentionMatches.length - 1))
        return
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault()
        setMentionIdx(i => Math.max(i - 1, 0))
        return
      }
      if (e.key === 'Tab' || (e.key === 'Enter' && !e.shiftKey)) {
        e.preventDefault()
        const entry = mentionMatches[mentionIdx]
        if (entry) chooseMention(entry)
        return
      }
      if (e.key === 'Escape') {
        // Dismiss the menu only — the typed text stays put.
        e.preventDefault()
        setMention(null)
        return
      }
    }
    if (showSlashMenu) {
      if (e.key === 'ArrowDown') {
        e.preventDefault()
        setSlashIdx(i => Math.min(i + 1, filteredSlash.length - 1))
        return
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault()
        setSlashIdx(i => Math.max(i - 1, 0))
        return
      }
      if (e.key === 'Tab' || (e.key === 'Enter' && !e.shiftKey)) {
        e.preventDefault()
        const cmd = filteredSlash[slashIdx]
        if (cmd) setInput(`/${cmd.name} `)
        return
      }
      if (e.key === 'Escape') {
        e.preventDefault()
        setInput('')
        return
      }
    }
    if (!e.metaKey && !e.ctrlKey && !e.altKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
      // Start history navigation only from a blank composer. Once navigation
      // has started, both arrows continue to move through this chat's prompts.
      if (inputHistoryIndex !== null || input.length === 0) {
        const moved = moveInInputHistory(
          chatInputHistory(chat.messages),
          inputHistoryIndex,
          e.key === 'ArrowUp' ? 'up' : 'down',
        )
        if (moved) {
          e.preventDefault()
          setInputHistoryIndex(moved.index)
          setInput(moved.value)
          requestAnimationFrame(() => {
            const ta = taRef.current
            if (!ta) return
            try { ta.setSelectionRange(ta.value.length, ta.value.length) } catch { /* unsupported */ }
          })
          return
        }
      }
    }
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault()
      send()
    }
  }

  const isLinked = (channel: string, userId: string) =>
    chat.routes?.some(r => r.channel === channel && r.channelUserId === userId) ?? false

  const onLinkButton = async () => {
    if (pairings.length === 0) {
      setPairingModal('telegram')
      return
    }
    if (pairings.length === 1) {
      const p = pairings[0]
      if (isLinked(p.channel, p.channelUserId)) {
        await unlinkChannel(chat.id, p.channel, p.channelUserId)
      } else {
        await linkChannel(chat.id, p.channel, p.channelUserId)
      }
      return
    }
    const choice = window.prompt(`Pick a pairing to toggle:\n${pairings.map((p, i) => `${i+1}. ${p.channel}:${p.channelUserId}`).join('\n')}\n\nEnter number:`)
    const idx = choice ? parseInt(choice, 10) - 1 : -1
    if (idx >= 0 && idx < pairings.length) {
      const p = pairings[idx]
      if (isLinked(p.channel, p.channelUserId)) {
        await unlinkChannel(chat.id, p.channel, p.channelUserId)
      } else {
        await linkChannel(chat.id, p.channel, p.channelUserId)
      }
    }
  }


  // Let the pill sit long enough to read, then clear it. Restarted on every
  // new word so a second correction extends the window rather than truncating
  // the first one's.
  useEffect(() => {
    if (learnedWords.length === 0) return
    if (learnedTimerRef.current) clearTimeout(learnedTimerRef.current)
    learnedTimerRef.current = setTimeout(() => setLearnedWords([]), 6000)
    return () => { if (learnedTimerRef.current) clearTimeout(learnedTimerRef.current) }
  }, [learnedWords])

  // A finished transcript sends itself — the point of voice mode is not
  // touching the keyboard, so stopping at a filled-in composer defeats it.
  useEffect(() => {
    if (!voiceAutoSendRef.current || !input.trim()) return
    voiceAutoSendRef.current = false
    const spoken = input
    void send()
    // Hand the turn over: acknowledging it and reading the reply back outlive
    // this component, which unmounts the moment you switch chats.
    beginSpokenTurn(chatId, spoken)
  }, [input]) // eslint-disable-line react-hooks/exhaustive-deps


  // The model is compiling for the Neural Engine. For WhisperKit that runs for
  // minutes and voice cannot start until it finishes, so the controls say so
  // rather than accepting a press that would sit on "transcribing".
  const { warming: voiceWarming, model: voiceWarmModel, elapsedSeconds: voiceWarmElapsed } = useVoiceWarm()
  const voiceWarmTitle = warmTooltip(voiceWarmElapsed)
  // Only a WhisperKit warm takes the controls away. A streaming warm is over
  // in seconds and the press is served mid-load, exactly as the hotkey does,
  // so it changes nothing here.
  const voiceWarmBlocking = voiceWarming && warmBlocksPress(voiceWarmModel)
  const voiceActiveHere = voice.ownerChatId === chatId && voice.state !== 'idle'
  const voiceActiveElsewhere = voice.state !== 'idle' && voice.ownerChatId !== chatId
  const voiceBusy = voiceActiveHere && (voice.state === 'recording' || voice.state === 'transcribing')
  const isSending = !!flight
  const orphaned = !chat.botChat && state.workspaces.length > 0 && !state.workspaces.includes(chat.workspaceName)
  const canSend = isGatewayRunning && !coreFailed && (!!input.trim() || pendingAttachments.length > 0) && !orphaned
  // Retry and edit-and-resend both re-run a past user message. They append a
  // new turn rather than rewriting history: the agent keeps the whole
  // conversation as context, and the transcript stays an honest record.
  // Retry, edit and undo wait for a running thread too: undo rewrites the
  // folder, which a thread working in it must not have pulled from under it.
  const canResend = isGatewayRunning && !coreFailed && !chatFlight && !orphaned
  const resendMessage = async (text: string, attachments?: FileAttachment[], taskId?: string) => {
    if (!canResend) return
    if (!text.trim() && !attachments?.length) return
    setFollowLatest(true)
    await sendMessage(chat.id, text, attachments, turnIdentity, { taskId: taskId ?? null })
  }
  // After a sign-in: run the message that failed again, as a normal retry.
  const rerunUserMessage = (userMessageId: string) => {
    const original = chat.messages.find(m => m.id === userMessageId)
    if (original) void resendMessage(original.content, original.attachments, original.taskId)
  }
  // A thread opens in the right panel, beside the chat it branched from. With
  // no view, the panel lists the chat's threads.
  const openThread = (view: ThreadView | null) => {
    setThreadView(view)
    changeRightPanelMode('threads')
  }
  // A notification about a thread was clicked.
  const openThreadRef = useRef(openThread)
  openThreadRef.current = openThread
  useEffect(() => {
    const open = () => {
      const threadId = consumePendingThread(chatId)
      if (threadId) openThreadRef.current({ kind: 'thread', threadId })
    }
    open()
    return onThreadRequest(open)
  }, [chatId])
  const showInChat = (messageId: string) => {
    if (!allMounted) flushSync(() => setMountedRows(Infinity))
    messagesRef.current
      ?.querySelector(`[data-chat-navigation-id="${CSS.escape(messageId)}"]`)
      ?.scrollIntoView({ behavior: 'smooth', block: 'center' })
  }
  const copyMessage = async (msg: ChatMessage) => {
    try {
      await navigator.clipboard.writeText(msg.content)
      setCopiedMsgId(msg.id)
      setTimeout(() => setCopiedMsgId(id => (id === msg.id ? null : id)), 1200)
    } catch {
      /* Clipboard denied — nothing useful to say, and an alert would be worse. */
    }
  }
  // Undo puts the files back to before this turn (and every later one): the
  // whole worktree in an isolated chat, only the files those turns wrote on
  // the shared checkout. The gateway refuses with a plain reason when it can't.
  const undoFromMessage = async (msg: ChatMessage) => {
    try {
      const preview = await apiService.chats.previewUndoTurn(chat.id, msg.id)
      if (!preview.ok) { window.alert(preview.reason ?? 'This turn cannot be undone.'); return }
      const turns = preview.turns === 1 ? 'this turn' : `this turn and the ${preview.turns - 1} after it`
      const files = preview.files === 1 ? '1 file' : `${preview.files} files`
      const threads = preview.threads?.length
        ? ` This also undoes work done after it in ${preview.threads.length === 1 ? 'the thread' : 'the threads'} ${preview.threads.map(t => `"${t}"`).join(', ')}.`
        : ''
      if (!window.confirm(`Undo ${turns}?${threads} ${files} will go back to how they were. The agent forgets those turns when you send your next message; until then you can redo.`)) return
      await undoTurn(chat.id, msg.id)
    } catch (err) {
      window.alert((err as Error).message)
    }
  }
  const redoFromMessage = async (msg: ChatMessage) => {
    try { await redoTurn(chat.id, msg.id) } catch (err) { window.alert((err as Error).message) }
  }
  const startEdit = (msg: ChatMessage) => {
    setEditingMsgId(msg.id)
    setEditDraft(msg.content)
  }
  const saveEdit = async (msg: ChatMessage) => {
    // The shortcut works while the button is off; closing the editor then would
    // throw the edit away unsent.
    if (!canResend) return
    const text = editDraft
    setEditingMsgId(null)
    await resendMessage(text, msg.attachments, msg.taskId)
  }
  const rowActions = useLatestActions<RowActions>({
    select: msg => {
      setSelectedTurnIdState(msg.id)
      setFollowLatest(msg.id === latestAssistantId)
      // Double-clicking a reply opens the right panel on its thread: the one it
      // already has, or a new one ready to type in. A reply that cannot branch
      // (a team turn, one still streaming) only becomes the selected turn.
      const view = threadViewForMessage(fullChat, msg)
      if (view) openThread(view)
    },
    setThinking: (messageId, open) => {
      rememberThinkingToggle(messageId, open)
      setThinkingToggles(p => ({ ...p, [messageId]: open }))
    },
    askAgentAboutFallback: (detail, fallback) => { void askAgentAboutFallback(detail, fallback) },
    setEditDraft,
    cancelEdit: () => setEditingMsgId(null),
    startEdit, saveEdit, copyMessage, resendMessage, rerunUserMessage, undoFromMessage, redoFromMessage, openThread,
    preview: setPreviewAttachment,
    setExpandedSteps,
    folderChanged: dir => { if (!chat.botChat) setWorkspaceDir(dir) },
    setMultiChoice,
    answer: (msg, text) => { void sendMessage(chat.id, text, undefined, turnIdentity, { taskId: msg.taskId ?? null }) },
    permission: allow => resolvePermission(chatId, allow),
  })
  // Kept whole between draws, so typing in the composer never walks the rows.
  const { workspaceName, executionMode, messages: chatMessages } = chat
  const mainPermissions = state.pendingPermissions[chatId]
  const transcript = useMemo(() => renderItems.slice(-mountedRows).map(({ message: msg }) => {
    const isNewest = msg === lastMsg
    const anchoredThreads = threadsByAnchor.get(msg.id)
    const isEditing = msg.role === 'user' && editingMsgId === msg.id
    return (
      <TranscriptRow
        key={msg.id}
        msg={msg}
        chatId={chatId}
        workspaceName={workspaceName}
        workingDir={workingDir}
        isolated={executionMode === 'isolated-worktree'}
        bots={bots}
        memberActive={!!flight && (msg.teamTurnId ? !!runningTurnIds?.has(msg.id) : isNewest)}
        isNewest={isNewest}
        live={!!flight && isNewest}
        isSelected={msg.role !== 'user' && msg.id === selectedTurnId && turnPageOpen}
        isEditing={isEditing}
        editDraft={isEditing ? editDraft : ''}
        undone={undoneIds.has(msg.id)}
        canRedo={redoAnchors.has(msg.id)}
        canResend={canResend}
        copied={copiedMsgId === msg.id}
        thinkingToggle={thinkingToggles[msg.id]}
        offerThread={!isEditing && canStartThread(fullChat, msg)}
        // The thread on screen in the right panel branched from this reply.
        threadOpenHere={threadPanelOpen && !!threadView && (threadView.kind === 'draft'
          ? threadView.anchorMessageId === msg.id
          : !!anchoredThreads?.some(t => t.id === threadView.threadId))}
        anchoredThreads={anchoredThreads}
        runningThreads={anchoredThreads && runningThreads}
        askingThreads={anchoredThreads && askingThreads}
        expandedSteps={expandedSteps}
        busy={isNewest && isSending}
        multiChoice={isNewest ? multiChoice : NO_CHOICES}
        permissionTools={isNewest ? mainPermissions : undefined}
        cardMessages={msg.authRequired || msg.folderMissing ? chatMessages : NO_MESSAGES}
        act={rowActions}
      />
    )
  }), [
    renderItems, mountedRows, lastMsg, chatMessages, chatId, workspaceName, workingDir, executionMode, bots, flight, isSending, runningTurnIds,
    selectedTurnId, turnPageOpen, editingMsgId, editDraft, undoneIds, redoAnchors, canResend, copiedMsgId, thinkingToggles,
    fullChat, threadsByAnchor, threadPanelOpen, threadView, runningThreads, askingThreads, expandedSteps, multiChoice, mainPermissions, rowActions,
  ])
  // Three layers when the agent gave us its task list: what it is on, the tool
  // it is running right now, and how far through it is — a bare "Editing…"
  // withholds information we already have in hand.
  const statusLabelFor = (turn: typeof chatFlight | undefined): string => {
    if (!turn) return ''
    if (turn.queuedPosition) return `Queued (#${turn.queuedPosition})`
    if (turn.agentStatus === 'idle') return ''
    const live = statusLine({
      // The list is the main conversation's plan, not a thread's.
      checklist: turn === flight ? chat.checklist : undefined,
      entries: fullChat.messages.find(m => m.id === turn.assistantMessageId)?.toolCalls,
      format: formatHeadline,
      fallback: ACTIVITY_LABEL[turn.agentStatus],
    })
    // The trailing ellipsis is the "still going" cue for a lone verb; with real
    // detail the shimmer already says that, and the dots just add noise.
    return live.parts.length > 1 ? live.parts.join(' · ') : `${live.parts[0]}…`
  }
  const statusLabel = statusLabelFor(flight)

  const openChatTerminal = () => {
    if (!workingDir) return
    setBottomTerminalOpen(true)
    if (resolvedRightPanelMode === 'terminal') changeRightPanelMode('now')
  }

  const runSettingsSummary = chat.selection.type === 'team'
    ? `${chat.selection.name ?? 'Team'} · per-runner routing`
    : [
        chat.selection.type === 'bot' ? chat.selection.name : null,
        effectiveAgent,
        effectiveModel ?? 'default model',
      ].filter(Boolean).join(' · ')

  return (
    // Paths written in this chat's messages resolve against its working dir.
    <FilePathCwd.Provider value={workingDir ?? null}>
    <div ref={outerRef} style={styles.outer}>
      <div
        style={styles.container}
        onDragEnter={handleDragEnter}
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
        onDrop={handleDrop}
      >
      {isDragging && (
        <div style={styles.dropOverlay}>
          <div style={styles.dropOverlayCard}>
            <UploadCloudIcon color={C.accent} size={36} />
            <div style={styles.dropOverlayTitle}>Drop to attach</div>
            <div style={styles.dropOverlaySubtitle}>Up to 10 files · max 10 MB each</div>
          </div>
        </div>
      )}
      <div className="chat-header" style={{ ...styles.header, ...(headerInset ? { paddingLeft: headerInset } : null) }}>
        <div style={styles.headerIdentity}>
          <span style={styles.workspaceTag} title={chat.botChat ? undefined : chat.workspaceName}>{chat.botChat?.kind === 'direct'
            ? <BotAvatar name={chat.botChat.members[0]} config={bots.find(bot => bot.name === chat.botChat!.members[0])?.config.avatar} state={flight?.queuedPosition ? 'waiting' : isSending ? 'working' : 'idle'} size={24} />
            : chat.botChat?.kind === 'group' ? <TeamAvatar name={chat.title} members={chat.botChat.members} bots={bots} size={24} state={flight?.queuedPosition ? 'waiting' : isSending ? 'working' : 'idle'} /> : null}<InlineRenameTitle title={chat.botChat ? (chat.botChat.kind === 'direct' && chat.title === chat.botChat.members[0] ? bots.find(bot => bot.name === chat.botChat!.members[0])?.config.displayName || chat.title : chat.title) : chat.title?.trim() || 'New Chat'} onRename={title => chat.botChat?.kind === 'direct' ? renameBotChat(chat, bots.find(bot => bot.name === chat.botChat!.members[0]), title, renameChat) : renameChat(chat.id, title)} /></span>
          {chat.botChat?.kind === 'direct' && isSending && <span role="status" style={{ fontSize: 12, color: C.fg3 }}>{flight?.queuedPosition ? 'Queued' : 'Working…'}</span>}
          {chat.botChat && <BotMembers key={chat.id} chat={chat} />}
        {!chat.botChat && <div><BranchPicker
          workingDir={workingDir}
          repositoryDir={workspaceDir}
          chatWorktree={chat.chatWorkspace ? {
            name: chat.chatWorkspace.name,
            path: chat.chatWorkspace.worktreePath,
          } : undefined}
          executionMode={chat?.executionMode ?? 'shared-checkout'}
          onCreateWorktree={async name => { await createWorktree(chat.id, name) }}
          onExecutionModeChange={async mode => { await setExecutionMode(chat.id, mode) }}
          onSelectWorktree={async (path, expectedBranch) => { await bindWorktree(chat.id, path, expectedBranch) }}
        /></div>}
        </div>
        <div style={styles.headerActions}>
        <NotificationCenter />
        <button
          onClick={() => changeRightPanelMode(panelOpen ? null : 'now')}
          style={styles.headerIcon}
          title={panelOpen ? 'Hide context panel (⌘\\)' : 'Show context panel (⌘\\)'}
          aria-label={panelOpen ? 'Hide context panel' : 'Show context panel'}
        >
          <UIIcon name="panel" color={C.fg2} filled={panelOpen} />
        </button>
        <ChatHeaderActions onDismiss={() => { setEditorMenuOpen(false); setLinkMenuOpen(false) }}>
        <div data-action-label="Open in IDE" style={styles.openInWrap}>
          <div style={styles.openInSplit}>
            <button
              onClick={() => void openPreferredEditor()}
              style={styles.openInPrimary}
              disabled={!workingDir || openingEditor !== null || (editorsLoaded && !editors.some(editor => editor.installed))}
              title={workingDir
                ? `Open this project${preferredEditor ? ` in ${preferredEditor.name}` : ''}`
                : 'Project directory is unavailable'}
              aria-label={preferredEditor ? `Open in ${preferredEditor.name}` : 'Open in editor'}
            >
              {preferredEditor && EDITOR_LOGOS[preferredEditor.id] ? (
                <img src={EDITOR_LOGOS[preferredEditor.id]} alt="" style={styles.editorIcon} />
              ) : (
                <UIIcon name="code" size={15} />
              )}
              {openingEditor && <span style={styles.editorOpeningLabel}>Opening…</span>}
            </button>
            <button
              onClick={() => void toggleEditorMenu()}
              style={styles.openInDropdown}
              disabled={!workingDir}
              title="Choose another editor"
              aria-label="Choose another editor"
            >
              <span style={{ display: 'inline-flex', transform: editorMenuOpen ? 'rotate(-90deg)' : 'rotate(90deg)' }}><UIIcon name="chevron" size={12} /></span>
            </button>
          </div>
          {editorMenuOpen && (
            <>
              <div onClick={() => setEditorMenuOpen(false)} style={{ position: 'fixed', inset: 0, zIndex: 999 }} />
              <div style={styles.editorMenu} onClick={event => event.stopPropagation()}>
                {!editorsLoaded ? (
                  <div style={styles.editorMenuEmpty}>Checking installed editors…</div>
                ) : editors.filter(editor => editor.installed).length > 0 ? (
                  editors.filter(editor => editor.installed).map(editor => (
                    <button
                      key={editor.id}
                      style={styles.editorMenuItem}
                      disabled={openingEditor !== null}
                      onClick={() => void openInEditor(editor)}
                    >
                      {EDITOR_LOGOS[editor.id]
                        ? <img src={EDITOR_LOGOS[editor.id]} alt="" style={styles.editorMenuIcon} />
                        : <UIIcon name="code" size={14} />}
                      <span>{openingEditor === editor.id ? `Opening ${editor.name}…` : editor.name}</span>
                      {editor.id === preferredEditorId && <UIIcon name="check" size={14} />}
                    </button>
                  ))
                ) : (
                  <div style={styles.editorMenuEmpty}>No supported editor found in Applications.</div>
                )}
              </div>
            </>
          )}
        </div>
        <div style={{ position: 'relative' }}>
          <button
            data-action-label="Channels"
            data-keep-open
            onClick={() => setLinkMenuOpen(o => !o)}
            style={{ ...styles.linkBtn, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', padding: '4px 6px' }}
            title={chat.routes?.length ? 'Manage channel links' : 'Link to a channel'}
            aria-label="Connect channels"
            aria-expanded={linkMenuOpen}
          >
            <UIIcon name="phone" size={16} color={C.fg2} />
          </button>
          {linkMenuOpen && (
            <>
              <div
                onClick={() => setLinkMenuOpen(false)}
                style={{ position: 'fixed', inset: 0, zIndex: 999 }}
              />
              <div style={styles.linkMenu} onClick={e => e.stopPropagation()}>
                {(['telegram', 'discord', 'imessage'] as const).map(ch => {
                  const linked = chat.routes?.find(r => r.channel === ch)
                  const label = ch === 'telegram' ? 'Telegram' : ch === 'discord' ? 'Discord' : 'iMessage'
                  return (
                    <button
                      key={ch}
                      style={{
                        ...styles.linkMenuItem,
                        background: linked ? C.red + '22' : 'transparent',
                        border: linked ? `1px solid ${C.red}55` : '1px solid transparent',
                        color: linked ? C.red : C.fg2,
                      }}
                      onClick={async () => {
                        setLinkMenuOpen(false)
                        if (linked) {
                          await unlinkChannel(chat.id, linked.channel, linked.channelUserId)
                          return
                        }
                        const existing = pairings.find(p => p.channel === ch)
                        if (existing) {
                          await linkChannel(chat.id, ch, existing.channelUserId)
                          return
                        }
                        pendingLinkChannelRef.current = ch
                        setPairingModal(ch)
                      }}
                      title={linked
                        ? `Disconnect ${ch} (${linked.channelUserId})`
                        : `Connect ${ch}`}
                    >
                      <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                        <span
                          style={{
                            width: 6, height: 6, borderRadius: '50%',
                            background: linked ? C.green : C.fg3,
                            boxShadow: linked ? `0 0 6px ${C.green}` : 'none',
                          }}
                        />
                        <UIIcon name={ch} size={14} />
                        {label}
                      </span>
                      <span style={{
                        fontSize: 14, fontWeight: 600,
                        color: linked ? C.red : C.accent,
                      }}>
                        {linked ? '✕' : '+'}
                      </span>
                    </button>
                  )
                })}
              </div>
            </>
          )}
        </div>
        <button data-action-label="Terminal"
          onClick={() => bottomTerminalOpen ? setBottomTerminalOpen(false) : openChatTerminal()}
          style={{ ...styles.linkBtn, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', padding: '4px 6px' }}
          title={bottomTerminalOpen
            ? 'Hide bottom Terminal (⌘J)'
            : workingDir ? `Open Terminal in ${workingDir} (⌘J)` : 'Chat worktree is unavailable'}
          disabled={!workingDir}
          aria-label={bottomTerminalOpen ? 'Hide bottom Terminal' : 'Show bottom Terminal'}
        >
          <UIIcon name="terminal" color={C.fg2} filled={bottomTerminalOpen} />
        </button>
        <button data-action-label="Browser"
          onClick={() => changeRightPanelMode('browser')}
          style={{ ...styles.linkBtn, display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }}
          title="Open the Browser (⇧⌘B)"
          aria-label="Open the Browser"
        >
          <UIIcon name="globe" size={16} color={C.fg2} />
        </button>
        </ChatHeaderActions>
        </div>
      </div>

      <div style={styles.transcriptShell}>
        <div
          ref={messagesRef}
          style={{
            ...styles.messages,
            position: 'relative',
            // Rest the last message clear of the floating composer...
            paddingBottom: composerOverlayH + 12,
            // ...and dissolve anything scrolled into the band behind it, so
            // text is never sliced in half by the composer's edge.
            maskImage: transcriptFade,
            WebkitMaskImage: transcriptFade,
          }}
          onScroll={updateLatestMessageVisibility}
        >
          <ChatFindBar
            containerRef={messagesRef}
            revision={findRevision}
          />
          {transcript}
          {statusLabel && (
            <div style={styles.typingRow}>
              <ShimmerStatus label={statusLabel} />
            </div>
          )}
        </div>
        <ChatMessageNavigator
          containerRef={messagesRef}
          items={navigationItems}
          revision={findRevision}
        />
      </div>

      {taskError && <div role="alert" style={{ color: C.red, padding: 8 }}>{taskError}</div>}
      {orphaned && (
        <div style={styles.orphanBanner}>
          Workspace "{chat.workspaceName}" no longer exists. Sending is disabled.
        </div>
      )}
      {/* While the composer holds the caret this outranks the bottom terminal
          (zIndex 8), so the composer's downward shadow lands on the terminal
          instead of being painted over by it. */}
      <div
        ref={inputContainerRef}
        style={{
          ...styles.inputContainer,
          position: 'relative' as const,
          // Negative margin equal to its own height: the composer contributes
          // nothing to the column, so the transcript runs full height behind it.
          marginTop: -composerOverlayH,
          zIndex: composerFocused ? 9 : 2,
        }}
      >
        {showLatestMessage && (
          <button
            type="button"
            style={styles.latestMessageButton}
            onClick={scrollToLatestMessage}
            aria-label="Jump to latest message"
            title="Jump to latest message"
          >
            <ArrowDownIcon color={C.fg} />
          </button>
        )}
        {showSlashMenu && (
          <div ref={slashMenuRef} style={styles.slashMenu}>
            {filteredSlash.map((cmd, i) => (
              <div
                key={cmd.name}
                style={{ ...styles.slashMenuItem, ...(i === slashIdx ? styles.slashMenuItemActive : {}) }}
                onMouseDown={e => { e.preventDefault(); setInput(`/${cmd.name} `) }}
                onMouseEnter={() => setSlashIdx(i)}
              >
                <span style={styles.slashCmdName}>/{cmd.name}</span>
                <span style={styles.slashCmdDesc}>{cmd.description}</span>
              </div>
            ))}
          </div>
        )}
        {showMentionMenu && (
          <div ref={mentionMenuRef} style={styles.slashMenu}>
            {mentionMatches.map((entry, i) => (
              <div
                key={entry.path}
                style={{ ...styles.slashMenuItem, ...(i === mentionIdx ? styles.slashMenuItemActive : {}) }}
                onMouseDown={e => { e.preventDefault(); chooseMention(entry) }}
                onMouseEnter={() => setMentionIdx(i)}
              >
                <span style={styles.mentionIcon}>
                  {entry.kind === 'bot' ? <BotAvatar name={entry.name} config={bots.find(w => w.name === entry.name)?.config.avatar} size={14} />
                    : entry.kind === 'team' ? <UIIcon name="users" size={13} color={C.fg3} />
                    : entry.kind === 'skill' ? <UIIcon name="sparkle" size={13} color={C.fg3} />
                    : entry.kind === 'plugin' ? <UIIcon name="tools" size={13} color={C.fg3} />
                    : entry.kind === 'mcp' ? <UIIcon name="server" size={13} color={C.fg3} />
                    : entry.isDir ? <FolderIcon color={C.fg3} size={13} /> : <FileIcon color={C.fg3} size={13} />}
                </span>
                <span style={styles.slashCmdName}>{entry.name}{entry.isDir ? '/' : ''}</span>
                <span style={styles.slashCmdDesc}>{entry.detail || entry.path}</span>
              </div>
            ))}
          </div>
        )}
        {uploadError && (
          <div style={styles.uploadError}>{uploadError}</div>
        )}
        {learnedWords.length > 0 && (
          <div style={styles.learnedRow}>
            <span style={styles.learnedPill}>
              {/* Just the word that went in. The mis-hearing that triggered it
                  is not shown: nothing gets rewritten any more, so there is no
                  rule to double-check - only a word the recognizer will now be
                  told about. */}
              {learnedWords.map((word, i) => (
                <span key={`${word.term}-${i}`} style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                  <strong>{word.term}</strong>
                  <span style={{ opacity: 0.7 }}>is added</span>
                  <button
                    onClick={() => {
                      // Removes it from the dictionary *and* the waiting list,
                      // so undo means "never mind" rather than "not yet".
                      void window.codey.voice.forgetVocabulary(word.term, word.alias)
                      setLearnedWords(prev => prev.filter((_, at) => at !== i))
                    }}
                    title={`Undo - remove "${word.term}" from the dictionary`}
                    aria-label={`Undo adding ${word.term}`}
                    style={styles.learnedUndo}
                  >
                    <UIIcon name="undo" size={13} color={C.accent} />
                  </button>
                </span>
              ))}
              <button
                onClick={() => setLearnedWords([])}
                title="Dismiss"
                style={styles.learnedDismiss}
              >
                &times;
              </button>
            </span>
          </div>
        )}
        {pendingBotRequests.length > 0 && (
          <div style={{ maxHeight: 240, overflowY: 'auto' }} aria-label="Pending Bot requests">
            <strong>{pendingBotRequests.length} waiting for your response · {pendingBotRequests.some(m => m.botInteraction?.scope === 'team') ? 'team paused' : `${runningBotCount} Bots running`}</strong>
            {pendingBotRequests.map(message => (
              <BotInteractionCard key={message.id} chatId={chat.id} message={message} />
            ))}
          </div>
        )}
        <div data-composer style={composerFocused ? { ...styles.composer, ...styles.composerRaised } : styles.composer}>
          <div
            style={styles.composerResizeHandle}
            onMouseEnter={() => setComposerHandleHover(true)}
            onMouseLeave={() => setComposerHandleHover(false)}
            onMouseDown={startComposerResize}
            onDoubleClick={() => setComposerHeight(null)}
            title="Drag to resize · double-click to reset"
          >
            <div style={{
              ...styles.composerResizeGrip,
              opacity: composerHandleHover || composerResizing ? 1 : 0,
            }} />
          </div>
          {queuedMessages.length > 0 && (
            <div style={styles.queuedRow}>
              {queuePaused && (
                <div style={styles.queuedPausedRow}>
                  <span style={styles.queuedPausedLabel}>
                    Paused · {queuedMessages.length} queued
                  </span>
                  <button onClick={() => resumeQueue(chatId)} style={styles.queuedResumeBtn}>
                    Resume
                  </button>
                </div>
              )}
              {queuedMessages.map((queued, i) => (
                <div key={queued.id} style={styles.queuedChip} title={queued.text}>
                  <span style={styles.queuedIndex}>{i + 1}</span>
                  <span style={styles.queuedText}>{queued.text.trim() || `${queued.attachments?.length ?? 0} attachment(s)`}</span>
                  <button
                    onClick={() => removeQueuedMessage(chatId, queued.id)}
                    style={styles.queuedRemoveBtn}
                    aria-label="Remove queued message"
                  >×</button>
                </div>
              ))}
            </div>
          )}
          {pendingAttachments.length > 0 && (
            <div style={styles.pendingRow}>
              {pendingAttachments.map(att => {
                const isImage = att.mimeType.startsWith('image/')
                if (isImage) {
                  return (
                    <div
                      key={att.id}
                      style={styles.pendingImageWrap}
                      title={`${att.name} · ${formatBytes(att.size)}`}
                      onClick={() => setPreviewAttachment(att)}
                    >
                      <img src={assetUrl(att.path)} alt={att.name} style={styles.pendingImage} />
                      <button onClick={e => { e.stopPropagation(); removeAttachment(att.id) }} style={styles.pendingRemoveBtn} aria-label="Remove">×</button>
                    </div>
                  )
                }
                return (
                  <div
                    key={att.id}
                    style={styles.pendingFileChip}
                    title={`${att.name} · ${formatBytes(att.size)}`}
                    onClick={() => setPreviewAttachment(att)}
                  >
                    <div style={styles.pendingFileIcon}><FileIcon color={C.fg2} size={16} /></div>
                    <div style={styles.pendingFileMeta}>
                      <span style={styles.pendingFileName}>{att.name}</span>
                      <span style={styles.pendingFileSize}>{formatBytes(att.size)}</span>
                    </div>
                    <button onClick={e => { e.stopPropagation(); removeAttachment(att.id) }} style={styles.pendingFileRemoveBtn} aria-label="Remove">×</button>
                  </div>
                )
              })}
            </div>
          )}
          <div style={styles.composerInputRow}>
            {/* The textarea sits on a mirror layer that paints a pill behind
                every resolved "@" mention. The mirror renders the same text in
                the same metrics but fully transparent, so only the pills show
                through and the real text/caret/selection stay in the textarea. */}
            <div style={styles.composerInputStack}>
              <div
                ref={highlightRef}
                aria-hidden
                style={composerHeight != null
                  ? { ...styles.inputHighlight, height: composerHeight, maxHeight: 'none' }
                  : styles.inputHighlight}
              >
                {inputSegments.map((seg, i) => (
                  <span key={i} style={seg.isMention ? styles.inputHighlightMention : undefined}>{seg.text}</span>
                ))}
              </div>
              <textarea
                ref={taRef}
                value={input}
                onChange={e => { setInputHistoryIndex(null); setInput(e.target.value); syncMention(e.target.value) }}
                onKeyDown={handleKey}
                onKeyUp={() => syncMention()}
                onClick={() => syncMention()}
                onFocus={() => setComposerFocused(true)}
                onBlur={() => { setMention(null); setComposerFocused(false) }}
                onScroll={e => { if (highlightRef.current) highlightRef.current.scrollTop = e.currentTarget.scrollTop }}
                onInput={e => {
                  if (composerHeight != null) return // manual height pinned
                  const el = e.currentTarget
                  el.style.height = 'auto'
                  el.style.height = Math.min(el.scrollHeight, 120) + 'px'
                  if (highlightRef.current) highlightRef.current.style.height = el.style.height
                }}
                placeholder={composerPlaceholder({ coreFailed: !!coreFailed, isGatewayRunning, isSending })}
                disabled={!isGatewayRunning || !!coreFailed}
                rows={1}
                style={composerHeight != null
                  ? { ...styles.input, height: composerHeight, maxHeight: 'none' }
                  : styles.input}
              />
            </div>
          </div>
          <div style={styles.composerToolbar}>
            <input
              ref={fileInputRef}
              type="file"
              multiple
              style={{ display: 'none' }}
              onChange={handleFilePick}
            />
            <div style={styles.composerTools}>
              <button
                onClick={() => fileInputRef.current?.click()}
                disabled={!isGatewayRunning || !!coreFailed}
                style={styles.attachButton}
                title="Attach file"
              >
                <UIIcon name="add" size={16} color={isGatewayRunning ? C.fg2 : C.fg3} />
              </button>
        <div style={styles.runSettingsWrap}>
          <button
            ref={runSettingsButtonRef}
            onClick={() => setRunSettingsOpen(open => !open)}
            style={styles.runSettingsButton}
            title="Configure bot, agent, model, and advisor"
          >
            <span style={styles.runSettingsButtonSummary}>{runSettingsSummary}</span>
            <span style={{ display: 'inline-flex', transform: runSettingsOpen ? 'rotate(90deg)' : 'rotate(-90deg)' }}><UIIcon name="chevron" size={12} /></span>
          </button>
          {runSettingsOpen && (
            createPortal(<>
              <div onClick={() => setRunSettingsOpen(false)} style={{ position: 'fixed', inset: 0, zIndex: 999 }} />
              <div
                ref={runSettingsMenuRef}
                style={{
                  ...styles.runSettingsMenu,
                  top: runSettingsPosition.top,
                  left: runSettingsPosition.left,
                  visibility: runSettingsPosition.ready ? 'visible' : 'hidden',
                }}
                onClick={event => event.stopPropagation()}
              >
                <label style={styles.runSettingGroup}>
                  <span style={styles.runSettingLabel}>Bot</span>
                  <select disabled={!!chat.botChat} value={selectionValue} onChange={e => void onSelectionChange(e.target.value)} style={styles.runSettingSelect}>
                    <option value="none">{chat.botChat?.kind === 'group' ? 'Group members' : 'No bot'}</option>
                    {bots.length > 0 && (
                      <optgroup label="Bots">
                        {bots.map(w => <option key={w.name} value={`bot:${w.name}`}>{w.config.displayName || w.name}</option>)}
                      </optgroup>
                    )}
                    {teamNames.length > 0 && (
                      <optgroup label={chat.tasks?.length ? 'Teams (not available in a chat with threads)' : 'Teams'} disabled={!!chat.tasks?.length}>
                        {teamNames.map(n => <option key={n} value={`team:${n}`}>{n}</option>)}
                      </optgroup>
                    )}
                  </select>
                </label>
                {chat.selection.type === 'team' ? (
                  <div style={styles.runSettingsHint}>Teams choose their own agent routing.</div>
                ) : (
                  <>
                    <label style={styles.runSettingGroup}>
                      <span style={styles.runSettingLabel}>Agent</span>
                      <select
                        value={chat.agent ?? ''}
                        onChange={e => void onAgentChange(e.target.value)}
                        style={styles.runSettingSelect}
                        title={`Agent: ${effectiveAgent}${chat.agent ? ' (override)' : ' (default)'}`}
                      >
                        <option value="">{inheritedAgent ? `${inheritedAgent} (default)` : 'default agent'}</option>
                        {AGENT_NAMES.filter(n => n !== inheritedAgent || n === chat.agent).map(n => (
                          <option key={n} value={n} disabled={installStatus?.[n]?.installed === false && n !== chat.agent}>{n}</option>
                        ))}
                      </select>
                    </label>
                    <label style={styles.runSettingGroup}>
                      <span style={styles.runSettingLabel}>Model</span>
                      <select
                        value={chat.model ?? ''}
                        onChange={e => void onModelChange(e.target.value)}
                        style={styles.runSettingSelect}
                        title={`Model: ${effectiveModel ?? 'unset'}${chat.model ? ' (override)' : ' (default)'}`}
                      >
                        <option value="">{`${inheritedModel ?? CLI_DEFAULT_MODEL} (from Settings)`}</option>
                        {/* Overrides a model pinned in Settings; with none pinned, the
                            empty choice already means the same thing. */}
                        {((inheritedModel && inheritedModel !== CLI_DEFAULT_MODEL) || chat.model === CLI_DEFAULT_MODEL) && (
                          <option value={CLI_DEFAULT_MODEL}>{CLI_DEFAULT_MODEL}</option>
                        )}
                        {modelsForAgent.filter(m => m.model !== inheritedModel || m.model === chat.model).map(m => (
                          <option key={m.model} value={m.model}>{m.model}</option>
                        ))}
                      </select>
                    </label>
                    <div style={styles.runSettingGroup}>
                      <span style={styles.runSettingLabel}>Effort</span>
                      {/* Landing on the default stop (the tall tick) clears the
                          chat's own setting, so it follows Settings again. */}
                      <EffortSlider
                        value={effectiveEffort}
                        defaultLevel={inheritedEffort}
                        onChange={level => void onEffortChange(level === inheritedEffort ? '' : level)}
                        style={{ flex: 1, minWidth: 0 }}
                      />
                      <EffortLevelLabel
                        level={effectiveEffort}
                        style={{ width: 46, textAlign: 'right', flexShrink: 0 }}
                      />
                    </div>
                    <button
                      onClick={() => void setSoloAdvisor(chat.id, !(chat.soloAdvisor ?? false))}
                      style={{ ...styles.advisorSetting, ...(chat.soloAdvisor ? styles.advisorSettingActive : undefined) }}
                      title={chat.soloAdvisor
                        ? `Advisor is on — ${effectiveAdvisorModel} can help when the selected model gets stuck`
                        : `Enable ${effectiveAdvisorModel} for help when the selected model gets stuck`}
                      role="switch"
                      aria-checked={chat.soloAdvisor ?? false}
                    >
                      <span style={styles.advisorSettingIdentity}>
                        <UIIcon name="sparkle" size={14} />
                        <span>Advisor</span>
                      </span>
                      <span style={styles.advisorModelName}>{effectiveAdvisorModel}</span>
                    </button>
                  </>
                )}
              </div>
            </>, document.body)
          )}
        </div>
            </div>
            <div style={styles.voiceIndicatorSlot}>
              {voiceActiveHere && (
                <div
                  style={styles.voiceIndicator}
                  role="status"
                  aria-label={`${voice.mode === 'converse' ? 'Conversation' : 'Dictation'} ${voice.state}`}
                >
                  <VoiceMeter
                    level={voice.level}
                    idle={voice.state === 'transcribing' || (voice.state === 'speaking' && voice.level === 0)}
                    height={24}
                    barCount={7}
                    sensitivity={2.4}
                    color={C.green}
                    colors={voice.mode === 'converse' ? VOICE_GRADIENT_COLORS : undefined}
                  />
                  {voice.state === 'recording' && <VoiceElapsed since={voice.recordingStartedAt} />}
                </div>
              )}
            </div>
            <div style={styles.composerActions}>
              {/* Two ways to use your voice: dictate into the composer, or
                  hold a spoken conversation that reads the reply back. */}
              {/* The tooltip lives on the wrapper, not the button: a disabled
                  button takes no mouse events in Chromium, so its own `title`
                  never appears - and disabled is exactly when the explanation
                  is needed (gateway down, a WhisperKit warm still running). */}
              {!(voiceActiveHere && voice.state === 'recording' && voice.mode === 'converse') && <span
                style={styles.voiceButtonWrap}
                title={
                  voiceWarmBlocking ? voiceWarmTitle
                  : !isGatewayRunning ? 'Start the gateway to use voice'
                  : coreFailed ? 'Voice is unavailable while the gateway is failing'
                  : voiceActiveElsewhere ? 'Voice is active in another chat'
                  : voiceBusy && voice.mode === 'dictate'
                    ? (voice.state === 'transcribing' ? 'Transcribing… (Esc to cancel)' : 'Stop — text goes to the box')
                    : 'Dictate into the message box'
                }
              ><button
                onClick={() => voice.toggle('dictate')}
                aria-label="Dictate into the message box"
                disabled={!isGatewayRunning || !!coreFailed || voiceActiveElsewhere || voiceWarmBlocking}
                style={{
                  ...styles.voiceButton,
                  background: voiceBusy && voice.mode === 'dictate' ? C.red : 'transparent',
                  opacity: voiceWarmBlocking ? 0.4 : 1,
                  cursor: isGatewayRunning && !coreFailed && !voiceActiveElsewhere && !voiceWarmBlocking ? 'pointer' : 'default',
                  // A disabled button still hit-tests, so it swallows the hover
                  // and the wrapper's title never fires - which is precisely the
                  // state the explanation exists for. Hand the hover to the
                  // wrapper instead.
                  pointerEvents: !isGatewayRunning || !!coreFailed || voiceActiveElsewhere || voiceWarmBlocking ? 'none' : 'auto',
                }}
              >
                {voice.state === 'recording' && voice.mode === 'dictate'
                  ? <StopIcon color="#fff" />
                  : <UIIcon
                      name="mic"
                      size={16}
                      color={voiceBusy && voice.mode === 'dictate' ? '#fff' : C.fg2}
                    />}
              </button></span>}
              {/* While dictating, the mic slot is the stop button, so the way
                  out of the recording needs a control of its own — same thing
                  Esc does: drop the audio instead of transcribing it. */}
              {voiceActiveHere && voice.state === 'recording' && voice.mode === 'dictate' && <button
                onClick={() => voice.abandon()}
                style={{ ...styles.voiceButton, background: 'transparent', cursor: 'pointer' }}
                title="Cancel dictation (Esc)"
                aria-label="Cancel dictation"
              >
                <UIIcon name="close" size={15} color={C.fg3} />
              </button>}
              {/* Talk and Send share a slot: an empty box offers Talk, and typing
                  swaps it for Send. A live conversation keeps its control. */}
              {!(voiceActiveHere && voice.state === 'recording' && voice.mode === 'dictate')
                && ((voiceActiveHere && voice.mode === 'converse') || (!isSending && !canSend)) && <span
                style={styles.voiceButtonWrap}
                title={
                  voiceWarmBlocking ? voiceWarmTitle
                  : !isGatewayRunning ? 'Start the gateway to use voice'
                  : coreFailed ? 'Voice is unavailable while the gateway is failing'
                  : voiceActiveElsewhere ? 'Voice is active in another chat'
                  : voiceActiveHere && voice.state === 'speaking' ? 'Speaking — click to interrupt and talk'
                  : voiceBusy && voice.mode === 'converse'
                    ? (voice.state === 'transcribing' ? 'Transcribing… (Esc to cancel)' : 'Stop and send')
                    : 'Talk to this chat — the reply is read back'
                }
              ><button
                onClick={() => voice.toggle('converse')}
                aria-label="Talk to this chat"
                disabled={!isGatewayRunning || !!coreFailed || voiceActiveElsewhere || voiceWarmBlocking}
                style={{
                  ...styles.voiceButton,
                  background: voiceActiveHere && voice.state === 'recording' && voice.mode === 'converse' ? C.red
                    : voiceActiveHere && voice.state === 'speaking' ? C.accent
                    : C.surface3,
                  opacity: voiceWarmBlocking ? 0.4 : 1,
                  cursor: isGatewayRunning && !coreFailed && !voiceActiveElsewhere && !voiceWarmBlocking ? 'pointer' : 'default',
                  // A disabled button still hit-tests, so it swallows the hover
                  // and the wrapper's title never fires - which is precisely the
                  // state the explanation exists for. Hand the hover to the
                  // wrapper instead.
                  pointerEvents: !isGatewayRunning || !!coreFailed || voiceActiveElsewhere || voiceWarmBlocking ? 'none' : 'auto',
                }}
              >
                {voice.state === 'recording' && voice.mode === 'converse'
                  ? <StopIcon color="#fff" />
                  : <UIIcon
                      name="waveform"
                      size={16}
                      color={voiceActiveHere && voice.state === 'speaking' ? C.onAccent : C.fg}
                    />}
              </button></span>}
              {/* One slot, two jobs: Stop while a turn runs, Send otherwise.
                  Keeps the action row at three buttons either way. Queuing the
                  next message has no button - that is what ↵ is for. */}
              {isSending ? (
                <button
                  onClick={() => stopChat(chatId)}
                  style={{ ...styles.sendButton, background: C.red, cursor: 'pointer' }}
                  title="Stop (Esc)"
                >
                  <StopIcon color="#fff" />
                </button>
              ) : canSend ? (
                <button
                  onClick={send}
                  title="Send (↵)"
                  aria-label="Send"
                  style={{ ...styles.sendButton, background: C.accent, cursor: 'pointer' }}
                >
                  <SendIcon color={C.onAccent} />
                </button>
              ) : null}
            </div>
          </div>
        </div>
      </div>
      {previewAttachment && (
        <AttachmentPreview
          attachment={previewAttachment}
          onClose={() => setPreviewAttachment(null)}
        />
      )}
      {pairingModal && (
        <PairingModal
          channel={pairingModal}
          onClose={async () => {
            const ch = pairingModal
            setPairingModal(null)
            const fresh = await refreshPairings()
            const pending = pendingLinkChannelRef.current
            pendingLinkChannelRef.current = null
            if (pending && pending === ch) {
              const newly = fresh.find(p => p.channel === pending)
              const alreadyOnChat = chat.routes?.some(r => r.channel === pending)
              if (newly && !alreadyOnChat) {
                try { await linkChannel(chat.id, pending, newly.channelUserId) } catch { /* noop */ }
              }
            }
          }}
        />
      )}
      {showPrModal && (
        <CreatePrModal
          defaultTitle={chat?.taskBrief?.goal || gitStatus?.branch || ''}
          onCancel={() => setShowPrModal(false)}
          onCreate={async (input) => {
            if (!workingDir) return { ok: false, error: 'No working dir' }
            const r = await window.codey.git.createPr(workingDir, input)
            if (r.ok && r.data.ok && r.data.url) await refreshPullRequestStatus({ url: r.data.url })
            return r.ok ? r.data : { ok: false, error: r.error || 'Failed' }
          }}
        />
      )}
      {bottomTerminalOpen && workingDir && (
        <div style={{
          ...styles.bottomTerminal,
          ...(composerFocused ? {} : styles.bottomTerminalRaised),
          height: bottomTerminalHeight,
        }}>
          <div
            style={styles.bottomTerminalResizer}
            onPointerDown={startBottomTerminalResize}
            title="Resize bottom Terminal"
          />
          <TerminalPanel
            key={`${chat.id}:${workingDir}`}
            chatId={chat.id}
            workingDir={workingDir}
            placement="bottom"
            onMove={() => {
              setBottomTerminalOpen(false)
              changeRightPanelMode('terminal')
            }}
            onClose={() => setBottomTerminalOpen(false)}
          />
        </div>
      )}
      </div>
      {/* The chat's own pages, Terminal, and Browser share this single right panel. On a
          narrow chat area it overlays the conversation, but remains bounded by
          this component so the native BrowserView cannot cover the app sidebar. */}
      {(() => {
        if (panelOpen && resolvedRightPanelMode) {
          const { overlay, width: effectiveWidth } = resolveWorkspaceDockLayout(containerWidth, rightPanelWidth)
          const quickThread = getQuickThread(chatId)
          const page = resolvedRightPanelMode === 'files' ? (
            <FilesPanel
              chat={chat}
              workingDir={workingDir}
              selectedTurnId={selectedTurnId}
              followLatest={followLatest}
              onFollowLatest={() => setFollowLatest(true)}
              onReveal={(p) => apiService.revealInFolder(p)}
            />
          ) : resolvedRightPanelMode !== 'threads' && resolvedRightPanelMode !== 'quick' ? (
            <NowPanel
              chat={chat}
              selectedTurnId={selectedTurnId}
              followLatest={followLatest}
              onFollowLatest={() => setFollowLatest(true)}
              briefEnabled={statusPanelEnabled}
              briefLoading={taskBriefLoading}
              running={turnActive}
              onShown={() => {
                if (!statusPanelEnabled || turnActive || taskBriefLoading || !hasAssistantMsg || !isTaskBriefStale(chat)) return
                setTaskBriefLoading(true)
                generateTaskBrief(chat.id).finally(() => setTaskBriefLoading(false))
              }}
              onAnswer={(messageId) => {
                if (messageId) showInChat(messageId)
                taRef.current?.focus()
              }}
            />
          ) : resolvedRightPanelMode === 'quick' ? (
            <QuickQuestionView
              chatId={chat.id}
              inputRef={qqInputRef}
            />
          ) : (
            <ThreadPanel
              chat={fullChat}
              view={threadView}
              onViewChange={setThreadView}
              runningThreads={runningThreads}
              statusLabel={statusLabelFor(threadFlight)}
              identity={threadIdentity}
              workingDir={workingDir}
              onFolderChanged={dir => { if (!chat.botChat) setWorkspaceDir(dir) }}
              botIdentity={(msg, active) => {
                const member = bots.find(w => w.name.toLowerCase() === msg.bot!.toLowerCase())
                return {
                  avatar: <BotAvatar name={msg.bot!} config={member?.config.avatar} state={botAvatarState(msg, active)} />,
                  label: member?.config.displayName || msg.bot!,
                }
              }}
              isGatewayRunning={isGatewayRunning}
              coreFailed={!!coreFailed}
              renderLiveActivity={message => <LiveActivity toolCalls={message.toolCalls} />}
              permissionCard={viewedThreadKey && state.pendingPermissions[viewedThreadKey] ? (
                <PermissionCard
                  toolNames={state.pendingPermissions[viewedThreadKey]}
                  onAllow={() => resolvePermission(chatId, true, viewedThreadId)}
                  onDeny={() => resolvePermission(chatId, false, viewedThreadId)}
                />
              ) : undefined}
              onShowInChat={showInChat}
            />
          )
          return (
            <WorkspaceDock
              tool={resolvedRightPanelMode}
              width={effectiveWidth}
              page={page}
              fileCount={changedFiles}
              threadCount={threads.length}
              busy={{ threads: runningThreads.size > 0, quick: quickThread.inFlight }}
              chatId={chat.id}
              workingDir={workingDir}
              loginWait={browserLoginWait}
              onConfirmLoginWait={onConfirmBrowserLogin}
              onDismissLoginWait={onDismissBrowserLogin}
              onSelectTool={(tool) => {
                if (tool === 'terminal') setBottomTerminalOpen(false)
                changeRightPanelMode(tool)
              }}
              onClose={() => changeRightPanelMode(null)}
              onResize={onRightPanelResize}
              onDockTerminalBottom={() => {
                setBottomTerminalOpen(true)
                changeRightPanelMode('now')
              }}
              overlay={overlay}
            />
          )
        }

        // Panel closed → light Status sidecar. Hidden until there's a brief to
        // show (self-population kicks it off via the effect above).
        if (!sidecarVisible || !chat?.taskBrief) return null
        return (
          <StatusSidecar
            view={extractSidecarBrief(chat.taskBrief)}
            checklist={chat.checklist}
            loading={taskBriefLoading}
            compact={statusSidecarHidden}
            width={SIDECAR_W}
            onHide={() => setGlobalStatusSidecarHidden(true)}
            onRestore={() => setGlobalStatusSidecarHidden(false)}
            branchAhead={branchAhead}
            onCreatePr={() => setShowPrModal(true)}
            onOpen={() => changeRightPanelMode('now')}
          />
        )
      })()}
    </div>
    </FilePathCwd.Provider>
  )
}

const styles: Record<string, React.CSSProperties> = {
  outer: { display: 'flex', flexDirection: 'row', height: '100%', minHeight: 0, position: 'relative' },
  container: { display: 'flex', flexDirection: 'column', height: '100%', flex: 1, minWidth: 0, position: 'relative' },
  bottomTerminal: {
    position: 'relative', flexShrink: 0, minHeight: 180, maxHeight: '70%',
    borderTop: `1px solid ${C.border2}`, zIndex: 8,
    transition: 'box-shadow 0.16s ease',
  },
  bottomTerminalRaised: {
    boxShadow: '0 -10px 28px rgba(0,0,0,0.14)',
  },
  bottomTerminalResizer: {
    position: 'absolute', left: 0, right: 0, top: -4, height: 8, cursor: 'row-resize', zIndex: 20,
  },
  header: {
    height: 44, padding: '0 8px 0 18px',
    display: 'flex', alignItems: 'center', gap: 8, flexShrink: 0,
    background: C.bg,
    // @ts-ignore Electron
    WebkitAppRegion: 'drag',
  },
  headerIdentity: { display: 'flex', alignItems: 'center', gap: 8, minWidth: 0, flex: 1 },
  headerActions: { display: 'flex', alignItems: 'center', gap: 2, flexShrink: 0 },
  headerIcon: {
    width: 32, height: 32, padding: 0, border: 'none', borderRadius: 8, background: 'transparent',
    display: 'inline-flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer',
  },
  workspaceTag: { color: C.fg, fontSize: 14, fontWeight: 600, minWidth: 0, overflow: 'hidden', whiteSpace: 'nowrap', textOverflow: 'ellipsis', flexShrink: 1, display: 'inline-flex', alignItems: 'center', gap: 7 },
  openInWrap: { position: 'relative', flexShrink: 0 },
  openInSplit: { display: 'inline-flex', alignItems: 'stretch', height: 32 },
  openInPrimary: {
    border: 'none', borderRadius: '6px 0 0 6px', padding: '4px 8px', background: 'transparent',
    color: C.fg2, cursor: 'pointer', fontSize: 12, display: 'inline-flex', alignItems: 'center', gap: 5,
    height: 32, boxSizing: 'border-box',
  },
  openInDropdown: {
    border: 'none', borderRadius: '0 6px 6px 0', padding: '4px 6px', background: 'transparent',
    color: C.fg3, cursor: 'pointer', display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
    height: 32, boxSizing: 'border-box',
  },
  runSettingsWrap: { position: 'relative', minWidth: 0 },
  runSettingsButton: {
    border: 'none', borderRadius: 8, padding: '0 8px', background: 'transparent',
    color: C.fg2, cursor: 'pointer', fontSize: 12, display: 'inline-flex', alignItems: 'center', gap: 6,
    maxWidth: 310, textAlign: 'left', height: 32, boxSizing: 'border-box',
  },
  runSettingsButtonSummary: { color: C.fg2, fontSize: 12, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
  runSettingsMenu: {
    position: 'fixed', zIndex: 1000, width: 280,
    padding: 10, borderRadius: 8, background: C.surface2, border: `1px solid ${C.border2}`,
    boxShadow: '0 12px 28px rgba(0,0,0,0.3)', display: 'flex', flexDirection: 'column', gap: 9,
  },
  runSettingGroup: { display: 'flex', alignItems: 'center', gap: 8 },
  runSettingLabel: { color: C.fg2, fontSize: 13, width: 52, flexShrink: 0 },
  runSettingSelect: {
    width: '100%', minWidth: 0, background: C.surface3, border: `1px solid ${C.border2}`, borderRadius: 6,
    color: C.fg2, fontSize: 12, padding: '6px 8px', outline: 'none',
  },
  runSettingsHint: { padding: '4px 0', color: C.fg3, fontSize: 12, lineHeight: 1.4 },
  advisorSetting: {
    width: '100%', border: `1px solid ${C.border2}`, borderRadius: 6, padding: '7px 8px', background: C.surface3,
    color: C.fg3, cursor: 'pointer', fontSize: 12, display: 'flex', justifyContent: 'space-between', alignItems: 'center',
  },
  advisorSettingIdentity: { display: 'inline-flex', alignItems: 'center', gap: 6, minWidth: 0 },
  advisorModelName: {
    maxWidth: 112, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' as const,
    color: C.fg3, fontSize: 11, fontFamily: 'monospace', fontWeight: 500,
  },
  advisorSettingActive: { border: `1px solid ${C.fg3}`, color: C.fg, fontWeight: 600 },
  editorMenu: {
    position: 'absolute', top: 'calc(100% + 6px)', right: 0, zIndex: 1000, minWidth: 205,
    padding: 4, borderRadius: 8, background: C.surface2, border: `1px solid ${C.border2}`,
    boxShadow: '0 12px 28px rgba(0,0,0,0.3)',
  },
  editorMenuItem: {
    width: '100%', border: 'none', borderRadius: 6, padding: '8px 9px', background: 'transparent', color: C.fg2,
    cursor: 'pointer', fontSize: 12, textAlign: 'left', display: 'flex', alignItems: 'center', gap: 8,
  },
  editorIcon: {
    width: 18, height: 18, objectFit: 'contain', flexShrink: 0,
    padding: 1.5, borderRadius: 4, background: '#fff', boxSizing: 'border-box',
  },
  editorMenuIcon: {
    width: 16, height: 16, objectFit: 'contain', flexShrink: 0,
    padding: 1, borderRadius: 4, background: '#fff', boxSizing: 'border-box',
  },
  editorOpeningLabel: { color: C.fg2, fontSize: 12, whiteSpace: 'nowrap' },
  editorMenuEmpty: { color: C.fg3, fontSize: 12, lineHeight: 1.4, padding: '8px 9px', maxWidth: 220 },
  transcriptShell: { flex: 1, minHeight: 0, position: 'relative', background: C.bg },
  messages: { height: '100%', overflowY: 'auto', padding: '22px max(22px, calc((100% - 760px) / 2))', background: C.bg },
  // The status row is a direct child of `messages`, not of a message row, so it
  // carries the full inset rather than the remainder.
  typingRow: {
    display: 'flex', alignItems: 'center', gap: 8, color: C.fg3, fontSize: 13,
    marginBottom: 12, paddingLeft: TURN_TEXT_INSET,
  },
  // Horizontal padding is set per role at the render site — the timestamp has to
  // line up with the reply above it, which is inset differently (and from the
  // opposite edge) for user and assistant.
  tsLabel: { color: C.fg3, fontSize: 11, marginTop: 6, display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  // Hover actions on a user bubble. They share the timestamp's footer row so
  // revealing them costs no vertical space.
  msgActions: { display: 'flex', alignItems: 'center', gap: 2 },
  undoneChip: {
    display: 'flex', alignItems: 'center', gap: 6, marginTop: 6,
    paddingRight: USER_BUBBLE_PADDING_X, color: C.fg3, fontSize: 12,
  },
  undoneRedoBtn: {
    border: 'none', background: 'transparent', padding: 0, color: C.accent,
    fontSize: 12, fontWeight: 600,
  },
  // Sits beside an assistant reply's timestamp and reads at the same weight.
  threadStartBtn: {
    display: 'inline-flex', alignItems: 'center', gap: 4, padding: '2px 6px', margin: '-2px 0',
    border: 'none', borderRadius: 6, background: 'transparent', color: C.fg3,
    fontSize: 11, cursor: 'pointer', transition: 'opacity 0.12s ease',
  },
  msgActionBtn: {
    display: 'grid', placeItems: 'center', width: 20, height: 20, padding: 0,
    border: 'none', borderRadius: 6, background: 'transparent', cursor: 'pointer',
  },
  msgEditBox: { display: 'flex', flexDirection: 'column', gap: 6, minWidth: 260 },
  msgEditArea: {
    width: '100%', boxSizing: 'border-box', resize: 'vertical',
    background: C.bg, color: C.fg, border: `1px solid ${C.border}`, borderRadius: 8,
    padding: '6px 8px', fontSize: 13, lineHeight: 1.5, fontFamily: 'inherit', outline: 'none',
  },
  msgEditActions: { display: 'flex', justifyContent: 'flex-end', gap: 6 },
  msgEditCancel: {
    background: 'transparent', color: C.onUser, border: `1px solid ${C.onUser}55`,
    borderRadius: 6, padding: '3px 9px', fontSize: 12, cursor: 'pointer',
  },
  msgEditSave: {
    background: C.bg, color: C.fg, border: 'none',
    borderRadius: 6, padding: '3px 9px', fontSize: 12, cursor: 'pointer', fontWeight: 600,
  },
  // No border or panel fill here: the composer should read as a card floating
  // over the transcript, so this strip just matches the transcript background.
  inputContainer: { padding: '0 max(16px, calc((100% - 760px) / 2)) 16px', display: 'flex', flexDirection: 'column', gap: 6, flexShrink: 0, background: 'transparent' },
  latestMessageButton: {
    position: 'absolute' as const, bottom: 'calc(100% + 8px)', left: '50%', zIndex: 20,
    transform: 'translateX(-50%)',
    width: 32, height: 32, padding: 0, borderRadius: '50%',
    border: `1px solid ${C.border2}`, background: C.surface2, color: C.fg,
    boxShadow: '0 5px 16px rgba(0,0,0,0.24)',
    display: 'flex', alignItems: 'center', justifyContent: 'center',
    cursor: 'pointer',
  },
  composer: {
    background: C.surface2, borderRadius: 14,
    display: 'flex', flexDirection: 'column', overflow: 'hidden',
    position: 'relative' as const,
    // Resting lift: with no panel behind it, the shadow is what makes the
    // composer read as floating over the transcript.
    boxShadow: '0 4px 14px rgba(0,0,0,0.07)',
    transition: 'box-shadow 0.16s ease',
  },
  // Focused composer lifts above the bottom terminal: it casts the shadow
  // downward instead of receiving the terminal's upward one.
  composerRaised: {
    boxShadow: '0 10px 28px rgba(0,0,0,0.14)', zIndex: 9,
  },
  // Absolutely positioned over the composer's top edge so it adds no vertical
  // space — the input stays compact and the grip only shows on hover.
  composerResizeHandle: {
    position: 'absolute' as const, top: 0, left: 0, right: 0, height: 8,
    display: 'flex', alignItems: 'center', justifyContent: 'center',
    cursor: 'ns-resize', zIndex: 2,
  },
  composerResizeGrip: {
    width: 26, height: 3, borderRadius: 2, background: C.fg3,
    transition: 'opacity 0.12s ease',
  },
  composerInputRow: { display: 'flex', padding: '12px 13px 4px' },
  composerToolbar: {
    display: 'flex', alignItems: 'center', justifyContent: 'space-between',
    gap: 8, padding: '4px 7px 7px',
  },
  composerTools: { display: 'flex', alignItems: 'center', gap: 2, minWidth: 0 },
  voiceIndicatorSlot: {
    minWidth: 0, flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center',
    padding: '0 12px',
  },
  voiceIndicator: {
    minWidth: 0, width: '100%', maxWidth: 240, height: 32,
    display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 10,
    padding: '0 6px', overflow: 'hidden',
  },
  composerActions: { display: 'flex', alignItems: 'center', gap: 2, flexShrink: 0 },
  input: {
    width: '100%', background: 'transparent', border: 'none', borderRadius: 8,
    color: C.fg, fontSize: 14, padding: '4px 2px', outline: 'none', resize: 'none',
    lineHeight: 1.5, maxHeight: 120, overflowY: 'auto',
    position: 'relative' as const, zIndex: 1,
  },
  composerInputStack: { position: 'relative' as const, flex: 1, minWidth: 0 },
  // Must mirror `input`'s box and text metrics exactly, or the mention pills
  // drift away from the characters they sit behind.
  inputHighlight: {
    position: 'absolute' as const, inset: 0, pointerEvents: 'none' as const,
    fontSize: 14, padding: '4px 2px', lineHeight: 1.5,
    maxHeight: 120, overflow: 'hidden' as const,
    whiteSpace: 'pre-wrap' as const, overflowWrap: 'break-word' as const,
    color: 'transparent',
  },
  inputHighlightMention: {
    background: C.accentDim, borderRadius: 4,
  },
  mentionIcon: { display: 'flex', alignItems: 'center', flexShrink: 0 },
  sendButton: {
    width: 32, height: 32, borderRadius: '50%', border: 'none',
    display: 'flex', alignItems: 'center', justifyContent: 'center',
    flexShrink: 0, transition: 'background 0.15s',
  },
  voiceButtonWrap: {
    display: 'inline-flex', flexShrink: 0,
  },
  voiceButton: {
    width: 32, height: 32, borderRadius: '50%', border: 'none',
    display: 'flex', alignItems: 'center', justifyContent: 'center',
    flexShrink: 0, transition: 'background 0.15s',
  },
  orphanBanner: { padding: '8px 12px', background: C.warningBg, color: C.warningFg, fontSize: 12, borderTop: `1px solid ${C.border}` },
  dropOverlay: {
    position: 'absolute' as const, inset: 8, zIndex: 10,
    background: 'rgba(10, 132, 255, 0.08)',
    backdropFilter: 'blur(4px)',
    WebkitBackdropFilter: 'blur(4px)',
    display: 'flex', alignItems: 'center', justifyContent: 'center',
    borderRadius: 12, border: `2px dashed ${C.accent}`,
    pointerEvents: 'none' as const,
  },
  dropOverlayCard: {
    display: 'flex', flexDirection: 'column' as const, alignItems: 'center', gap: 8,
    padding: '20px 28px', background: C.surface2, borderRadius: 12,
    border: `1px solid ${C.border2}`, boxShadow: '0 8px 24px rgba(0,0,0,0.4)',
  },
  dropOverlayTitle: { color: C.fg, fontSize: 14, fontWeight: 600 },
  dropOverlaySubtitle: { color: C.fg3, fontSize: 12 },
  attachmentsContainer: {
    display: 'flex', flexWrap: 'wrap' as const, gap: 6, marginTop: 8,
  },
  attachmentImage: {
    width: 96, height: 96, borderRadius: 8, objectFit: 'cover' as const, cursor: 'pointer',
    border: `1px solid ${C.onUser}3d`,
  },
  // The chip sits inside the user bubble, so every color is derived from
  // onUser rather than the surface palette - surface greys vanish on userBg.
  attachmentFileChip: {
    display: 'flex', alignItems: 'center', gap: 8,
    background: `${C.onUser}1f`,
    border: `1px solid ${C.onUser}3d`, borderRadius: 8,
    padding: '6px 10px', cursor: 'pointer', maxWidth: 220,
  },
  attachmentFileIcon: {
    width: 28, height: 28, borderRadius: 6, background: `${C.onUser}2e`,
    display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0,
  },
  attachmentFileMeta: { display: 'flex', flexDirection: 'column' as const, minWidth: 0, gap: 1 },
  attachmentFileName: {
    color: C.onUser, fontSize: 12, fontWeight: 500,
    overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' as const, maxWidth: 160,
  },
  attachmentFileSize: { color: `${C.onUser}b8`, fontSize: 11, fontVariantNumeric: 'tabular-nums' as const },
  // Queued prompts sit directly above the composer, oldest first, so the order
  // they will run in is the order you read them.
  queuedRow: {
    display: 'flex', flexDirection: 'column' as const, gap: 4,
    padding: '8px 8px 0',
  },
  queuedChip: {
    display: 'flex', alignItems: 'center', gap: 8,
    padding: '5px 8px', borderRadius: 8,
    background: C.surface2, border: `1px dashed ${C.border2}`,
  },
  queuedIndex: {
    flexShrink: 0, minWidth: 16, height: 16, borderRadius: 8,
    display: 'flex', alignItems: 'center', justifyContent: 'center',
    fontSize: 11, color: C.fg3, background: C.surface3,
  },
  queuedText: {
    flex: 1, fontSize: 12, color: C.fg2,
    overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' as const,
  },
  queuedPausedRow: {
    display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8,
    padding: '0 2px',
  },
  queuedPausedLabel: { fontSize: 12, color: C.fg3 },
  queuedResumeBtn: {
    border: `1px solid ${C.border2}`, background: 'transparent', borderRadius: 6,
    color: C.fg2, cursor: 'pointer', fontSize: 12, padding: '2px 8px',
  },
  queuedRemoveBtn: {
    flexShrink: 0, border: 'none', background: 'transparent',
    color: C.fg3, cursor: 'pointer', fontSize: 14, lineHeight: 1, padding: 2,
  },
  pendingRow: {
    display: 'flex', flexWrap: 'wrap' as const, gap: 8,
    padding: '8px 8px 4px',
  },
  pendingImageWrap: {
    position: 'relative' as const, width: 56, height: 56,
    borderRadius: 8, overflow: 'hidden', border: `1px solid ${C.border2}`,
    cursor: 'pointer' as const,
  },
  pendingImage: {
    width: '100%', height: '100%', objectFit: 'cover' as const, display: 'block',
  },
  pendingRemoveBtn: {
    position: 'absolute' as const, top: 2, right: 2,
    width: 18, height: 18, borderRadius: 8, border: 'none',
    background: 'rgba(0,0,0,0.7)', color: '#fff',
    cursor: 'pointer', fontSize: 13, lineHeight: '16px', padding: 0,
    display: 'flex', alignItems: 'center', justifyContent: 'center',
  },
  pendingFileChip: {
    display: 'flex', alignItems: 'center', gap: 8,
    background: C.surface2, border: `1px solid ${C.border2}`, borderRadius: 8,
    padding: '6px 6px 6px 10px', height: 56, boxSizing: 'border-box' as const,
    cursor: 'pointer' as const,
  },
  pendingFileIcon: {
    width: 32, height: 32, borderRadius: 6, background: C.surface3,
    display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0,
  },
  pendingFileMeta: { display: 'flex', flexDirection: 'column' as const, minWidth: 0, gap: 2 },
  pendingFileName: {
    color: C.fg, fontSize: 12, fontWeight: 500,
    overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' as const, maxWidth: 140,
  },
  pendingFileSize: { color: C.fg3, fontSize: 11, fontVariantNumeric: 'tabular-nums' as const },
  pendingFileRemoveBtn: {
    width: 22, height: 22, borderRadius: 10, border: 'none',
    background: 'transparent', color: C.fg3,
    cursor: 'pointer', fontSize: 15, lineHeight: 1, padding: 0,
    display: 'flex', alignItems: 'center', justifyContent: 'center',
  },
  uploadError: {
    color: C.dangerFg, fontSize: 12, padding: '0 4px',
  },
  learnedRow: {
    display: 'flex', justifyContent: 'flex-start', padding: '0 4px 4px',
  },
  learnedPill: {
    display: 'inline-flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' as const,
    background: C.surface3, border: `1px solid ${C.border2}`, borderRadius: 999,
    color: C.fg2, fontSize: 12, padding: '4px 6px 4px 12px', maxWidth: '100%',
  },
  learnedUndo: {
    background: 'none', border: 'none', cursor: 'pointer', color: C.accent,
    padding: '0 2px', display: 'inline-flex', alignItems: 'center',
  },
  learnedDismiss: {
    background: 'none', border: 'none', cursor: 'pointer', color: C.fg3,
    fontSize: 13, lineHeight: 1, padding: '0 6px',
  },
  choiceRow: {
    display: 'flex',
    flexDirection: 'column' as const,
    alignItems: 'stretch' as const,
    gap: 8,
    marginTop: 8,
    marginLeft: 12,
  },
  choiceButton: {
    padding: '6px 12px',
    borderRadius: 6,
    border: `1px solid ${C.border2}`,
    background: C.surface3,
    color: C.fg,
    cursor: 'pointer',
    fontSize: 13,
    textAlign: 'left' as const,
    display: 'flex',
    flexDirection: 'column' as const,
    gap: 2,
  },
  choiceButtonPicked: {
    border: `1px solid ${C.accent}`,
    background: C.accentDim,
  },
  choiceSubmit: {
    alignSelf: 'flex-start' as const,
    padding: '6px 16px',
    borderRadius: 6,
    border: 'none',
    background: C.accent,
    color: '#fff',
    fontSize: 13,
    fontWeight: 600 as const,
  },
  choiceLabel: {
    fontWeight: 500 as const,
    display: 'flex',
    alignItems: 'center' as const,
    gap: 6,
  },
  choiceCheck: {
    fontSize: 13,
  },
  choiceDesc: {
    fontSize: 12,
    color: C.fg2,
    lineHeight: '1.3',
  },
  permissionBanner: {
    display: 'flex',
    flexDirection: 'column' as const,
    gap: 10,
    marginTop: 10,
    marginLeft: 12,
    width: 'min(440px, calc(100% - 12px))',
    boxSizing: 'border-box' as const,
    padding: 14,
    borderRadius: 12,
    border: `1px solid color-mix(in srgb, ${C.yellow} 42%, ${C.border2})`,
    background: `color-mix(in srgb, ${C.warningBg} 72%, ${C.surface})`,
    boxShadow: '0 8px 24px rgba(0, 0, 0, 0.12)',
  },
  permissionHeader: {
    display: 'flex', alignItems: 'flex-start', gap: 10,
  },
  permissionIcon: {
    width: 32, height: 32, borderRadius: 8, flexShrink: 0,
    display: 'grid', placeItems: 'center',
    color: C.warningFg,
    background: `color-mix(in srgb, ${C.yellow} 16%, transparent)`,
    border: `1px solid color-mix(in srgb, ${C.yellow} 32%, transparent)`,
  },
  permissionCopy: {
    minWidth: 0, display: 'flex', flexDirection: 'column' as const, gap: 3,
  },
  permissionTitle: {
    color: C.fg, fontSize: 13, fontWeight: 600 as const, lineHeight: 1.35,
  },
  permissionText: {
    fontSize: 12, lineHeight: 1.45, color: C.fg2,
  },
  permissionTools: {
    display: 'flex', flexWrap: 'wrap' as const, gap: 6,
    paddingLeft: 42,
  },
  permissionTool: {
    maxWidth: '100%', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' as const,
    padding: '4px 7px', borderRadius: 6,
    background: C.inlineCodeBg, color: C.inlineCodeFg,
    border: `1px solid ${C.border2}`,
    fontFamily: 'Menlo, Monaco, "Courier New", monospace', fontSize: 12,
  },
  permissionNote: {
    paddingLeft: 42, color: C.fg3, fontSize: 12, lineHeight: 1.45,
  },
  permissionError: {
    marginLeft: 42, padding: '7px 9px', borderRadius: 8,
    background: C.dangerBg, color: C.dangerFg,
    border: `1px solid ${C.dangerBorder}`, fontSize: 12, lineHeight: 1.4,
  },
  permissionActions: {
    display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 1,
  },
  permissionAllow: {
    minHeight: 30, padding: '6px 13px',
    borderRadius: 8,
    border: 'none',
    background: C.accent,
    color: C.onAccent,
    cursor: 'pointer',
    fontSize: 12,
    fontWeight: 600 as const,
  },
  permissionDeny: {
    minHeight: 30, padding: '6px 13px',
    borderRadius: 8,
    border: `1px solid ${C.border2}`,
    background: C.surface,
    color: C.fg2,
    cursor: 'pointer',
    fontSize: 12,
  },
  permissionButtonDisabled: {
    cursor: 'default', opacity: 0.62,
  },
  voiceStatusText: {
    color: C.fg2, fontSize: 12, fontVariantNumeric: 'tabular-nums',
  },
  attachButton: {
    width: 32, height: 32, borderRadius: 8, border: 'none',
    background: 'transparent', display: 'flex', alignItems: 'center',
    justifyContent: 'center', flexShrink: 0, cursor: 'pointer',
    transition: 'background 0.15s',
  },
  linkBtn: {
    marginLeft: 6,
    padding: '4px 8px',
    background: 'transparent',
    border: `1px solid ${C.border}`,
    borderRadius: 4,
    cursor: 'pointer',
    fontSize: 12,
    color: C.fg,
    height: 32,
    boxSizing: 'border-box',
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
  },
  linkMenu: {
    position: 'absolute', top: 'calc(100% + 4px)', right: 0, zIndex: 1000,
    minWidth: 180, padding: 4,
    background: C.surface2 ?? C.surface,
    border: `1px solid ${C.border2}`,
    borderRadius: 8,
    boxShadow: '0 8px 24px rgba(0,0,0,0.35)',
    display: 'flex', flexDirection: 'column',
  },
  linkMenuItem: {
    display: 'flex', justifyContent: 'space-between', alignItems: 'center',
    gap: 12, background: 'transparent', border: 'none',
    padding: '6px 10px', borderRadius: 4, color: C.fg2,
    fontSize: 12, cursor: 'pointer', textAlign: 'left',
  },
  teamSummary: {
    fontSize: 13, fontWeight: 600, color: C.accent,
    padding: '6px 8px', marginBottom: 8,
    borderLeft: `3px solid ${C.accent}`, background: 'rgba(255,255,255,0.03)',
    borderRadius: 4,
  },
  teamStepCard: {
    marginBottom: 10, padding: '8px 10px',
    background: 'rgba(255,255,255,0.025)',
    border: `1px solid ${C.border2}`, borderRadius: 8,
  },
  teamStepCardActive: {
    border: `1px solid ${C.accent}`,
    boxShadow: `0 0 0 1px ${C.accentDim}`,
    background: 'rgba(43,230,155,0.06)',
  },
  teamStepHeader: {
    display: 'flex', alignItems: 'baseline', cursor: 'pointer',
    fontSize: 12, color: C.fg2, padding: '2px 0', userSelect: 'none' as const,
  },
  teamStepRunning: {
    marginLeft: 8, fontSize: 11, color: C.accent,
    fontStyle: 'italic',
  },
  teamStepChevron: {
    display: 'inline-block', fontSize: 12, marginRight: 6,
    transition: 'transform 0.15s ease', color: C.fg3, flexShrink: 0,
  },
  teamStepLabel: { color: C.fg, fontWeight: 500 },
  teamStepBody: { marginTop: 4, marginLeft: 17 },
  thinkingToggle: {
    display: 'flex', alignItems: 'center', cursor: 'pointer',
    fontSize: 12, color: C.fg3, padding: '2px 0', userSelect: 'none' as const,
    marginBottom: 6,
  },
  thinkingBody: {
    marginLeft: 17, marginBottom: 8, paddingLeft: 8,
    borderLeft: `2px solid ${C.border2}`, opacity: 0.85,
    color: C.fg2, fontSize: 12, lineHeight: 1.55,
    whiteSpace: 'pre-wrap' as const, overflowWrap: 'anywhere' as const,
  },
  // Thinking block (single-agent and team-step alike). Carries the 17px indent
  // the body used to own, so the bottom fade anchors to the same left edge.
  // The fade is a soft gradient into the page background with a frosted
  // collapse pill on top, so a long block can be folded from the bottom
  // instead of scrolling back up to the collapse affordance.
  thinkingWrap: {
    position: 'relative' as const,
    marginLeft: 17, marginBottom: 8,
  },
  thinkingFade: {
    position: 'absolute', left: 0, right: 0, bottom: 0, height: 40,
    background: `linear-gradient(to bottom, transparent, ${C.bg})`,
    display: 'flex', alignItems: 'flex-end', justifyContent: 'center',
    paddingBottom: 6, pointerEvents: 'none' as const,
  },
  thinkingFadeBtn: {
    pointerEvents: 'auto' as const,
    appearance: 'none', background: 'rgba(128, 128, 128, 0.14)',
    backdropFilter: 'blur(4px)', border: `1px solid ${C.border2}`,
    color: C.fg2, fontSize: 12, padding: '3px 10px', borderRadius: 999,
    cursor: 'pointer',
  },
  // Reads as one quiet line of the transcript rather than a boxed callout: same
  // typography as the tool rows in `ToolCallList` (minimal), no fill, no border.
  liveActivity: {
    display: 'flex', alignItems: 'flex-start', gap: 6,
    padding: '2px 0', marginBottom: 6,
  },
  liveActivityMarker: {
    color: C.fg3, width: 12, height: 16, flexShrink: 0,
    display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
  },
  // Accent colour alone marks the running row. The pulse lives on the dot
  // (below), never on this wrapper: the wrapper also holds the disclosure
  // chevron, and a blinking control reads as a glitch rather than as progress.
  liveActivityMarkerActive: {
    color: C.accent, width: 12, height: 16, flexShrink: 0,
    display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
  },
  liveActivityChevron: {
    width: 12, height: 12, display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
    transformOrigin: 'center', transition: 'transform 0.15s ease',
  },
  liveActivityDot: { width: 5, height: 5, borderRadius: '50%', background: 'currentColor' },
  liveActivityDotActive: {
    width: 5, height: 5, borderRadius: '50%', background: 'currentColor',
    animation: 'codey-pulse 1.4s ease-in-out infinite',
  },
  liveActivityText: {
    color: C.fg2, fontSize: 12, fontFamily: 'Menlo, Monaco, "Courier New", monospace',
    overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
  },
  liveActivityDetail: {
    marginLeft: 18, marginTop: 4, marginBottom: 6,
    padding: 9, background: C.surface3,
    border: `1px solid ${C.border2}`, borderRadius: 8,
    maxHeight: 280, overflowY: 'auto',
  },
  slashMenu: {
    position: 'absolute' as const, bottom: '100%', left: 0, right: 0,
    maxHeight: 260, overflowY: 'auto' as const, zIndex: 100,
    background: C.surface2, border: `1px solid ${C.border2}`,
    borderRadius: 10, padding: 4, marginBottom: 4,
    boxShadow: '0 -4px 20px rgba(0,0,0,0.35)',
  },
  slashMenuItem: {
    display: 'flex', alignItems: 'center', gap: 10,
    padding: '6px 10px', borderRadius: 6, cursor: 'pointer',
    fontSize: 12,
  },
  slashMenuItemActive: {
    background: 'rgba(43,230,155,0.15)',
  },
  slashCmdName: {
    color: C.accent, fontWeight: 600, flexShrink: 0,
    fontFamily: 'SF Mono, Menlo, monospace', fontSize: 12,
  },
  slashCmdDesc: {
    color: C.fg3, overflow: 'hidden' as const,
    textOverflow: 'ellipsis', whiteSpace: 'nowrap' as const,
  },
}
