import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { chatTurnKey } from '../../../packages/core/src/chat-tasks'
import { C } from '../theme'
import { useChats } from '../hooks/useChats'
import type { Chat, ChatMessage } from '../types'
import { AgentSignInCard } from './AgentSignInCard'
import { FolderMissingCard } from './FolderMissingCard'
import { groupMessages } from './teamGroup'
import { Markdown } from './Markdown'
import { ShimmerStatus } from './ShimmerStatus'
import { TurnHeader } from './TurnHeader'
import { UIIcon } from './UIIcons'
import { composerPlaceholder } from './coreOfflineView'
import { getDraft, setDraft } from './chatDrafts'
import { BotInteractionCard } from './BotInteractionCard'
import { panel } from './panelAtoms'
import {
  branchMessages, canStartThread, threadInfos, threadTitleFor, threadViewKey,
  type ThreadInfo, type ThreadView,
} from './threadModel'

interface Props {
  /** The whole chat: every branch's messages. */
  chat: Chat
  /** The thread on screen; null shows the chat's list of threads. */
  view: ThreadView | null
  onViewChange: (view: ThreadView | null) => void
  /** Threads with a turn running. Each runs apart from the main chat and from the others. */
  runningThreads: ReadonlySet<string>
  /** What this thread's running turn is doing. */
  statusLabel: string
  /** The agent + model a thread runs on, for the optimistic reply and the footer. */
  identity: { agent?: ChatMessage['agent']; model?: string }
  workingDir?: string
  /** The workspace now points at `dir`. */
  onFolderChanged: (dir: string) => void
  /** Who a bot's reply is from: a thread can bring in bots and teams. */
  botIdentity: (message: ChatMessage, active: boolean) => { avatar: React.ReactNode; label: string }
  isGatewayRunning: boolean
  coreFailed: boolean
  /** The live tool line of a streaming reply; drawn by the chat so both columns match. */
  renderLiveActivity: (message: ChatMessage) => React.ReactNode
  /** This thread's pending permission request. */
  permissionCard?: React.ReactNode
  /** Scroll the main chat to the message this thread branched from. */
  onShowInChat: (messageId: string) => void
}

const fmtTime = (ts: number) =>
  new Date(ts).toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' })

const messagesLabel = (n: number) => (n === 1 ? '1 message' : `${n} messages`)

/** A reply quoted from the main chat is context, so it starts folded. */
const ANCHOR_FOLD_CHARS = 420

/**
 * A thread, beside the chat it branched from. The main conversation keeps
 * its column and its composer; this panel has its own transcript and its own
 * composer, so nothing typed here can land in the main chat by accident.
 */
export const ThreadPanel: React.FC<Props> = ({
  chat, view, onViewChange, runningThreads, statusLabel, identity, workingDir, onFolderChanged, botIdentity,
  isGatewayRunning, coreFailed, renderLiveActivity, permissionCard, onShowInChat,
}) => {
  const { state, sendMessage, createThread, renameThread, deleteThread, stopChat, removeQueuedMessage, resumeQueue, clearRestore } = useChats()
  const threads = useMemo(() => threadInfos(chat), [chat])
  const viewKey = threadViewKey(view)
  const threadId = view?.kind === 'thread' ? view.threadId : undefined
  const thread = threadId ? threads.find(t => t.id === threadId) : undefined
  const branch = useMemo(() => (view ? branchMessages(chat, view) : []), [chat, viewKey]) // eslint-disable-line react-hooks/exhaustive-deps
  const anchorId = view?.kind === 'draft' ? view.anchorMessageId : thread?.anchorMessageId
  const anchor = branch.find(m => m.id === anchorId)
  // As in the main chat, a team member shows up once it has its turn.
  const replies = useMemo(() => groupMessages(branch.filter(m => m.id !== anchorId)).map(item => item.message), [branch, anchorId])
  const lastReply = replies[replies.length - 1]
  const running = !!threadId && runningThreads.has(threadId)
  // A thread has its own turn, queue and pause, kept under its own key.
  const lane = threadId ? chatTurnKey(chat.id, threadId) : undefined
  const queued = (lane && state.queuedMessages[lane]) || []
  const queuePaused = !!lane && !!state.pausedQueues[lane]
  const chatBusy = runningThreads.size > 0 || !!state.inFlight[chat.id]

  // One draft per thread, so a half-typed question survives a look at another.
  // Kept in the shared draft store: this panel is unmounted whenever another
  // tool is shown, the panel is closed, or the chat is switched.
  const draftKey = `${chat.id}#${viewKey}`
  const [, redraw] = useState(0)
  const input = getDraft(draftKey).text
  const setInput = (text: string) => { setDraft(draftKey, { text, attachments: [] }); redraw(n => n + 1) }
  const [creating, setCreating] = useState(false)
  const [error, setError] = useState('')
  const [anchorOpen, setAnchorOpen] = useState<Record<string, boolean>>({})
  const [picked, setPicked] = useState<string[]>([])
  const [hoveredId, setHoveredId] = useState<string | null>(null)
  const bodyRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLTextAreaElement>(null)
  const stickRef = useRef(true)
  const disabled = !isGatewayRunning || coreFailed
  const [renaming, setRenaming] = useState<string | null>(null)

  // A stopped turn hands its prompt back, so it can be edited and sent again.
  const restoreText = lane ? state.pendingRestores[lane] : undefined
  useEffect(() => {
    if (restoreText === undefined || !threadId) return
    const typed = getDraft(draftKey).text
    setInput(typed.trim() ? `${restoreText}\n\n${typed}` : restoreText)
    clearRestore(chat.id, threadId)
    inputRef.current?.focus()
  }, [restoreText]) // eslint-disable-line react-hooks/exhaustive-deps

  const saveName = async () => {
    const title = (renaming ?? '').trim()
    setRenaming(null)
    if (!threadId || !title || title === thread?.title) return
    try { await renameThread(chat.id, threadId, title) } catch (err) { setError((err as Error).message) }
  }
  const removeThread = async () => {
    if (!threadId || !thread) return
    if (!window.confirm(`Delete the thread "${thread.title}"? Its messages are deleted for good. The main chat stays as it is.`)) return
    try {
      await deleteThread(chat.id, threadId)
      setInput('')
      onViewChange(null)
    } catch (err) { setError((err as Error).message) }
  }

  // Opening a thread lands on its newest message with the composer ready.
  useLayoutEffect(() => {
    stickRef.current = true
    const body = bodyRef.current
    if (body) body.scrollTop = body.scrollHeight
    setError('')
    setPicked([])
    setRenaming(null)
    if (view) inputRef.current?.focus()
  }, [viewKey]) // eslint-disable-line react-hooks/exhaustive-deps
  // New messages and streaming growth follow the bottom, unless the reader scrolled up.
  useLayoutEffect(() => {
    const body = bodyRef.current
    if (body && stickRef.current) body.scrollTop = body.scrollHeight
  }, [replies.length, lastReply?.content.length, statusLabel])
  useLayoutEffect(() => {
    const el = inputRef.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${Math.min(el.scrollHeight, 140)}px`
  }, [input, viewKey])

  const sendText = async (typed: string, fromComposer: boolean) => {
    const text = typed.trim()
    if (!text || !view || disabled || creating) return
    if (fromComposer) setInput('')
    setError('')
    stickRef.current = true
    try {
      // A thread exists from its first message on, named after that message.
      let id = threadId
      if (view.kind === 'draft') {
        setCreating(true)
        id = await createThread(chat.id, view.anchorMessageId, threadTitleFor(text))
        onViewChange({ kind: 'thread', threadId: id })
      }
      await sendMessage(chat.id, text, undefined, identity, { taskId: id! })
    } catch (err) {
      if (fromComposer) setInput(typed)
      setError((err as Error).message)
    } finally {
      setCreating(false)
    }
  }

  // The message that failed, sent again in this thread.
  const rerun = (userMessageId: string) => {
    const original = chat.messages.find(m => m.id === userMessageId)
    if (!original || !threadId) return
    sendMessage(chat.id, original.content, original.attachments, identity, { taskId: threadId })
      .catch(err => setError((err as Error).message))
  }

  if (!view) {
    return (
      <ThreadList
        threads={threads}
        runningThreads={runningThreads}
        onOpen={id => onViewChange({ kind: 'thread', threadId: id })}
      />
    )
  }

  const anchorText = anchor?.content || anchor?.userQuestion?.question || ''
  const anchorLong = anchorText.length > ANCHOR_FOLD_CHARS || anchorText.split('\n').length > 8
  const anchorExpanded = !anchorLong || !!anchorOpen[viewKey]
  const canBranchAgain = !!anchor && view.kind === 'thread' && canStartThread(chat, anchor)
  const identityLabel = [identity.agent, identity.model].filter(Boolean).join(' · ')

  return (
    <div
      style={styles.root}
      aria-label="Thread"
      // Focusable, so Esc after a click on plain text still lands in here.
      tabIndex={-1}
      onKeyDown={event => {
        if (event.key !== 'Escape' || event.defaultPrevented || event.nativeEvent.isComposing) return
        // Esc in here is about this thread. Left alone, it would reach the
        // chat's own handler and stop the main chat's turn.
        event.preventDefault()
        if (running || (queued.length > 0 && !queuePaused)) stopChat(chat.id, threadId)
      }}
    >
      <div style={panel.header}>
        <BackToList onClick={() => onViewChange(null)} />
        <div style={styles.headerText}>
          {renaming !== null ? (
            <input
              autoFocus
              value={renaming}
              maxLength={120}
              aria-label="Thread name"
              style={styles.titleInput}
              onChange={event => setRenaming(event.target.value)}
              onBlur={() => { void saveName() }}
              onKeyDown={event => {
                event.stopPropagation()
                if (event.key === 'Enter') { event.preventDefault(); void saveName() }
                if (event.key === 'Escape') { event.preventDefault(); setRenaming(null) }
              }}
            />
          ) : (
            <div
              style={{ ...panel.title, cursor: thread ? 'text' : 'default' }}
              title={thread ? 'Click to rename' : 'New thread'}
              onClick={() => { if (thread) setRenaming(thread.title) }}
            >{thread?.title ?? 'New thread'}</div>
          )}
          <div style={panel.subtitle}>
            {thread ? messagesLabel(thread.messageCount) : 'Not started yet'}
            {' · the main chat does not see this'}
          </div>
        </div>
        {canBranchAgain && (
          <button
            style={panel.iconButton}
            onClick={() => onViewChange({ kind: 'draft', anchorMessageId: anchor!.id })}
            title="Start another thread from the same reply"
            aria-label="Start another thread from the same reply"
          ><UIIcon name="plus" size={15} /></button>
        )}
        {thread && (
          <button
            style={{ ...panel.iconButton, opacity: chatBusy ? 0.4 : 1, cursor: chatBusy ? 'default' : 'pointer' }}
            disabled={chatBusy}
            onClick={() => { void removeThread() }}
            title={chatBusy ? 'Wait until this chat is done working' : 'Delete this thread'}
            aria-label="Delete this thread"
          ><UIIcon name="trash" size={14} /></button>
        )}
      </div>

      <div
        ref={bodyRef}
        // Takes the focus of a click on its text, so the keys scroll it.
        tabIndex={-1}
        style={styles.body}
        onScroll={event => {
          const el = event.currentTarget
          stickRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 24
        }}
      >
        {anchor && (
          <div style={styles.anchorCard}>
            <div style={styles.anchorHead}>
              <span>From the main chat · {fmtTime(anchor.timestamp)}</span>
              <button style={styles.linkButton} onClick={() => onShowInChat(anchor.id)}>Show in chat</button>
            </div>
            <div style={anchorExpanded ? undefined : styles.anchorClamp}>
              <Markdown variant="assistant">{anchorText}</Markdown>
            </div>
            {anchorLong && (
              <button
                style={{ ...styles.linkButton, marginTop: 6 }}
                onClick={() => setAnchorOpen(prev => ({ ...prev, [viewKey]: !anchorExpanded }))}
              >{anchorExpanded ? 'Show less' : 'Show more'}</button>
            )}
          </div>
        )}
        {replies.length === 0 && (
          <div style={styles.empty}>
            Ask anything about the reply above. Codey sees the chat up to that reply, and what you say here stays here.
          </div>
        )}

        {replies.map(msg => {
          const isUser = msg.role === 'user'
          const isLast = msg === lastReply
          const isBot = !isUser && !!msg.bot && !msg.builtinMember && !msg.teamFinal
          // Several members of a team can be at work at once.
          const streaming = running && !isUser && (isBot && msg.teamTurnId ? msg.botStatus === 'running' : isLast)
          const bot = isBot ? botIdentity(msg, streaming) : undefined
          const errorCard = !!msg.authRequired || !!msg.folderMissing
          const answerable = !isUser && isLast && !running
          return (
            <div
              key={msg.id}
              onMouseEnter={() => setHoveredId(msg.id)}
              onMouseLeave={() => setHoveredId(id => (id === msg.id ? null : id))}
              style={{ display: 'flex', flexDirection: 'column', alignItems: isUser ? 'flex-end' : 'stretch', marginBottom: isUser ? 6 : 16, opacity: msg.undone ? 0.5 : 1 }}
            >
              {isUser ? (
                <div style={styles.userBubble}><Markdown variant="user">{msg.content}</Markdown></div>
              ) : (
                <div style={styles.reply}>
                  <TurnHeader
                    msg={msg}
                    hasThinking={false}
                    expanded={false}
                    onToggle={() => {}}
                    turnComplete={!streaming}
                    messageHovered={hoveredId === msg.id}
                    leftAvatar={bot?.avatar}
                    leftLabel={bot && <strong>{bot.label}</strong>}
                  />
                  {streaming && renderLiveActivity(msg)}
                  {!errorCard && (msg.content || msg.userQuestion?.question) && (
                    <Markdown variant="assistant">{msg.content || msg.userQuestion!.question}</Markdown>
                  )}
                  {msg.botFailureReason && msg.botFailureReason !== msg.content && <div role="alert" style={{ color: C.red }}>{msg.botFailureReason}</div>}
                </div>
              )}
              {msg.folderMissing && !msg.authRequired && (
                <FolderMissingCard
                  workspaceName={chat.workspaceName}
                  message={msg}
                  messages={replies}
                  busy={running || disabled}
                  onRerun={rerun}
                  onFolderChanged={onFolderChanged}
                />
              )}
              {msg.authRequired && (
                <AgentSignInCard
                  chatId={chat.id}
                  cwd={workingDir}
                  message={msg}
                  messages={replies}
                  busy={running || disabled}
                  onRerun={rerun}
                />
              )}
              {answerable && msg.userQuestion && msg.userQuestion.options.length > 0 && (
                <div style={styles.choices}>
                  {msg.userQuestion.options.map((option, i) => {
                    const multi = !!msg.userQuestion!.multiSelect
                    const on = picked.includes(option.label)
                    return (
                      <button
                        key={i}
                        disabled={disabled}
                        style={{ ...styles.choice, ...(on ? styles.choicePicked : null) }}
                        onClick={() => {
                          if (!multi) { void sendText(option.label, false); return }
                          setPicked(prev => (on ? prev.filter(l => l !== option.label) : [...prev, option.label]))
                        }}
                      >
                        <span style={{ fontWeight: 500 }}>{multi ? `${on ? '☑' : '☐'} ` : ''}{option.label}</span>
                        {option.description && <span style={styles.choiceDesc}>{option.description}</span>}
                      </button>
                    )
                  })}
                  {msg.userQuestion.multiSelect && (
                    <button
                      disabled={disabled || picked.length === 0}
                      style={{ ...styles.choiceSubmit, opacity: picked.length ? 1 : 0.5 }}
                      onClick={() => { const answer = picked.join(', '); setPicked([]); void sendText(answer, false) }}
                    >Submit{picked.length ? ` (${picked.length})` : ''}</button>
                  )}
                </div>
              )}
              {answerable && !msg.userQuestion && !!msg.choices?.length && (
                <div style={styles.choices}>
                  {msg.choices.map((label, i) => (
                    <button key={i} disabled={disabled} style={styles.choice} onClick={() => { void sendText(label, false) }}>{label}</button>
                  ))}
                </div>
              )}
              {msg.botInteraction && <BotInteractionCard chatId={chat.id} message={msg} />}
              {isLast && !isUser && permissionCard}
              {!streaming && <div style={{ ...styles.time, textAlign: isUser ? 'right' : 'left' }}>{fmtTime(msg.timestamp)}{msg.undone ? ' · Undone from the main chat' : ''}</div>}
            </div>
          )
        })}
        {running && statusLabel && (
          <div style={styles.status}><ShimmerStatus label={statusLabel} /></div>
        )}
      </div>

      <div style={styles.footer}>
        {queuePaused && (
          <div style={styles.note}>
            <span>Paused. These wait until you resume or send something new.</span>
            <button style={styles.linkButton} onClick={() => resumeQueue(chat.id, threadId)}>Resume</button>
          </div>
        )}
        {queued.map(message => (
          <div key={message.id} style={styles.queued}>
            <span style={styles.queuedText}>{message.text}</span>
            <button
              style={styles.iconButton}
              onClick={() => removeQueuedMessage(chat.id, message.id, threadId)}
              title="Remove from queue"
              aria-label="Remove from queue"
            ><UIIcon name="close" size={12} /></button>
          </div>
        ))}
        {error && <div role="alert" style={styles.error}>{error}</div>}
        <div style={styles.composer}>
          <textarea
            ref={inputRef}
            value={input}
            rows={1}
            disabled={disabled}
            placeholder={composerPlaceholder({ coreFailed, isGatewayRunning, isSending: running, inThread: true })}
            onChange={event => setInput(event.target.value)}
            onKeyDown={event => {
              if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
                event.preventDefault()
                void sendText(input, true)
              }
            }}
            style={styles.textarea}
          />
          {running ? (
            <button style={{ ...styles.send, background: C.red }} onClick={() => stopChat(chat.id, threadId)} title="Stop this thread (Esc)" aria-label="Stop this thread">
              <svg width={11} height={11} viewBox="0 0 24 24" fill={C.onAccent}><rect x="4" y="4" width="16" height="16" rx="2" /></svg>
            </button>
          ) : (
            <button
              style={{ ...styles.send, background: C.accent, opacity: input.trim() && !disabled ? 1 : 0.45 }}
              disabled={!input.trim() || disabled || creating}
              onClick={() => { void sendText(input, true) }}
              title="Send in this thread"
              aria-label="Send in this thread"
            >
              <svg width={13} height={13} viewBox="0 0 24 24" fill="none" stroke={C.onAccent} strokeWidth={1.9} strokeLinecap="round" strokeLinejoin="round">
                <path d="M22 2L11 13M22 2L15 22 11 13 2 9l20-7z" />
              </svg>
            </button>
          )}
        </div>
        {identityLabel && <div style={styles.identity} title="Change it in Settings, under Threads">Runs on {identityLabel}</div>}
      </div>
    </div>
  )
}

/** Back from one thread to the list of them. */
const BackToList: React.FC<{ onClick: () => void }> = ({ onClick }) => (
  <button style={panel.iconButton} onClick={onClick} title="All threads" aria-label="All threads">
    <span style={{ display: 'inline-flex', transform: 'rotate(180deg)' }}><UIIcon name="chevron" size={15} /></span>
  </button>
)

/** The chat's threads, newest activity first. */
const ThreadList: React.FC<{
  threads: ThreadInfo[]
  runningThreads: ReadonlySet<string>
  onOpen: (threadId: string) => void
}> = ({ threads, runningThreads, onOpen }) => {
  const ordered = [...threads].sort((a, b) => (b.lastReplyAt ?? 0) - (a.lastReplyAt ?? 0))
  const row = (key: string, title: string, meta: string, running: boolean, onClick: () => void) => (
    <button key={key} style={styles.listRow} onClick={onClick}>
      <span style={styles.listTitle}>
        <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{title}</span>
        {running && <span style={styles.dot} aria-label="Working" />}
      </span>
      <span style={styles.listMeta}>{meta}</span>
    </button>
  )
  return (
    <div style={panel.page} aria-label="Threads">
      {ordered.map(thread => row(
        thread.id, thread.title,
        `${messagesLabel(thread.messageCount)}${thread.lastReply ? ` · ${thread.lastReply}` : ''}`,
        runningThreads.has(thread.id), () => onOpen(thread.id),
      ))}
      {ordered.length === 0 && (
        <div style={panel.empty}>
          Double-click a reply in the chat to start a thread about it. The main chat does not see what is said there.
        </div>
      )}
    </div>
  )
}

const styles: Record<string, React.CSSProperties> = {
  root: { outline: 'none', flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column', background: C.surface },
  headerText: { flex: 1, minWidth: 0 },
  titleInput: {
    width: '100%', boxSizing: 'border-box', height: 22, padding: '0 6px', borderRadius: 5,
    border: `1px solid ${C.accent}`, outline: 'none', background: C.surface2, color: C.fg,
    fontSize: 13, fontWeight: 600, fontFamily: 'inherit',
  },
  body: { outline: 'none', flex: 1, minHeight: 0, overflowY: 'auto', padding: '12px 14px 8px' },
  anchorCard: {
    marginBottom: 14, paddingLeft: 10, borderLeft: `2px solid ${C.border2}`,
    color: C.fg2, fontSize: 13, lineHeight: 1.5, overflowWrap: 'anywhere',
  },
  anchorHead: {
    display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8,
    color: C.fg3, fontSize: 11, marginBottom: 4,
  },
  anchorClamp: {
    maxHeight: 132, overflow: 'hidden',
    maskImage: 'linear-gradient(to bottom, #000 62%, transparent)',
    WebkitMaskImage: 'linear-gradient(to bottom, #000 62%, transparent)',
  },
  linkButton: {
    border: 'none', background: 'transparent', padding: 0, color: C.accent,
    fontSize: 11, fontWeight: 600, cursor: 'pointer', flexShrink: 0,
  },
  empty: { color: C.fg3, fontSize: 12, lineHeight: 1.5, padding: '4px 2px 12px' },
  userBubble: {
    maxWidth: '88%', minWidth: 0, padding: '8px 12px', borderRadius: 12,
    background: C.userBg, color: C.onUser, fontSize: 13, lineHeight: 1.5,
    overflowWrap: 'anywhere', wordBreak: 'break-word',
  },
  reply: { minWidth: 0, color: C.fg, fontSize: 13, lineHeight: 1.55, overflowWrap: 'anywhere', wordBreak: 'break-word' },
  time: { color: C.fg3, fontSize: 10, marginTop: 4, alignSelf: 'stretch' },
  status: { color: C.fg3, fontSize: 12, marginBottom: 8 },
  choices: { display: 'flex', flexDirection: 'column', alignItems: 'stretch', gap: 6, marginTop: 8 },
  choice: {
    display: 'flex', flexDirection: 'column', gap: 2, textAlign: 'left', padding: '6px 10px', borderRadius: 6,
    border: `1px solid ${C.border2}`, background: C.surface3, color: C.fg, fontSize: 12, cursor: 'pointer',
  },
  choicePicked: { border: `1px solid ${C.accent}`, background: C.accentDim },
  choiceDesc: { color: C.fg2, fontSize: 11, lineHeight: 1.3 },
  choiceSubmit: {
    alignSelf: 'flex-start', padding: '5px 14px', borderRadius: 6, border: 'none',
    background: C.accent, color: C.onAccent, fontSize: 12, fontWeight: 600, cursor: 'pointer',
  },
  footer: { flexShrink: 0, padding: '8px 14px 10px', borderTop: `1px solid ${C.border}` },
  note: { display: 'flex', alignItems: 'center', gap: 6, color: C.fg3, fontSize: 11, marginBottom: 6 },
  dot: { width: 6, height: 6, borderRadius: 3, background: C.accent, flexShrink: 0, display: 'inline-block' },
  queued: {
    display: 'flex', alignItems: 'center', gap: 6, marginBottom: 6, padding: '4px 8px', borderRadius: 6,
    background: C.surface2, border: `1px dashed ${C.border2}`, color: C.fg2, fontSize: 12,
  },
  queuedText: { flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
  iconButton: {
    display: 'grid', placeItems: 'center', width: 18, height: 18, padding: 0, flexShrink: 0,
    border: 'none', borderRadius: 4, background: 'transparent', color: C.fg3, cursor: 'pointer',
  },
  error: { color: C.red, fontSize: 12, marginBottom: 6 },
  composer: {
    display: 'flex', alignItems: 'flex-end', gap: 8, padding: '6px 6px 6px 10px', borderRadius: 10,
    border: `1px solid ${C.border2}`, background: C.surface2,
  },
  textarea: {
    flex: 1, minWidth: 0, resize: 'none', border: 'none', outline: 'none', background: 'transparent',
    color: C.fg, fontSize: 13, lineHeight: 1.5, fontFamily: 'inherit', padding: '3px 0', maxHeight: 140,
  },
  send: {
    display: 'grid', placeItems: 'center', width: 26, height: 26, flexShrink: 0, padding: 0,
    border: 'none', borderRadius: 13, cursor: 'pointer',
  },
  identity: { color: C.fg3, fontSize: 10, marginTop: 5, paddingLeft: 2 },
  listRow: {
    display: 'flex', flexDirection: 'column', gap: 2, width: '100%', textAlign: 'left', padding: '10px 14px',
    border: 'none', borderBottom: `1px solid ${C.border}`, background: 'transparent', cursor: 'pointer',
  },
  listTitle: { display: 'flex', alignItems: 'center', gap: 6, minWidth: 0, color: C.fg, fontSize: 13, fontWeight: 600 },
  listMeta: { color: C.fg3, fontSize: 12, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
}
