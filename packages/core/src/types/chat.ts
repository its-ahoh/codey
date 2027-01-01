import { ChatRoute } from './route';
import { PendingTeamState } from './pending-team';
import type { CodingAgent, ThinkingEffort } from './index';
import type { BlackboardSnapshot } from '../team-blackboard';

/** The three CLIs report task lists in three shapes; the adapters normalize
 *  onto this one. codex has only a completed boolean, so it never produces
 *  'in_progress' — a list with no in-progress item means "not stated", not
 *  "nothing is running". */
export type ChecklistStatus = 'pending' | 'in_progress' | 'completed';

export interface ChecklistItem {
  text: string;
  status: ChecklistStatus;
  /** claude-code's present-tense phrasing of the same item ("Implementing the
   *  reducer"), written by the model for exactly this display. The other two
   *  agents supply only the imperative text. */
  activeForm?: string;
}

export interface FileAttachment {
  id: string;
  name: string;        // original filename
  path: string;        // absolute path on disk after save
  mimeType: string;    // e.g. "image/png", "text/typescript"
  size: number;        // bytes
}

export interface ToolCallEntry {
  id: string;
  type: 'tool_start' | 'tool_end' | 'info';
  tool?: string;
  message: string;
  input?: Record<string, unknown>;
  output?: string;
  /** The agent's own id for the call, on both its start and its end, so two
   *  calls of one tool running at once are told apart. Absent when the agent
   *  gives none. */
  callId?: string;
  /** Set on a tool_end whose call did not succeed. */
  failed?: boolean;
  /** Absolute paths a shell tool call wrote, sampled from the working tree.
   *  Only a shell `tool_end` carries this — a write that happens inside an
   *  interpreter is invisible in the command text itself. */
  writes?: string[];
  /** What this tool call changed in each file it wrote: the file before the
   *  call against the file after, as git saw it the moment the call ended.
   *  Recorded alongside `writes` so a turn's edits can be shown as that
   *  turn's, not folded into everything since the last commit. */
  writeDiffs?: WriteDiff[];
}

/** Undo point for one turn. Commit ids are hidden snapshots, not branch commits. */
export interface TurnCheckpoint {
  /** Snapshot of the folder right before the agent started. */
  before: string;
  /** HEAD when the turn started ('' when the repo had no commit). Undo is
   *  refused once HEAD has moved, so commits are never rewritten. */
  head: string;
  /** Set while this turn is undone. `safety` is the snapshot taken just
   *  before the undo; restoring it is Redo. */
  undone?: { at: number; safety: string };
}

/** One file's change from a single tool call. */
export interface WriteDiff {
  /** Absolute path. */
  path: string;
  added: number;
  removed: number;
  /** Unified diff of before against after. Absent when the file is binary or
   *  the patch was too large to keep (`truncated`). */
  patch?: string;
  /** Git blob id of the file after the call. The next write to this path
   *  diffs against it, so each call is charged only its own change. */
  blob: string;
  truncated?: boolean;
}

/** One path this turn wrote, rolled up across every tool call. Record-only
 *  for now: no restore UI. `before` is the content before the first touch;
 *  `after` is after the last. No `before` = touched, but the pre-turn content
 *  is not known for sure, so the path must not be restored. */
export interface TurnFileEntry {
  path: string;
  before?: string;
  after: string;
  /** File permissions at each end; null = there was no file. Absent on entries
   *  saved before this was recorded, where an empty blob stands for no file. */
  beforeMode?: number | null;
  afterMode?: number | null;
}

export interface TeamRunSummaryEntry {
  bot: string;
  step: number;
  text: string;
}

export interface TeamRunSummary {
  completed: TeamRunSummaryEntry[];
  failures: TeamRunSummaryEntry[];
  nextUserActions: TeamRunSummaryEntry[];
  finalizedAt: number;
}

export interface ConversationTask {
  id: string;
  title: string;
  /** Set on a thread: a side conversation branched from this message. A
   *  thread reads the chat up to and including it, then only its own
   *  messages; the chat it left never sees the thread. */
  anchorMessageId?: string;
  /** A team paused inside this thread. The main conversation's own paused
   *  team is `Chat.pendingTeam`. */
  pendingTeam?: PendingTeamState;
  createdAt: number;
  updatedAt: number;
  compaction?: ChatCompaction;
}

/** Stable IDs shared by an optimistic client turn and its persisted transcript. */
export interface ChatTurnMessageIds {
  userMessageId: string;
  assistantMessageId: string;
}

/** undefined selects automatically; null explicitly selects general conversation. */
export interface ChatTaskRoute {
  /** Answer one live parallel interaction without queueing another team turn. */
  interactionId?: string;
  taskId?: string | null;
  replyToMessageId?: string;
}

/** Snapshot of a memory actually included in this turn's prompt. */
export interface MemoryUsage {
  readOnly?: boolean;
  id: string;
  version: number;
  content: string;
  botName?: string;
  projectName?: string;
  audience: 'private' | 'project' | 'global';
  source: string;
}

export interface BotInteraction {
  id: string;
  bot: string;
  scope: 'bot' | 'team';
  answer?: string;
  question: string;
  choices?: string[];
  permissionTools?: string[];
  status: 'pending' | 'resolved' | 'cancelled';
}

export interface ChatMessage {
  botInteraction?: BotInteraction;
  memoryUsed?: MemoryUsage[];
  taskId?: string;
  replyToMessageId?: string;
  id: string;
  role: 'user' | 'assistant';
  content: string;
  timestamp: number;
  attachments?: FileAttachment[];
  toolCalls?: ToolCallEntry[];
  isComplete?: boolean;
  /** Total tokens for the assistant response, set when the turn completes. */
  tokens?: number;
  /** Wall-clock seconds the agent took to produce the response. */
  durationSec?: number;
  /** Agent/model that produced this assistant message. Stored per turn so
   * historical labels remain accurate after the chat configuration changes. */
  agent?: CodingAgent;
  model?: string;
  /**
   * Present when this turn was produced by a fallback agent after the primary
   * failed. Rendered as a warning affordance next to the turn's identity.
   * `from`/`to` are display labels like "claude-code(opus)"; `reason` is the
   * primary's failure text, shown on demand.
   */
  fallback?: { from: string; to: string; reason?: string; authRequired?: { agent: CodingAgent } };
  /**
   * The turn failed because this agent is signed out. The Mac app shows a
   * Sign in card on the message instead of the raw error.
   */
  authRequired?: { agent: CodingAgent };
  /**
   * The turn failed because the workspace's project folder no longer exists.
   * The Mac app shows a Choose folder card instead of the raw error.
   */
  folderMissing?: { workingDir: string };
  /**
   * The turn failed; `content` is what the user sees (partial reply and/or the
   * error). Kept out of agent context: resume checkpoint, history, catch-up.
   */
  failed?: boolean;
  /** Part of a turn the user undid. Shown dimmed, never agent context —
   *  like `failed` — and cleared again by Redo. */
  undone?: boolean;
  /** Which undo marked this message (that undo's `at`). Redo clears only
   *  its own messages; an older undo's turns inside the range stay undone. */
  undoneAt?: number;
  /** On a reply: Stop took its prompt back, so it answers no message here. */
  promptGone?: boolean;
  /** On a prompt in a worktree chat: another conversation's turn, stopped
   *  since, was at work when this one started. Its undo point holds half of
   *  that turn's changes. */
  startedBesideStopped?: boolean;
  /** Set when the agents' sessions were rewound past this undone message.
   *  Its undo is then final: it cannot be redone, and a later rewind must
   *  not count it again. */
  rewound?: boolean;
  /** Set on the user message once its turn ends: which CLI session ran it,
   *  and (Claude) the id of that session's last message after the turn.
   *  Undo uses it to rewind the agent's own conversation. */
  agentSession?: { agent: CodingAgent; sessionId: string; endId?: string };
  /** Extended-thinking for a single-agent assistant message (collapsed in UI). */
  thinking?: string;
  /** Per-team-step extended-thinking, keyed by step number. */
  thinkingByStep?: Record<number, string>;
  /** Groups the per-bot messages of one team run. Absent on single-agent
   *  turns and on legacy combined team turns (which use the parseTeamMessage
   *  fallback renderer). */
  teamTurnId?: string;
  /** Built-in identity, distinct from an editable bot named Advisor. */
  builtinMember?: 'aide' | 'advisor';
  /** Authoritative terminal message; never deduplicate by its prose. */
  teamFinal?: { source: 'aide' | 'advisor' | 'fallback'; reason: string; outcome?: 'completed' | 'partial' | 'failed' | 'stopped' | 'empty' };
  /** Team name for a bot message (for the group header). */
  teamName?: string;
  /** Dispatch mode of the owning team run. */
  teamMode?: 'sequential' | 'graph' | 'auto' | 'roundtable';
  /** 1-based step / run index of this bot within the team run. */
  step?: number;
  /** Bot name that produced this message. */
  bot?: string;
  /** Live status of this bot's run. */
  botStatus?: 'pending' | 'running' | 'done' | 'failed' | 'askedUser';
  /** Advisor's routing reason, shown as a caption on the bubble. */
  advisorReason?: string;
  /** Structured terminal error captured by the team orchestrator. */
  botFailureReason?: string;
  /** Structured user action captured when a bot pauses for input. */
  botNextUserAction?: { text: string; options?: string[] };
  /** A resolved pause marker; terminal but not itself a completed outcome. */
  botSummaryExcluded?: boolean;
  /** Gateway-authored terminal aggregate for this teamTurnId. */
  teamSummary?: TeamRunSummary;
  /** Latest shared blackboard snapshot after this bot completed a step. */
  teamBlackboard?: BlackboardSnapshot;
  /** Option labels when this assistant message ended in [ASK_USER:choice]. */
  choices?: string[];
  /**
   * Set on the user message that started a turn in an isolated-worktree chat:
   * hidden git snapshots of the chat's folder taken before and after the turn
   * (see gateway `turn-checkpoints.ts`), so the turn can be undone.
   */
  checkpoint?: TurnCheckpoint;
  /**
   * Paths this turn wrote, with before/after git blobs. Aggregated from tool
   * `writeDiffs` when the turn ends. Shared and worktree both record this;
   * it is the ledger for a future path-level undo, not a restore by itself.
   */
  turnFiles?: TurnFileEntry[];
  /**
   * Shared-checkout undo of the turns from this message on: the files it put
   * back, per path the earliest `before` and the latest `after`. Redo writes
   * the `after`s back. Worktree chats use `checkpoint.undone` instead.
   */
  filesUndone?: { at: number; files: TurnFileEntry[] };
  /** Structured question from AskUserQuestion tool call, with option descriptions. */
  userQuestion?: {
    question: string;
    options: Array<{ label: string; description?: string }>;
    /** When true, the question allows selecting multiple options at once. */
    multiSelect?: boolean;
  };
}

export type ChatSelection =
  | { type: 'none'; name?: string }
  | { type: 'bot'; name: string }
  /** `name` identifies which team to run. Optional only for backward compat with chats persisted before per-team selection landed; the UI always sets it. */
  | { type: 'team'; name?: string };

export type DiscussionStatus = 'running' | 'paused' | 'done' | 'terminated';
export type DiscussionTerminatedReason =
  | 'consensus'
  | 'drift'
  | 'timeout'
  | 'max_duration'
  | 'user_cancel'
  | 'advisor_error';

export interface DiscussionMeta {
  teamName: string;
  status: DiscussionStatus;
  startedAt: number;
  terminatedReason?: DiscussionTerminatedReason;
}

export interface Chat {
  /** Global Bot conversations are independent of project workspace navigation. */
  botChat?: { kind: 'direct' | 'group'; members: string[]; homeDir: string; sourceChatId?: string; handoffContext?: string; membershipRevision?: number; pendingMembers?: string[] };
  tasks?: ConversationTask[];
  id: string;
  title: string;
  titleIsManual?: boolean;
  workspaceName: string;
  /** 'automation' marks a hidden system chat owned by an automation; absent = normal user chat. */
  kind?: 'automation';
  selection: ChatSelection;
  messages: ChatMessage[];
  createdAt: number;
  updatedAt: number;
  /** Per-chat coding agent override. Falls back to gateway default when unset. */
  agent?: CodingAgent;
  /** Per-chat model override (model id from the global catalog). Falls back to the agent's default model when unset. */
  model?: string;
  /** Per-chat reasoning-effort override. Falls back to the agent's defaultEffort. */
  effort?: ThinkingEffort;
  /** Per-chat "solo advisor" backup toggle. When true and the chat is NOT a team,
   *  a stuck single agent (one that emits `[ASK_ADVISOR]: <reason>`) is escalated
   *  to the stronger advisor model for guidance, then re-run. Default off. */
  soloAdvisor?: boolean;
  /** Attached channel routes. Absent or empty means Mac-only. */
  routes?: ChatRoute[];
  /** Set while a /team run is paused waiting for the user to answer a bot's question. */
  pendingTeam?: PendingTeamState;
  /** Per-chat preference for the right-side context panel in codey-mac.
   *  undefined = user hasn't decided; auto-open logic applies on first tool call.
   *  true/false = explicit user choice; honored verbatim. */
  contextPanelOpen?: boolean;
  /** Per-chat working-directory override (absolute path). When set, the agent
   *  runs here instead of the workspace's workingDir — used to bind a chat to a
   *  git worktree. Cleared (deleted) to fall back to the workspace dir. */
  workingDirOverride?: string;
  /** Checkout currently used by this chat. Missing on legacy chats means the
   *  shared project checkout. */
  executionMode?: 'shared-checkout' | 'isolated-worktree';
  /** Set by an undo: before the next turn, rewind every agent session that
   *  ran an undone turn (from this user message on). Cleared by Redo, or
   *  once applied. Waiting until the next turn keeps Redo free. */
  pendingRewind?: { fromMessageId: string };
  /** Files a stopped turn wrote. A stop drops the user message, so its ledger
   *  waits here and is folded into the next turn's `turnFiles` — that turn's
   *  undo then also takes back what the stopped attempt changed. */
  strayTurnFiles?: TurnFileEntry[];
  /** Stable filesystem environment owned by an isolated chat. The branch is
   *  deliberately not persisted: it is live Git state managed by the agent. */
  chatWorkspace?: {
    /** User-chosen, filesystem-safe name for this chat's worktree. */
    name?: string;
    repositoryRoot: string;
    worktreePath: string;
    workingDir: string;
    baseCommit: string;
    /** New worktrees snapshot project memory before the first agent run. */
    memoryInheritance?: 'pending' | 'complete';
    createdAt: number;
  };
  /** Pull request delivery state associated with this chat's current branch. */
  pullRequest?: {
    url: string;
    number?: number;
    state: 'pr-open' | 'merged' | 'merged-with-changes' | 'closed-unmerged';
    headBranch?: string;
    baseBranch?: string;
    headCommit?: string;
    mergedAt?: number;
    lastCheckedAt: number;
  };
  /** Last unanswered choice question in a non-team chat. Cleared on next user message. */
  lastAskedOptions?: { messageId: string; options: string[] };
  /** Set when the skill distiller has proposed a new skill and is waiting for
   *  the user's "yes" / "no" / "rename <name>" reply. Cleared on any resolution. */
  /** Mirrors DistillResult (skill-crystallizer). Inlined rather than imported
   *  so this type module stays dependency-free; `parameters`/`inducedFrom` are
   *  present only when the suggestion came from an induced template. */
  pendingSkillSuggestion?: {
    name: string;
    description: string;
    whenToUse: string;
    steps: string;
    parameters?: {
      name: string;
      /** Mirrors ArgShape['kind'] — kept literal so a drift shows up as a type
       *  error at the store.add call site rather than silently widening. */
      kind: 'url' | 'path' | 'enum' | 'text' | 'number' | 'bool' | 'other';
      ext?: string;
    }[];
    inducedFrom?: string[];
  };
  /** Warm CLI sessions retained independently for each agent. `model` records
   *  the most recently used model but is not part of the session identity. */
  sessionAnchors?: Array<{
    agent: CodingAgent;
    model?: string;
    sessionId: string;
    /** Task, Bot profile, and execution directory identity. */
    scopeKey?: string;
    /** Last Codey transcript message already visible inside this CLI session. */
    syncedThroughMessageId?: string;
    /** Claude: resume the session at this message id on the next turn,
     *  dropping what came after it (set by a rewind). */
    resumeAt?: string;
    /** Start time of the newest turn this session ran that no message
     *  records (stopped or failed). Turns after it cannot be counted. */
    strayAt?: number;
  }>;
  /** Legacy single-anchor field. Read for migration, never written by new code. */
  sessionAnchor?: {
    agent: CodingAgent;
    model?: string;
    sessionId: string;
    /** Task, Bot profile, and execution directory identity. */
    scopeKey?: string;
    syncedThroughMessageId?: string;
    resumeAt?: string;
    /** Start time of the newest turn this session ran that no message
     *  records (stopped or failed). Turns after it cannot be counted. */
    strayAt?: number;
  };
  /**
   * Rolling LLM-generated summary of older messages. When set, the bootstrap
   * prompt prepends `summary` and only renders the transcript tail starting at
   * `summarizedUpTo`. Produced asynchronously by the Aide after appendMessage
   * crosses a threshold; never blocks a user-visible turn.
   */
  compaction?: ChatCompaction;
  /** On-demand Task HUD summary. Generated by the Aide when the panel opens
   *  and the cached value is stale; never bumps Chat.updatedAt (see
   *  ChatManager.setTaskBrief) so staleness can compare updatedAt vs generatedAt. */
  taskBrief?: TaskBrief;
  /** The agent's own task list for the current turn, as last reported. Unlike
   *  taskBrief this is not inferred by an LLM — the agent stated it — so the
   *  status panel prefers it for progress. Cleared when a new turn starts. */
  checklist?: ChecklistItem[];
  /** Set when this chat is hosting a parallel-team (roundtable) discussion. */
  discussion?: DiscussionMeta;
}

export interface ChatCompaction {
  /** Summary text covering messages[0 .. summarizedUpTo - 1]. */
  summary: string;
  /** Exclusive end index — everything strictly before this is folded into `summary`. */
  summarizedUpTo: number;
  /** Model id used to produce the summary (for telemetry / future invalidation). */
  model: string;
  updatedAt: number;
}

export type TaskStatus = 'working' | 'waiting' | 'blocked' | 'done';

export type TaskEventKind = 'progress' | 'action' | 'decision' | 'dropped';

export interface TaskEvent {
  /** progress = a step forward, action = a concrete action taken,
   *  decision = a choice made (with rationale in `why`), dropped = an abandoned path. */
  kind: TaskEventKind;
  /** Headline, one line. */
  text: string;
  /** One-line rationale (decisions especially). */
  why?: string;
  /** Epoch ms if derivable. */
  when?: number;
  /** Sub-bullets — populated only for the newest entry (the resume view). */
  detail?: string[];
}

export interface TaskBrief {
  /** One-line task goal. */
  goal: string;
  state: {
    /** 0–100, best-effort. */
    progress: number;
    /** e.g. "step 3 / 5" or a phase name. */
    stepLabel?: string;
    status: TaskStatus;
  };
  nextAction?: {
    text: string;
    detail?: string;
    /** Which assistant message raised it (anchor for scroll/focus). */
    messageId?: string;
  };
  /** Reverse-chronological, newest first. */
  timeline: TaskEvent[];
  /** When the Aide produced this (epoch ms). */
  generatedAt: number;
  /** Exact source fingerprint used to validate the persisted overview cache. */
  inputKey?: string;
  /** Terminal team turn summarized by the same Aide call, when applicable. */
  teamTurnId?: string;
}
