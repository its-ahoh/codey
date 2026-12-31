import { canUseAideForFirstRoute, routeAutomaticFirst } from './automatic-first-route';
import { TaskBriefCache } from './task-brief-cache';
import { botOutputStream } from './bot-output';
import { teamInteractionResponse } from './team-interaction';
import { inheritWorktreeMemory } from './worktree-memory';
import { CoMemoClient, type AgentRunLeaseProvider } from '@codey/core';
import { AsyncLocalStorage } from 'node:async_hooks';
import { chatTaskForMessage } from './automatic-chat-task';
import { chatTaskContext, quickQuestionContext, hasPlainTasks, chatSessionScope, chatUsesSessionScope, isThreadTask, chatTurnKey, isTurnOfChat, mainConversation, modelFitsApiType, pausedTeamOf, threadExecution, threadOfRoute, revertCodexTurns, forkOpenCodeSession, forkPiSession, type ChatTaskRoute, type ChatTurnMessageIds } from '@codey/core';
import { publishTeamFinal, composeTeamFinal, planTeamFooter, isSoloRun, parseTeamResultLines, teamStepRecords, TeamStepRecord } from './team-finalizer';
import * as path from 'path';
import * as fs from 'fs';
import * as os from 'os';
import { writeTranscriptSlice, TranscriptSlice, AgentRequest, AgentResponse, AideOptions, ChannelKind, Chat, ChatCompaction, ChatRoute, FallbackEntry, GatewayConfig, GatewayResponse, UserMessage, CodingAgent, ModelConfig, ChannelType, ChannelConfig, ChatMessage, ToolCallEntry, runAdvisor, summarizeChatMessages, generateChatTitle, generateTaskBrief, generateAideTurnDigest, runAide, TaskBrief, AdvisorTurn, AdvisorHistoryEntry, parseAskUser, parseAsk, parseBotMentions, PendingTeamState, discussionDir, discussionChatId, controlPath, summaryPath, topicPath, opinionPath, initDiscussionDir, TeamBlackboard, BlackboardSnapshot, BotAnchor, parseAskAdvisor, stripAskAdvisor, buildSoloAdvisorPrompt, buildSoloAdvisorFollowupPrompt, SoloAdvisorInput, SoloAdvisorFollowupInput, TeamGraph, validateGraph, startRun, advance, resolveEdge, outgoingEdges, eligibleEdges, runJudge, JudgeInput, JudgeDecision, TeamGraphEdge, GraphRunState, SkillEntry, SkillStore, RunTrace, DistillDeps, DistillResult, applySkill, playbookSkillName, playbookNameTaken, writePlaybookSkill, removePlaybookSkill, absorbPlaybookEdit, reconcilePlaybookSkills, playbookSkillsUsed, PlaybookHome, distillCandidate, evolveSkill, isLowSignalTrace, stepsFrom, clusterProcedures, induceTemplate, nameTemplate, ClusterReport, ProcedureCluster, hasProcedureData, RECENT_TRACES_MAX, Automation, AutomationRun, AutomationEvent, AutomationCheck, renderBrief, automationChatTurn, classifyDryRun, DryRunVerdict, parseVoiceCommand, VoiceCommand, pickVoiceAck, needsDigest, buildSpeechDigestPrompt, stripForSpeech, needsPolish, buildVoicePolishPrompt, sanitizePolished, DEFAULT_POLISH_TIMEOUT_MS, splitIntoSentences, SentenceAccumulator, ConversationDigestCache, VoiceConverseEvent, buildTeamFastPathPrompt, parseTeamFastPathDecision, TeamFastPathDecision, finalizeTeamRunSummary, TeamRunSummary, ThinkingEffort, DEFAULT_THINKING_EFFORT, ApiType, DEDICATED_API_TYPES, AGENT_API_TYPE, CLI_DEFAULT_MODEL, cliDefaultModelConfig, isCliDefaultModelConfig, unwiredAllProtocols } from '@codey/core';
import { randomUUID, createHash } from 'crypto';
import { AutomationStore } from './automations/store';
import { AutomationEngine, TargetResult } from './automations/engine';
import { AgentCronScheduler } from './automations/scheduler';
import { AutomationChatManager, ChatStep } from './automations/chat';
import { DryRunManager } from './automations/dry-run';
import { needsRecheck, verdictToCheck } from './automations/check';
import { detectParked, ParkedInfo } from './automations/parked';
import { closeSandbox, openSandbox, sandboxLogLine, SandboxOps } from './automations/sandbox';
import { formatRunSummary } from './automations/report';
import { formatRunLogEvent } from './automations/run-log';
import { ConfigManager, ResolvedVoiceTtsSettings } from './config';
import { TelegramHandler, DiscordHandler, IMessageHandler, VoiceChannelHandler, ChannelHandler } from './channels';
import { synthesizeSpeech } from './voice-tts';
import { runTextCompletion, streamTextCompletion, canRunDirectly } from './text-completion';
import { AgentFactory, authRequiredHint, isThinkingEffort } from '@codey/core';
import { pruneCodeyTmp, appendUsage, pruneUsage, usageRecordFrom } from '@codey/core';
import { Logger } from './logger';
import { ContextManager, ContextWindow } from '@codey/core';
import { WorkspaceManager, TeamConfigRaw, TeamConfig, DEFAULT_ROUNDTABLE_SETTINGS, normalizeDispatchMode } from '@codey/core';
import { BotManager } from '@codey/core';
import { ChatManager, CreateChatInput } from './chats';
import { chatWorktreeParent, discardDisposableWorktree, discoverChatWorktree, ensureWorktreeContainer, isGitWorkspace, provisionChatWorktree, removeCleanChatWorktree, resolveRegisteredWorktreeBinding, sharedCheckoutInstruction, workspaceHasUncommittedChanges } from './chat-worktree';
import { resolveEffort } from './effort-resolve';
import { PairingStore, ChannelBinding } from './pairings';
import { summarizePriorHistory } from './summary';
import { chatStreamEventForStatus, toolCallFacts, isPersistableToolCall } from './chat-status-events';
import { ShellWriteTracker, isShellTool, shellCommandText, defaultGitRunner, defaultStatRunner, isFileChangeTool, fileChangePaths, PendingEditPaths } from './shell-write-tracker';
import { WriteDiffRecorder, priorBlobs, mergeTurnFiles } from './write-diff-recorder';
import { applyFileRestore, combineTurnFiles, pinTurnFiles, planBlocker, planFileRestore, repoRootOf, turnFilesRef, unpinTurnFiles } from './turn-files-undo';
import { CHAT_CONTEXT_WINDOW, buildChatPrompt, buildChatBootstrapPrompt, buildChatResumePrompt, buildChatCatchupPrompt, buildQuickQuestionPrompt, assistantPrefixForSelection, RunSemaphore, ChatStreamSink, ChatStreamEvent, READ_ONLY_TOOLS, QQStreamEvent, QQHistoryEntry, SOLO_ADVISOR_INSTRUCTION } from './chat-runner';
import { TurnQueue, QueuedMessage, Surface } from './turn-queue';
import { renderQuestion, renderCancelNotice, stripAskMarker } from './team-pause';
import { resolveChoiceDigit } from './digit-mapping';
import { ParallelTeamRunner, ParallelFinalEvent } from './parallel-team';
import { ChannelEmitter, ChatEmitter, TeamEmitter, BotRunResult } from './team-emitter';
import { BotMessageEmitter } from './bot-message-emitter';
import { captureCheckpoint, commitExists, countChangedFiles, currentHead, deleteChatRefs, MAX_TURNS_PER_CHAT, pruneUndoRefs, restoreCheckpoint, turnRef, undoRef } from './turn-checkpoints';
import { extractOutputImages, labelOutputImages, mediaOutputInstruction, type FileAttachment } from '@codey/core';
import { channelMessageLimit, deliverMediaExtras } from './channel-delivery';

interface ParsedCommand {
  command: string;
  args: string[];
  agent?: CodingAgent;
  model?: ModelConfig;
  prompt: string;
}

interface DirectoryResolveResult {
  success: boolean;
  directory?: string;
  workspace?: string;
  isWorkspaceName?: boolean;
}

/** Max advisor escalation rounds per single-agent turn (solo advisor). */
const SOLO_ADVISOR_MAX_ROUNDS = 2;
/** Told to both sides when a thread and the main conversation share a folder. */
const SHARED_FOLDER_NOTE = '[Another conversation of this chat may be working in the same folder at the same time. Leave changes you did not make alone: do not undo, overwrite or clean them up.]\n';

/** A failed run may be retried this many times before fallback routing starts. */
export const MAX_NETWORK_RETRIES = 5;

/** A timeout continuation gets one fresh execution window, not an endless loop. */
export const MAX_TIMEOUT_RESUMES = 1;

const TIMEOUT_RESUME_PROMPT = `Continue the task from where you left off. The previous turn was stopped by Codey after it went silent for too long. Inspect the current state, complete only the remaining work, verify the result, and report the final outcome.`;

/** Codey's adapter idle limit (the CLI went silent for the whole window), as
 *  distinct from a provider/network timeout. The older fixed-limit wording is
 *  still recognised. */
export function isOwnTimeoutFailure(response: AgentResponse): boolean {
  if (response.success) return false;
  return [response.error, response.output].some(value =>
    /^(?:timeout after|no output for) \d+(?:\.\d+)? minutes?$/i.test(value?.trim() ?? ''),
  );
}

/** Keep retries narrow: agent/config/permission failures must not be repeated. */
export function isRetryableNetworkFailure(response: AgentResponse): boolean {
  if (response.success || isOwnTimeoutFailure(response)) return false;
  const text = `${response.error ?? ''}\n${response.output ?? ''}`.toLowerCase();
  return /(?:\btimeout\b|timed out|deadline exceeded|etimedout|econnreset|econnrefused|enotfound|eai_again|socket hang up|fetch failed|network (?:error|unavailable)|connection (?:closed|lost|reset|refused|error)|temporarily unavailable|service unavailable|gateway timeout|\b(?:408|429|500|502|503|504)\b)/i.test(text);
}

/** Only discard a persisted anchor when the CLI explicitly says the session
 *  cannot be found. Other resume failures (including execution timeouts) must
 *  surface as-is so the outer bootstrap path cannot grant another retry
 *  window or repeat work that may already have completed. */
export function isMissingSessionFailure(response: AgentResponse): boolean {
  if (response.success) return false;
  const text = `${response.error ?? ''}\n${response.output ?? ''}`;
  return /(?:\bno conversation found with session id\b|\b(?:conversation|session)(?: id)?(?:\s+["']?[\w-]+["']?)?\s+(?:was )?(?:not found|does not exist)\b|\b(?:could not|unable to|failed to) (?:find|load|resume) (?:the )?(?:conversation|session)\b)/i.test(text);
}

export interface AgentRetryPlan {
  retry: boolean;
  request: AgentRequest;
  resumedAfterTimeout: boolean;
}

/** Decide whether and how to retry without ever re-pinning an opened session. */
export function planAgentRetry(
  request: AgentRequest,
  response: AgentResponse,
  timeoutResumes: number,
): AgentRetryPlan {
  if (isOwnTimeoutFailure(response)) {
    const sessionId = response.startedSessionId;
    if (request.agent !== 'claude-code' || !sessionId || timeoutResumes >= MAX_TIMEOUT_RESUMES) {
      return { retry: false, request, resumedAfterTimeout: false };
    }
    return {
      retry: true,
      request: {
        ...request,
        prompt: TIMEOUT_RESUME_PROMPT,
        resumeSessionId: sessionId,
        newSessionId: undefined,
      },
      resumedAfterTimeout: true,
    };
  }

  if (!isRetryableNetworkFailure(response)) {
    return { retry: false, request, resumedAfterTimeout: false };
  }

  // Once Claude has announced the session, --session-id can never be used for
  // it again. Continue it with --resume even when the first failure was a
  // transient provider/network error.
  if (request.agent === 'claude-code' && response.startedSessionId) {
    return {
      retry: true,
      request: {
        ...request,
        resumeSessionId: response.startedSessionId,
        newSessionId: undefined,
      },
      resumedAfterTimeout: false,
    };
  }

  return { retry: true, request, resumedAfterTimeout: false };
}

/** Keep session state within an agent, but never carry it across agents. */
export function rebaseForFallbackAgent(
  request: AgentRequest,
  fromAgent: CodingAgent,
  toAgent: CodingAgent,
  response: AgentResponse,
): AgentRequest {
  if (fromAgent === toAgent) {
    const resumeSessionId = response.startedSessionId ?? request.resumeSessionId;
    return {
      ...request,
      agent: toAgent,
      prompt: resumeSessionId && isOwnTimeoutFailure(response) ? TIMEOUT_RESUME_PROMPT : request.prompt,
      resumeSessionId,
      newSessionId: resumeSessionId ? undefined : request.newSessionId,
    };
  }

  return {
    ...request,
    agent: toAgent,
    resumeSessionId: undefined,
    // A different Claude agent needs an independent pre-allocated id.
    newSessionId: toAgent === 'claude-code' ? randomUUID() : undefined,
  };
}

/** Longest primary-failure text carried into fallback metadata. The full text
 *  stays in the gateway log; this only has to explain the fallback in a popup. */
const FALLBACK_REASON_MAX = 400;

/** Is a process with this pid running? (EPERM: yes, but not ours to signal.) */
function pidAlive(pid: number): boolean {
  try { process.kill(pid, 0); return true; } catch (err) {
    return err instanceof Error && 'code' in err && err.code === 'EPERM';
  }
}

/** Shown instead of running a turn when the user has not picked an agent yet. */
export const NO_AGENT_MESSAGE = 'No coding agent is set up yet. Pick one in Codey Settings → Agents, then try again.';

/** One-line-ish explanation of why a run failed, for the fallback badge.
 *  Prefers `error` (the adapter's own diagnosis) over raw `output`. */
export function summarizeFailure(response: AgentResponse): string | undefined {
  const raw = (response.error ?? response.output ?? '').trim();
  if (!raw) return undefined;
  return raw.length > FALLBACK_REASON_MAX ? `${raw.slice(0, FALLBACK_REASON_MAX).trimEnd()}…` : raw;
}

/** The adapter's own error for a failed turn, without a leading "Error:"
 *  (CLIs often write one) and truncated like a fallback reason. */
export function failedTurnReason(response: AgentResponse | undefined): string | undefined {
  const raw = response?.error?.trim().replace(/^error:\s*/i, '');
  if (!raw) return undefined;
  return raw.length > FALLBACK_REASON_MAX ? `${raw.slice(0, FALLBACK_REASON_MAX).trimEnd()}…` : raw;
}

/** The model name a reply is labelled with. "default" when the agent ran on
 *  its CLI's own default: no model, or one a dedicated agent (Cursor, Grok)
 *  does not take and so never passed on. */
export function turnModelLabel(agent: CodingAgent, model?: Pick<ModelConfig, 'model' | 'apiType'>): string {
  if (!model?.model) return 'default';
  const want = AGENT_API_TYPE[agent];
  if (DEDICATED_API_TYPES.has(want) && model.apiType && model.apiType !== want) return 'default';
  return model.model;
}

/** A channel cannot drive a login, so it gets one line instead of the error. */
export function channelTextFor(output: string, authRequired: AgentResponse['authRequired']): string {
  return authRequired ? authRequiredHint(authRequired.agent) : output;
}

/** The error for a run whose working folder is gone. Spawning there would fail
 *  every agent with "spawn <cli> ENOENT", which reads like no agent is
 *  installed, so the run stops before any agent or fallback starts. */
export function folderMissingResponse(workingDir: string | undefined): AgentResponse | undefined {
  if (!workingDir || fs.existsSync(workingDir)) return undefined;
  return {
    success: false,
    output: '',
    error: `Project folder not found: ${workingDir}. It may have been renamed, moved or deleted. Choose its new location in the Codey Mac app.`,
    folderMissing: { workingDir },
  };
}

/** What a failed chat turn shows: whatever the agent already wrote (streamed,
 *  or returned as output with no error), then the failure, then why each
 *  fallback failed. Never blank, and never mistakes a reply for the error. */
export function failedTurnText(response: AgentResponse | undefined, streamedText: string): string {
  // Adapters often copy the error into output too; that is not a reply.
  const output = response?.output?.trim();
  const written = (streamedText.trim() || (output && output !== response?.error?.trim() ? output : ''));
  const reason = failedTurnReason(response);
  const parts = [written, reason ? `❌ Error: ${reason}` : '❌ The agent stopped before finishing.'];
  const fallbacks = response?.fallbackFailures;
  if (fallbacks?.length) {
    parts.push(['Fallbacks also failed:', ...fallbacks.map(f => f.reason ? `- ${f.agent}: ${f.reason}` : `- ${f.agent}`)].join('\n'));
  }
  return parts.filter(Boolean).join('\n\n');
}

/**
 * The log line for an 'all' model whose key covers only one protocol, or
 * undefined when there is nothing to say.
 *
 * `applyModelEnv` wires up a protocol only when its base URL is known, so the
 * missing half silently stays on the ambient environment: the CLI aims a
 * third-party token at the real api.anthropic.com / api.openai.com and fails
 * as what reads like a broken key. The model editor warns while editing, but a
 * model written by `models:save` or by hand into gateway.json never passes
 * through it — `getModelConfig` is the one point every path converges on
 * before a CLI is spawned.
 */
export function unwiredAllModelWarning(model: ModelConfig, keyRef?: string): string | undefined {
  const missing = unwiredAllProtocols(model);
  if (missing.length === 0) return undefined;
  const where = keyRef ? `API key "${keyRef}"` : 'its API key';
  const consequence = missing.length === 2
    ? 'neither protocol is wired up'
    : 'that protocol is not wired up';
  return `Model "${model.model}" has apiType "all" but ${where} defines no ${missing.join(' or ')} `
    + `base URL, so ${consequence} and the ambient environment is used instead. `
    + `Agents pinned to ${missing.join('/')} will authenticate against the official endpoint and likely fail. `
    + `Add the base URL under API Keys, or give this model a single-protocol API Type.`;
}

/**
 * Expand a catalog model row plus its bound API key into the ModelConfig an
 * adapter receives. Split out of `getModelConfig` because this is the single
 * place a dual-protocol ('all') model gets its two endpoints — if it stopped
 * populating them, `applyModelEnv` would wire up nothing and every 'all' model
 * would silently degrade to the ambient environment, with both of its own
 * tests still green.
 *
 * `anthropicBaseUrl` / `openaiBaseUrl` are deliberately confined to 'all'
 * models: a single-protocol model's endpoint belongs on `baseUrl`, which stays
 * the anthropic-first pick for callers (like text-completion) that can only
 * speak one protocol at a time.
 */
export function bindModelToApiKey(
  entry: { model: string; apiType: ApiType; provider?: string },
  apiKey?: { apiKey: string; anthropicBaseUrl?: string; openaiBaseUrl?: string },
): ModelConfig {
  const isAll = entry.apiType === 'all';
  // A dedicated key (Cursor, xAI) has no endpoint to point at: those CLIs
  // always talk to their own vendor, so any base URL on the key is ignored.
  const baseUrl = apiKey && !DEDICATED_API_TYPES.has(entry.apiType)
    ? (entry.apiType === 'anthropic' ? apiKey.anthropicBaseUrl
      : entry.apiType === 'openai' ? apiKey.openaiBaseUrl
      : apiKey.anthropicBaseUrl ?? apiKey.openaiBaseUrl)
    : undefined;
  return {
    provider: entry.provider
      ?? (entry.apiType === 'openai' ? 'openai' : DEDICATED_API_TYPES.has(entry.apiType) ? entry.apiType : 'anthropic'),
    model: entry.model,
    apiKey: apiKey?.apiKey,
    baseUrl,
    anthropicBaseUrl: isAll ? apiKey?.anthropicBaseUrl : undefined,
    openaiBaseUrl: isAll ? apiKey?.openaiBaseUrl : undefined,
    apiType: entry.apiType,
  };
}

/** Explicit `/skill <name> <task>` invocation. Threaded per-turn: handleMessage
 *  attaches it to the queued turn's payload, runOneTurn reads it from the
 *  payload, and (for channel-linked chats) it rides into sendToChat on the
 *  `origin` argument. Carrying it WITH the turn — instead of a chat-keyed
 *  map — means two queued `/skill` messages from the same chat can never
 *  swap invokes. */
export interface SkillInvoke {
  skill: SkillEntry;
  task: string;
}

/** The task the running turn belongs to. Two turns of one chat can run at once
 *  (a thread and the main conversation), so it cannot be read off the chat. */
const turnTaskContext = new AsyncLocalStorage<{
  taskId?: string;
  /** Gives back the turn's slot and stop handle. Safe to call twice. */
  release?: () => void;
}>();
const memoryUsageContext = new AsyncLocalStorage<Map<string, NonNullable<ChatMessage['memoryUsed']>[number]>>();

/**
 * Paths a finished Edit/Write-style call touched. When the agent echoed the
 * file's prior content (Claude does), that becomes the recorder's "before":
 * the tool_start snapshot races the agent's own write and often sees the new
 * content already.
 */
async function editEndPaths(
  recorder: WriteDiffRecorder,
  pending: PendingEditPaths,
  parsed: { tool?: string; input?: unknown; editedFile?: { path: string; originalContent: string | null } },
  workingDir: string,
): Promise<string[]> {
  const paths = pending.end(parsed.tool, parsed.input, workingDir);
  const edited = parsed.editedFile;
  if (!edited) return paths;
  const abs = edited.path.startsWith('/') ? edited.path : path.join(workingDir, edited.path);
  await recorder.primeContent(abs, edited.originalContent);
  return paths.includes(abs) ? paths : [abs];
}

export class Codey {
  private coMemo = new CoMemoClient();
  private memoryEpoch = 0;

  public getCoMemo(): CoMemoClient {
    if (!this.coMemo) throw new Error('Shared memory is not initialized');
    return this.coMemo;
  }

  private config: GatewayConfig;
  private agentFactory: AgentFactory;
  private handlers: Map<string, ChannelHandler> = new Map();
  private processingMessages: Set<string> = new Set();
  private logger: Logger;
  private contextManager: ContextManager;
  private workspaceManager: WorkspaceManager;
  private chatManager: ChatManager;
  private pairingStore: PairingStore;
  private configManager?: ConfigManager;
  private chatSemaphore = new RunSemaphore();
  /** In-flight Quick Question runs, keyed by parent chatId, for cancellation. */
  private qqAborts = new Map<string, AbortController>();
  private pendingChatTurns = new Map<string, number>();
  /** Chats whose files an undo or redo is rewriting right now. A new turn
   *  waits for the promise; a second undo or redo is refused. */
  private chatRestores = new Map<string, Promise<void>>();
  /** Agent sessions being taken back after an undo, by chat. */
  private chatRewinds = new Map<string, Promise<unknown>>();

  /** An atomic persisted snapshot, available only after every turn has settled. */
  getSettledChat(chatId: string): Chat | null {
    if (this.pendingChatTurns.has(chatId)) return null;
    const chat = this.chatManager.get(chatId);
    if (!chat) throw new Error(`Chat not found: ${chatId}`);
    return chat;
  }

  /** Running turns by `chatTurnKey`: one for a chat's main conversation and
   *  one per thread, so they can run at the same time. */
  private chatAborts: Map<string, AbortController> = new Map();

  /** Whether any turn of this chat is running: its main conversation or a thread. */
  private chatHasTurn(chatId: string): boolean {
    for (const key of this.chatAborts.keys()) if (isTurnOfChat(key, chatId)) return true;
    return false;
  }
  private parallelResumes = new Map<string, (answer: string) => Promise<void>>();
  private activeParallelRuns = new Map<string, ParallelTeamRunner>();
  private turnQueue: TurnQueue;
  private chatEventListener: ((ev: any) => void) | undefined;
  private pairingEventListener: ((ev: { type: 'completed'; channel: ChannelKind; channelUserId: string }) => void) | undefined;
  private automationStore?: AutomationStore;
  private automationEngine?: AutomationEngine;
  private automationChats?: AutomationChatManager;
  private automationDryRuns?: DryRunManager;
  private automationEventListener?: (ev: AutomationEvent) => void;
  private voiceHandler?: VoiceChannelHandler;
  private voiceDigestCache = new ConversationDigestCache();

  // Rate limiting: userId -> last request timestamp
  private userCooldowns: Map<string, number> = new Map();
  private warnedUnwiredModels: Set<string> = new Set();
  private readonly COOLDOWN_MS: number;

  // Response chunking
  private readonly MAX_MESSAGE_LENGTH = 2000;

  // Stats
  private messagesProcessed = 0;
  private errors = 0;
  private startTime = Date.now();
  private workingDir: string = process.cwd();
  /** Last spoken acknowledgement, so the next turn draws a different one. */
  private lastVoiceAck?: string;

  /** Pending skill suggestions for the channel surface, keyed `${channel}:${chatId}`.
   *  `workspaceName` pins the suggestion to the workspace it was distilled in,
   *  so a later workspace switch can't save it into the wrong skills store.
   *  (Chat-surface suggestions are persisted on the Chat via ChatManager instead.) */
  private pendingSkillSuggestions = new Map<string, { suggestion: DistillResult; workspaceName: string }>();
  private pendingChatWorkspaces = new Map<string, Promise<Chat>>();
  private skillRunCounter = 0;
  private lastSkillDistillTime = 0;
  private static SKILL_DISTILL_COOLDOWN_MS = 300_000; // 5 min
  private static SKILL_GC_EVERY_N_RUNS = 20;
  private static SKILL_EVOLVE_EVERY_N_USES = 3;

  /** opencode and codex report no tool events, so a skill use is invisible. */
  private static reportsToolUse(agent: CodingAgent): boolean {
    return agent !== 'opencode' && agent !== 'codex';
  }

  // Pre-compiled regex for /team command parsing
  private static readonly REGEX_TEAM = /\/team\s+(\w+)(?:\s+(--all))?\s+(?!--all\s*$)(.+)/i;

  /**
   * Canonical default agent. Reads from the on-disk fallback.order[0] via the
   * ConfigManager when available, falling back to a runtime-config hint or
   * 'claude-code'. Centralizing this here keeps every call site consistent
   * after the schema migration that made fallback.order the source of truth.
   */
  getDefaultAgent(): CodingAgent {
    const fromCfg = this.configManager?.getDefaultAgent();
    if (fromCfg) return fromCfg as CodingAgent;
    const fromFallback = this.config.fallback?.order?.[0]?.agent;
    return (fromFallback ?? this.config.defaultAgent ?? 'claude-code') as CodingAgent;
  }

  /**
   * Whether the user has picked an agent. Codey does not assume one: on a
   * fresh install `getDefaultAgent()` only returns a placeholder, and no turn
   * runs until this is true.
   */
  hasDefaultAgent(): boolean {
    const fromCfg = (this.configManager as { hasDefaultAgent?: () => boolean } | undefined)?.hasDefaultAgent?.();
    if (fromCfg !== undefined) return fromCfg;
    return !!(this.config?.fallback?.order?.[0]?.agent ?? this.config?.defaultAgent);
  }

  private getSkipPermissions(): boolean {
    return this.configManager?.getSkipPermissions() ?? true;
  }

  private getForceWorktree(): boolean {
    return this.configManager?.getForceWorktree() ?? false;
  }

  /** Bot session TTL — after this, the next call re-bootstraps so a
   *  long-warm session doesn't drift from the latest workspace memory. */
  private static BOT_SESSION_TTL_MS = 30 * 60 * 1000;

  /**
   * Stable conversationId used for bot session anchors. Distinct from
   * the chat's own conversationId so a `/team` run doesn't clobber the
   * chat anchor; suffixed with the team or bot name so different teams
   * keep their own session caches.
   */
  private botConversationId(
    baseConvId: string,
    scope: { team?: string; bot?: string },
  ): string {
    if (scope.team) return `${baseConvId}-team-${scope.team}`;
    if (scope.bot) return `${baseConvId}-bot-${scope.bot}`;
    return baseConvId;
  }

  /**
   * Run one bot step, transparently using a warm `--resume` session
   * when available. Falls back to a cold bootstrap (sending the full
   * personality+memory+blackboard prompt) on the first call, when the
   * agent changes, when the session is past its TTL, or when a resume
   * attempt fails.
   *
   * Caller supplies a `buildBootstrapPrompt` closure that returns the
   * full cold-start prompt (personality + memory + blackboard + task).
   * For the warm path we send a much smaller resume prompt containing
   * only the blackboard delta since this session's last turn + the new
   * task body.
   */
  /**
   * A bot's own `execution` override wins over the agent/model the run would
   * otherwise use (chat setting or gateway default). An agent override without
   * a model takes that agent's default model; a model override without an agent
   * applies to the run's agent. A model that does not resolve keeps the agent
   * but drops to its default model, logged, rather than failing the run.
   */
  resolveBotExecution(botName: string, agent: CodingAgent, model: ModelConfig | undefined): { agent: CodingAgent; model: ModelConfig | undefined } {
    const execution = this.workspaceManager.getBotManager().getBot(botName)?.config?.execution;
    if (!execution?.agent && !execution?.model) return { agent, model };
    const effectiveAgent = execution.agent ?? agent;
    if (!execution.model) {
      return { agent: effectiveAgent, model: effectiveAgent === agent ? model : this.getDefaultModelConfig(effectiveAgent) };
    }
    try {
      const resolved = this.getModelConfig(effectiveAgent, execution.model);
      if (resolved) return { agent: effectiveAgent, model: resolved };
      this.logger.warn(`[bot:${botName}] model override "${execution.model}" does not resolve for ${effectiveAgent}; using its default`);
    } catch (err) {
      this.logger.warn(`[bot:${botName}] model override "${execution.model}" unusable: ${(err as Error).message}; using ${effectiveAgent} default`);
    }
    return { agent: effectiveAgent, model: this.getDefaultModelConfig(effectiveAgent) };
  }

  /** The agent/model a bot message is labelled with, after its override. */
  private botLabel(botName: string, agent: CodingAgent, model: ModelConfig | undefined): { agent: CodingAgent; model?: string } {
    const exec = this.resolveBotExecution(botName, agent, model);
    return { agent: exec.agent, model: exec.model?.model };
  }

  private async runBotStep(opts: {
    conversationId: string;
    botName: string;
    task: string;
    blackboard: TeamBlackboard;
    codingAgent: CodingAgent;
    modelConfig: ModelConfig | undefined;
    /** The chat's explicit effort; undefined lets runWithFallback supply the agent default. */
    effort?: ThinkingEffort;
    buildBootstrapPrompt: () => string | Promise<string>;
    onStream?: (text: string) => void;
    onThinking?: (text: string) => void;
    onStatus?: (update: any) => void;
    signal?: AbortSignal;
    workingDir?: string;
    browserChatId?: string;
    interactive?: boolean;
    onPermissionDenials?: (denials: NonNullable<AgentResponse['permissionDenials']>) => void;
    skipPermissions?: boolean;
  }): Promise<{ response: AgentResponse; usedResume: boolean }> {
    const { agent: codingAgent, model: modelConfig } = this.resolveBotExecution(opts.botName, opts.codingAgent, opts.modelConfig);
    const outputStream = botOutputStream(opts.onStream);
    const finishResponse = (response: AgentResponse): AgentResponse => {
      const denials = response.permissionDenials?.filter(d => d.toolName !== 'AskUserQuestion');
      if (denials?.length) {
        try {
          if (opts.onPermissionDenials) opts.onPermissionDenials(denials);
          else if (opts.browserChatId) this.chatEventListener?.({ type: 'permission_denials', chatId: opts.browserChatId, threadId: this.runningThread(opts.browserChatId), denials });
        } catch { /* a disconnected UI must not prevent persisting the pause */ }
      }
      const result = teamInteractionResponse(response);
      outputStream.complete(result.output);
      return result;
    };
    const memoryEpoch = this.memoryEpoch ?? 0;
    const workingDir = opts.workingDir ?? this.workingDir;
    const ctxWindow = await this.contextManager.getOrCreate(opts.conversationId);
    const existing = this.contextManager.getBotAnchor(ctxWindow.id, opts.botName);
    const ttlElapsed = existing
      ? Date.now() - existing.bootstrappedAt > Codey.BOT_SESSION_TTL_MS
      : false;

    const wm = this.workspaceManager.getBotManager();
    const baseReq = {
      agent: codingAgent,
      model: modelConfig,
      // Execution settings belong to the run: the chat's effort when set,
      // otherwise runWithFallback supplies the agent default.
      effort: opts.effort,
      context: { workingDir: opts.workingDir ?? this.workingDir },
      browserTools: true,
      browserChatId: opts.browserChatId,
      onStream: outputStream.onStream,
      onThinking: opts.onThinking,
      onStatus: opts.onStatus,
      signal: opts.signal,
      interactive: opts.interactive,
      skipPermissions: opts.skipPermissions,
    } as const;

    // ── Warm path: anchor exists, same agent, within TTL ─────────
    if (existing && existing.agent === codingAgent && !ttlElapsed
        && (existing.memoryEpoch ?? 0) === memoryEpoch && existing.workingDir === workingDir) {
      const delta = opts.blackboard.renderDeltaForBot(opts.botName, existing.blackboardSeenCount);
      const memoryChat = opts.browserChatId ? this.chatManager.get(opts.browserChatId) : undefined;
      const memory = await this.buildMergedMemoryContext(opts.task, opts.botName, !!memoryChat?.botChat, memoryChat?.workspaceName, opts.workingDir);
      const resumePrompt = [memory, wm.buildResumeBotPrompt(opts.task, delta || undefined)].filter(Boolean).join('\n\n');
      const resp = await this.runWithFallback(codingAgent, {
        ...baseReq,
        prompt: resumePrompt,
        resumeSessionId: existing.sessionId,
      });
      if (resp.success) {
        // Update the seen-count snapshot so the next turn's delta is correct.
        if (memoryEpoch === (this.memoryEpoch ?? 0)) await this.contextManager.setBotAnchor(ctxWindow.id, opts.botName, {
          ...existing,
          blackboardSeenCount: opts.blackboard.totalCount(),
        });
        return { response: finishResponse(resp), usedResume: true };
      }
      // Only a definitively missing session makes the anchor stale. A timeout
      // or any other failure must not fall through to a second execution.
      if (!isMissingSessionFailure(resp)) {
        return { response: finishResponse(resp), usedResume: true };
      }
      this.logger.warn(`[bot:${opts.botName}] resume of ${existing.sessionId} failed; bootstrapping fresh`);
      await this.contextManager.clearBotAnchor(ctxWindow.id, opts.botName);
    } else if (existing && existing.agent !== codingAgent) {
      // Different agent now — old anchor is unusable; drop it.
      await this.contextManager.clearBotAnchor(ctxWindow.id, opts.botName);
    } else if (existing && ttlElapsed) {
      // TTL expired — drop and re-bootstrap to pick up newer memory.
      this.logger.info(`[bot:${opts.botName}] session TTL elapsed; bootstrapping fresh`);
      await this.contextManager.clearBotAnchor(ctxWindow.id, opts.botName);
    }

    // ── Cold path: bootstrap full prompt ─────────────────────────
    const newSessionId = codingAgent === 'claude-code' ? randomUUID() : undefined;
    const resp = await this.runWithFallback(codingAgent, {
      ...baseReq,
      prompt: await opts.buildBootstrapPrompt(),
      newSessionId,
    });
    if (resp.success) {
      const sid = newSessionId ?? resp.sessionId;
      if (sid && memoryEpoch === (this.memoryEpoch ?? 0)) {
        const anchor: BotAnchor = {
          memoryEpoch, workingDir,
          agent: codingAgent,
          sessionId: sid,
          botName: opts.botName,
          blackboardSeenCount: opts.blackboard.totalCount(),
          bootstrappedAt: Date.now(),
        };
        await this.contextManager.setBotAnchor(ctxWindow.id, opts.botName, anchor);
      }
    }
    return { response: finishResponse(resp), usedResume: false };
  }

  /**
   * Build the combined memory context block (user-global first, then
   * workspace-scoped). Returns empty string when memory is disabled or
   * neither store has anything relevant.
   */
  private async buildMergedMemoryContext(query: string, forBot?: string, globalOnly = false, workspaceName?: string, workingDir?: string): Promise<string> {
    if (this.config.memory?.enabled === false) return '';
    try {
      const projectName = globalOnly ? undefined : workspaceName ?? this.workspaceManager.getCurrentWorkspace();
      const projectPath = globalOnly ? undefined : workingDir ?? (projectName ? this.resolveWorkspaceWorkingDir(projectName) : undefined);
      const provider = this.getCoMemo();
      const result = await provider.context(query, projectPath);
      if (result.settings.paused) return '';
      const context = [result.context, provider.instructions(projectPath,
        this.config.memory?.autoExtract !== false && result.settings.saveMode === 'auto')].filter(Boolean).join('\n\n');
      if (!context) return '';
      const id = `co-memo:${createHash('sha256').update(context).digest('hex')}`;
      memoryUsageContext.getStore()?.set(`${forBot}:${projectName}:${id}`, {
        id, version: 0, content: context, botName: forBot, projectName, readOnly: true,
        audience: projectName ? 'project' : 'global',
        source: 'Co-memo: exact user/project context and memory instructions included in this turn.',
      });
      return context;
    } catch (error) {
      this.logger.warn(`Shared memory unavailable: ${(error as Error).message}`);
      return '';
    }
  }

  private async wrapPromptWithMemory(prompt: string, query: string, forBot?: string, globalOnly = false, workspaceName?: string, workingDir?: string): Promise<string> {
    const ctx = await this.buildMergedMemoryContext(query, forBot, globalOnly, workspaceName, workingDir);
    return [ctx, prompt].filter(Boolean).join('\n\n');
  }

  /**
   * Per-agent default model name: the first fallback entry for the agent that
   * pins a model. Nothing pinned means undefined — Codey passes no model and
   * the agent's CLI uses its own default. Codey never guesses one from the
   * catalog: a guessed model may not be the one the user wants, or one the
   * agent can run at all.
   */
  private getDefaultModelName(agent: CodingAgent): string | undefined {
    const fb = this.configManager?.getFallback() ?? this.config.fallback;
    return fb?.order.find(e => e.agent === agent && !!e.model)?.model;
  }

  private getEffectiveModel(agent?: CodingAgent): string {
    const effectiveAgent = agent || this.getDefaultAgent();
    const modelName = this.getDefaultModelName(effectiveAgent);
    if (!modelName) return CLI_DEFAULT_MODEL;
    const entry = this.configManager?.getModel(modelName);
    return entry?.model || modelName;
  }

  /**
   * Resolve the ModelConfig the agent adapter should use. Looks up the agent's
   * default model in fallback.order, then expands it via the global catalog
   * so the adapter sees apiType, baseUrl, and apiKey.
   */
  getDefaultModelConfig(agent: CodingAgent): ModelConfig | undefined {
    const modelName = this.getDefaultModelName(agent);
    if (!modelName) return undefined;
    return this.getModelConfig(agent, modelName);
  }

  /** The per-agent configured effort, falling back to the balanced baseline. */
  private getDefaultEffort(agent: CodingAgent): ThinkingEffort {
    return this.config.agents?.[agent]?.defaultEffort ?? DEFAULT_THINKING_EFFORT;
  }

  private getAdvisorAgentAndModel(): { agent: CodingAgent; model?: ModelConfig } {
    const cfg = this.config.advisor;
    const agent = (cfg?.agent as CodingAgent | undefined) ?? this.getDefaultAgent();
    const modelName = cfg?.model;
    const model = modelName ? this.getModelConfig(agent, modelName) : this.getDefaultModelConfig(agent);
    return { agent, model };
  }

  /** Coordination calls (Advisor, Judge, distiller) answer from the prompt
   *  alone. Tools are removed at the CLI, not just forbidden in the prompt. */
  private advisorRunner = (req: AgentRequest): Promise<AgentResponse> => {
    return this.runWithFallback(req.agent, { ...req, toolPolicy: 'none' });
  };

  /** Conservative gate for Sequential/Graph teams. Invalid, failed, or
   * uncertain classifications always keep the full workflow. */
  private async decideSequentialFastPath(
    members: string[],
    task: string,
    workingDir: string,
    signal?: AbortSignal,
  ): Promise<TeamFastPathDecision> {
    const botManager = this.workspaceManager.getBotManager();
    const roster = members.map(name => ({ name, hint: botManager.getDispatchHint(name) }));
    if (roster.length === 1) {
      return { route: 'single_bot', bot: roster[0].name, reason: 'The team has one member.' };
    }
    try {
      const output = await runAide(buildTeamFastPathPrompt(task, roster), {
        ...this.getAideOptions(signal, false), timeoutMs: 8000, retries: 0,
      });
      return parseTeamFastPathDecision(output, roster);
    } catch {
      return { route: 'full_flow', reason: 'Routing gate failed.' };
    }
  }

  /** Run the stronger advisor model for a stuck single agent. Returns plain-text
   *  guidance, or null on failure/timeout (caller degrades to the agent's reply). */
  private async runSoloAdvisor(
    input: SoloAdvisorInput,
    workingDir: string,
    signal?: AbortSignal,
  ): Promise<string | null> {
    const { agent, model } = this.getAdvisorAgentAndModel();
    try {
      const resp = await this.runWithFallback(agent, {
        prompt: buildSoloAdvisorPrompt(input),
        agent,
        model,
        context: { workingDir },
        toolPolicy: 'none',
        onStream: () => {},
        onThinking: () => {},
        onStatus: () => {},
        signal,
      });
      if (!resp?.success) return null;
      const text = this.formatAgentResponse(resp).trim();
      return text.length > 0 ? text : null;
    } catch {
      return null;
    }
  }

  /** Resolve the agent + model for Aide (housekeeping) calls. Falls back to defaults. */
  private getAideAgentAndModel(): { agent: CodingAgent; model?: ModelConfig } {
    const cfg = this.config.aide;
    const agent = (cfg?.agent as CodingAgent | undefined) ?? this.getDefaultAgent();
    const modelName = cfg?.model;
    const model = modelName ? this.getModelConfig(agent, modelName) : this.getDefaultModelConfig(agent);
    return { agent, model };
  }

  private aideRunner = (req: AgentRequest): Promise<AgentResponse> => {
    return this.runWithFallback(req.agent, req);
  };

  /**
   * Build AideOptions for an outside caller (e.g. ChatManager triggering an
   * async summarization). Reads `aide` config live so user edits take effect
   * without a gateway restart.
   */
  public getAideOptions(signal?: AbortSignal, allowFallback = true): AideOptions {
    const { agent, model } = this.getAideAgentAndModel();
    return { agent, model, runner: allowFallback ? this.aideRunner : req => this.agentFactory.run(req.agent, req), signal };
  }

  /**
   * Compaction job invoked by ChatManager when a chat's unsummarized tail
   * grows past the trigger. Folds the head of `chat.messages` into a rolling
   * summary via the Aide, leaving a recent tail untouched so the next turn
   * still has fresh transcript to anchor on.
   */
  /**
   * History delivery for a chat turn: the sidecar path, plus a writer that
   * cuts a line range out of it into a standalone file. Handing the agent a
   * file that contains exactly the missing messages removes the two ways a
   * line range goes wrong — reading too much, or miscounting the range.
   */
  private historyDelivery(chatId: string, taskId?: string): { transcriptPath?: string; writeSlice?: (first: number, last: number) => TranscriptSlice | undefined } {
    const transcriptPath = this.chatManager.get(chatId)?.tasks?.length
      ? this.chatManager.taskTranscriptPath(chatId, taskId)
      : this.chatManager.transcriptPath(chatId);
    if (!transcriptPath) return {};
    return {
      transcriptPath,
      writeSlice: (first, last) => writeTranscriptSlice(transcriptPath, first, last),
    };
  }

  private async runChatCompaction(chat: Chat): Promise<ChatCompaction | null> {
    const KEEP_TAIL = 40;
    const already = chat.compaction?.summarizedUpTo ?? 0;
    const cutoff = chat.messages.length - KEEP_TAIL;
    if (cutoff <= already) return null;
    // A failed turn's error is for the user, not for the summary agents read.
    const toFold = chat.messages.slice(already, cutoff).filter(m => !m.failed && !m.undone);
    if (toFold.length === 0) return null;

    const opts = this.getAideOptions();
    const summary = await summarizeChatMessages(toFold, chat.compaction?.summary, opts);
    if (!summary.trim()) return null;

    return {
      summary,
      summarizedUpTo: cutoff,
      model: opts.model?.model ?? '(default)',
      updatedAt: Date.now(),
    };
  }

  /** True when the user has explicitly configured an Aide agent or model. */
  private isAideConfigured(): boolean {
    const cfg = this.config.aide;
    return Boolean(cfg?.agent || cfg?.model);
  }

  /**
   * Generate a chat title via the Aide, swallowing any error. Returns '' on
   * failure so the caller keeps the truncated fallback title.
   */
  private async generateChatTitleSafe(firstUserMessage: string): Promise<string> {
    try {
      return await generateChatTitle(firstUserMessage, this.getAideOptions());
    } catch (err) {
      this.logger.warn(`Aide title generation failed: ${(err as Error).message}`);
      return '';
    }
  }

  private taskBriefCache = new TaskBriefCache();

  /**
   * Generate (and cache) the Task HUD brief for a chat on demand. Returns null
   * when the Aide is not configured, the chat is missing, or generation fails —
   * callers keep showing whatever was cached.
   */
  public async generateTaskBrief(chatId: string): Promise<TaskBrief | null> {
    if (!this.isAideConfigured()) return null;
    const chat = this.chatManager.get(chatId);
    if (!chat) return null;
    try {
      return await this.taskBriefCache.get(chatId,
        // The status panel is about the main conversation: leave threads out.
        () => { const current = this.chatManager.get(chatId); return current && mainConversation(current); }, brief => this.chatManager.setTaskBrief(chatId, brief),
        snapshot => generateTaskBrief(snapshot, this.getAideOptions(), true),
        JSON.stringify(this.getAideAgentAndModel()));
    } catch (err) {
      this.logger.warn(`Aide task-brief generation failed: ${(err as Error).message}`);
      return null;
    }
  }

  private conversationCleanupInterval?: NodeJS.Timeout;

  constructor(config: GatewayConfig, logger?: Logger, workspaceDir?: string, configManager?: ConfigManager, botManager?: BotManager) {
    this.config = config;
    this.configManager = configManager;
    this.agentFactory = new AgentFactory();
    // Plumb per-agent env vars from the live config into every adapter spawn.
    // Read via configManager so renderer edits take effect on the next request.
    this.agentFactory.setAgentEnvProvider((a) => {
      const slot = this.configManager?.getAgentConfig(a);
      return slot?.env;
    });
    // The Browser plugin needs no provider: the factory reads the installed
    // skill from disk, which is what the Plugins and Skills tabs both write.
    // User-configured external MCP servers ride the same live-read pattern.
    this.agentFactory.setExternalMcpProvider(() =>
      this.configManager?.getEnabledExternalMcpServers()
    );
    // Usage accounting for Settings ▸ Models & keys ▸ Usage. The key binding
    // is read from the live catalogue at record time, so a renamed model or
    // key still lands under the name the user sees now.
    this.agentFactory.setRunObserver((agent, request, response) => {
      // The "default" choice passes no model to the CLI; log it as such, not
      // as a model literally named "default".
      const model = isCliDefaultModelConfig(request.model) ? undefined : request.model?.model;
      const entry = model ? this.configManager?.getModel(model) : undefined;
      const apiKey = entry?.apiKeyRef;
      // The key's provider says who bills it; a keyless model falls back to
      // the provider picked on the model itself.
      const provider = (apiKey ? this.configManager?.getApiKey(apiKey)?.provider : undefined) ?? entry?.provider;
      const record = usageRecordFrom(agent, response, { model, apiKey, provider });
      if (record) appendUsage(record);
    });
    this.logger = logger || Logger.getInstance();
    this.contextManager = new ContextManager({
      ttlMs: (config.context?.ttlMinutes ?? 60) * 60 * 1000,
      persistDir: './workspaces',
    });
    const restored = this.contextManager.load();
    if (restored > 0) {
      this.logger.info(`Restored ${restored} archived conversation(s) from disk`);
    }
    const wm = botManager || new BotManager('./bots');
    this.workspaceManager = new WorkspaceManager(wm, workspaceDir || './workspaces', this.logger, () => this.configManager?.getTeams() ?? {});
    this.chatManager = new ChatManager(this.workspaceManager.getWorkspacesRoot());
    this.chatManager.setCompactionRunner((chat) => this.runChatCompaction(chat));
    // Anchor pairings.json to the data root (parent of the workspaces dir),
    // not process.cwd(). In the packaged Mac app cwd can be `/`, which is
    // read-only and produces EROFS on first write.
    const dataRoot = path.dirname(this.workspaceManager.getWorkspacesRoot());
    this.pairingStore = new PairingStore(path.join(dataRoot, 'pairings.json'));
    this.turnQueue = new TurnQueue(async (_chatId, batch) => {
      // No coalescing in this version: process each queued message in order.
      for (const item of batch) {
        if (!item.payload) continue;
        await this.runOneTurn(item.payload.message, item.payload.parsed, item.payload.skillInvoke);
      }
    });
    this.COOLDOWN_MS = config.rateLimitMs || 3000; // Default 3 seconds
  }

  /** Apply runtime config changes (e.g. from the API). */
  setAgentRunLeaseProvider(provider: AgentRunLeaseProvider): void {
    this.agentFactory.setRunLeaseProvider(provider);
  }

  async applyConfig(config: GatewayConfig): Promise<void> {
    const prevChannels = this.config.channels;
    this.config = config;
    this.logger.info(`[Config] Applied: agent=${config.defaultAgent}, model=${this.getEffectiveModel()}`);
    await this.reconcileChannels(prevChannels, config.channels);
  }

  /**
   * Start, stop, or restart channel handlers to match the desired config.
   * A channel is restarted when its config payload changes (e.g. token edit).
   */
  private async reconcileChannels(prev: ChannelConfig, next: ChannelConfig): Promise<void> {
    await this.reconcileChannel('telegram', prev.telegram, next.telegram, () => new TelegramHandler());
    await this.reconcileChannel('discord',  prev.discord,  next.discord,  () => new DiscordHandler());
    const prevIm = prev.imessage?.enabled ? prev.imessage : undefined;
    const nextIm = next.imessage?.enabled ? next.imessage : undefined;
    await this.reconcileChannel('imessage', prevIm, nextIm, () => new IMessageHandler());
  }

  private async reconcileChannel(
    name: 'telegram' | 'discord' | 'imessage',
    prev: any | undefined,
    next: any | undefined,
    factory: () => ChannelHandler,
  ): Promise<void> {
    const same = JSON.stringify(prev ?? null) === JSON.stringify(next ?? null);
    if (same && (next ? this.handlers.has(name) : !this.handlers.has(name))) return;

    const existing = this.handlers.get(name);
    if (existing) {
      try { await existing.stop(); }
      catch (e) { this.logger.error(`Failed to stop ${name} handler: ${e}`); }
      this.handlers.delete(name);

      const removedRoutes = this.chatManager.clearRoutesForChannel(name);
      const removedPairings = this.pairingStore.clearChannel(name);
      this.logger.info(`${name} handler stopped — cleared ${removedRoutes} route(s), ${removedPairings} pairing(s)`);
    }

    if (next) {
      try {
        const handler = factory();
        handler.onMessage(this.handleMessage.bind(this));
        await handler.start(next);
        this.handlers.set(name, handler);
        this.logger.info(`${name} handler started`);
      } catch (e) {
        this.logger.error(`Failed to start ${name} handler: ${e}`);
      }
    }
  }

  getWorkspaceList(): string[] {
    return this.workspaceManager.listWorkspaces();
  }

  getWorkspaceManager(): WorkspaceManager { return this.workspaceManager; }
  getChatManager(): ChatManager { return this.chatManager; }

  /** New chats begin in the shared checkout. A worktree is created either by
   *  the explicit Branch Selector action or when the running agent opts in. */
  public async createChat(input: CreateChatInput): Promise<Chat> {
    return this.chatManager.create({ ...input, executionMode: 'shared-checkout' });
  }

  public async openBotChat(botName: string): Promise<Chat> {
    const bot = this.workspaceManager.getBotManager().getBot(botName);
    if (!bot) throw new Error(`Bot not found: ${botName}`);
    const existing = this.chatManager.list().find(c => c.botChat?.kind === 'direct'
      && c.botChat.members[0]?.toLowerCase() === bot.name.toLowerCase());
    if (existing) return existing;
    return this.createGlobalBotConversation(bot.name, [bot.name], 'direct');
  }

  private resolveBotGroupMembers(names: string[]): string[] {
    const members = [...new Set(names.map(name => name.toLowerCase()))].map(name => {
      const bot = this.workspaceManager.getBotManager().getBot(name);
      if (!bot) throw new Error(`Bot not found: ${name}`);
      return bot.name;
    });
    if (members.length < 2) throw new Error('Choose at least two Bots for a group.');
    return members;
  }

  public async updateBotGroup(chatId: string, names: string[]): Promise<Chat> {
    const active = this.chatHasTurn(chatId) || (this.pendingChatTurns.get(chatId) ?? 0) > 0;
    return this.chatManager.updateBotGroup(chatId, this.resolveBotGroupMembers(names), active);
  }

  public async inviteBotsToGroup(sourceChatId: string, title: string, names: string[], sharedContext: string): Promise<Chat> {
    const source = this.chatManager.get(sourceChatId);
    if (source?.botChat?.kind !== 'direct') throw new Error('Start an invitation from a Bot direct chat.');
    if (sharedContext.length > 16000) throw new Error('Shared context must be at most 16000 characters.');
    const members = this.resolveBotGroupMembers([...source.botChat.members, ...names]);
    title = title.trim();
    if (!title || title.length > 120) throw new Error('Group name must contain 1 to 120 characters.');
    const group = this.createGlobalBotConversation(title, members, 'group', sourceChatId);
    this.chatManager.appendMessage(group.id, { id: randomUUID(), role: 'user', timestamp: Date.now(), isComplete: true,
      content: sharedContext.trim() ? `Context shared when creating this group:\n\n${sharedContext.trim()}` : 'Group created. No private conversation history was shared.' });
    return group;
  }

  public async createBotGroup(title: string, names: string[]): Promise<Chat> {
    const members = this.resolveBotGroupMembers(names);
    title = title.trim();
    if (!title || title.length > 120) throw new Error('Group name must contain 1 to 120 characters.');
    return this.createGlobalBotConversation(title, members, 'group');
  }

  private createGlobalBotConversation(title: string, members: string[], kind: 'direct' | 'group', sourceChatId?: string, handoffContext?: string): Chat {
    // This storage namespace has no workspace.json and never appears as a project.
    const namespace = '.bot-chats';
    const homeDir = path.resolve(this.workspaceManager.getWorkspacesRoot(), namespace, 'files', randomUUID());
    fs.mkdirSync(homeDir, { recursive: true });
    return this.chatManager.create({ workspaceName: namespace, title,
      selection: kind === 'direct' ? { type: 'bot', name: members[0] } : { type: 'none' },
      executionMode: 'shared-checkout', botChat: { kind, members, homeDir, ...(sourceChatId ? { sourceChatId } : {}), ...(handoffContext ? { handoffContext } : {}) } });
  }

  public renameBotChats(oldName: string, newName: string): void {
    this.chatManager.renameBot(oldName, newName);
  }

  public async createChatTask(chatId: string, title: string): Promise<Chat> {
    return this.chatManager.createTask(chatId, title);
  }

  public async renameChatThread(chatId: string, threadId: string, title: string): Promise<Chat> {
    return this.chatManager.renameThread(chatId, threadId, title);
  }

  /** Delete a thread and everything said in it. Refused while the chat runs. */
  public async deleteChatThread(chatId: string, threadId: string): Promise<Chat> {
    if (this.chatHasTurn(chatId) || this.pendingChatTurns?.has(chatId)) {
      throw new Error('Wait for the current turn to finish, or stop it first.');
    }
    return this.chatManager.deleteThread(chatId, threadId);
  }

  /** Start a thread branched from `anchorMessageId`. See `ChatManager.createThread`. */
  public async createChatThread(chatId: string, anchorMessageId: string, title: string): Promise<{ chat: Chat; threadId: string }> {
    return this.chatManager.createThread(chatId, anchorMessageId, title);
  }

  public async listChats(workspaceName?: string): Promise<Chat[]> {
    return this.chatManager.list(workspaceName);
  }

  public async getChat(chatId: string): Promise<Chat> {
    const chat = this.chatManager.get(chatId);
    if (!chat) throw new Error(`Chat not found: ${chatId}`);
    return chat;
  }

  public async deleteChat(chatId: string): Promise<void> {
    const chat = await this.getChat(chatId);
    if (this.chatHasTurn(chatId)) throw new Error('Wait for the current agent turn to finish before deleting this chat');
    // Undo refs live in the shared repository, not the worktree: drop them first.
    if (chat.chatWorkspace) await deleteChatRefs(chat.chatWorkspace.repositoryRoot, chatId).catch(() => 0);
    else if (chat.messages.some(m => m.turnFiles?.length)) {
      // Shared-checkout chats pin their turn ledgers in the project repo.
      try { await deleteChatRefs(this.resolveChatWorkingDir(chat), chatId); } catch { /* folder gone */ }
    }
    if (chat.chatWorkspace) await removeCleanChatWorktree(chat.chatWorkspace);
    this.chatManager.delete(chatId);
  }

  /** Preflight every chat worktree before deleting a Workspace, then remove
   *  only their clean checkouts. Branches remain available in the repository. */
  public async prepareWorkspaceDeletion(workspaceName: string): Promise<void> {
    const chats = this.chatManager.list(workspaceName, { includeAutomation: true });
    const worktrees = chats.flatMap(chat => chat.chatWorkspace ? [chat.chatWorkspace] : []);
    for (const workspace of worktrees) {
      if (fs.existsSync(workspace.worktreePath) && await workspaceHasUncommittedChanges(workspace.worktreePath)) {
        throw new Error(`Worktree "${workspace.name ?? path.basename(workspace.worktreePath)}" has uncommitted changes. Commit or stash them before deleting this workspace.`);
      }
    }
    for (const workspace of worktrees) await removeCleanChatWorktree(workspace);
  }

  /** Idempotently provision the explicitly named filesystem environment owned by a chat. */
  public async ensureChatWorkspace(chatId: string, worktreeName?: string): Promise<Chat> {
    const chat = this.chatManager.get(chatId);
    if (!chat) throw new Error(`Chat not found: ${chatId}`);
    if (chat.executionMode !== 'isolated-worktree') return chat;
    if (chat.chatWorkspace) {
      if (fs.existsSync(chat.chatWorkspace.workingDir)) {
        if (chat.chatWorkspace.memoryInheritance === 'pending') return this.initializeWorktreeMemory(chat);
        return chat;
      }
      throw new Error(`Chat workspace is missing: ${chat.chatWorkspace.workingDir}`);
    }
    if (!worktreeName) throw new Error('Create and name a worktree from the Branch Selector first');
    const pending = this.pendingChatWorkspaces.get(chatId);
    if (pending) return pending;
    const provision = provisionChatWorktree({
      workspaceWorkingDir: this.resolveWorkspaceWorkingDir(chat.workspaceName),
      worktreeName,
    }).then(workspace => {
      const updated = this.chatManager.setChatWorkspace(chat.id, { ...workspace, memoryInheritance: 'pending' });
      return this.initializeWorktreeMemory(updated);
    })
      .finally(() => this.pendingChatWorkspaces.delete(chatId));
    this.pendingChatWorkspaces.set(chatId, provision);
    return provision;
  }

  private async initializeWorktreeMemory(chat: Chat): Promise<Chat> {
    const workspace = chat.chatWorkspace!;
    const source = this.resolveWorkspaceWorkingDir(chat.workspaceName);
    const key = createHash('sha256').update(`${workspace.worktreePath}:${workspace.createdAt}`).digest('hex');
    const manifest = path.join(this.workspaceManager.getWorkspacesRoot(), chat.workspaceName, 'memory-inheritance', `${key}.json`);
    try {
      await inheritWorktreeMemory(this.getCoMemo(), source, workspace.workingDir, manifest);
      return this.chatManager.setChatWorkspace(chat.id, { ...workspace, memoryInheritance: 'complete' });
    } catch (error) {
      this.logger.warn(`Worktree memory inheritance is pending: ${(error as Error).message}`);
      return this.chatManager.get(chat.id) ?? chat;
    }
  }

  /** Adopt a worktree that an agent created for this chat. No model call is
   *  involved: ownership is determined from local Git state. */
  private async adoptAgentCreatedWorktree(chatId: string): Promise<Chat | undefined> {
    const chat = this.chatManager.get(chatId);
    if (!chat || chat.chatWorkspace) return undefined;
    try {
      const workspace = await discoverChatWorktree({
        workspaceWorkingDir: this.resolveWorkspaceWorkingDir(chat.workspaceName),
        // The container is shared, so anything older than the chat, or already
        // bound to another chat, belongs to someone else.
        notBefore: chat.createdAt,
        claimedPaths: this.chatManager.list(chat.workspaceName, { includeAutomation: true })
          .flatMap(other => other.chatWorkspace ? [other.chatWorkspace.worktreePath] : []),
      });
      if (!workspace) return undefined;
      // The agent created the checkout with plain Git, so the container may not
      // be excluded from the workspace's own status yet.
      ensureWorktreeContainer(this.resolveWorkspaceWorkingDir(chat.workspaceName));
      const updated = this.chatManager.setChatWorkspace(chat.id, { ...workspace, memoryInheritance: 'pending' });
      await this.initializeWorktreeMemory(updated);
      this.logger.info(`[chat ${chat.id}] adopted agent-created worktree ${workspace.name ?? workspace.worktreePath}`);
      return updated;
    } catch (error) {
      this.logger.warn(`[chat ${chat.id}] could not adopt agent-created worktree: ${(error as Error).message}`);
      return undefined;
    }
  }

  /** Explicitly create and bind a user-named worktree to one chat. */
  public async createChatWorktree(chatId: string, worktreeName: string): Promise<Chat> {
    const chat = await this.getChat(chatId);
    if (chat.chatWorkspace) throw new Error(`This chat already owns the worktree "${chat.chatWorkspace.name ?? path.basename(chat.chatWorkspace.worktreePath)}"`);
    if (this.chatHasTurn(chatId)) throw new Error('Wait for the current agent turn to finish before creating a worktree');
    const previousMode = chat.executionMode ?? 'shared-checkout';
    // Logged so a chat that turns out to be bound to a worktree can be traced
    // back to this explicit UI action rather than to agent-side adoption.
    this.logger.info(`[chat ${chatId}] Branch Selector requested worktree "${worktreeName}"`);
    this.chatManager.setExecutionMode(chatId, 'isolated-worktree');
    try {
      return await this.ensureChatWorkspace(chatId, worktreeName);
    } catch (error) {
      this.chatManager.setExecutionMode(chatId, previousMode);
      throw error;
    }
  }

  /** Switch the checkout used by one chat. Worktrees are retained when a chat
   *  switches back to the shared checkout so the operation is reversible. */
  public async setChatExecutionMode(chatId: string, mode: NonNullable<Chat['executionMode']>): Promise<Chat> {
    const chat = await this.getChat(chatId);
    if (this.chatHasTurn(chatId)) throw new Error('Wait for the current agent turn to finish before switching checkout mode');
    if (mode === 'isolated-worktree') {
      if (!chat.chatWorkspace) throw new Error('Create and name a worktree first');
      this.chatManager.setExecutionMode(chatId, mode);
      return this.ensureChatWorkspace(chatId);
    }
    return this.chatManager.setExecutionMode(chatId, mode);
  }

  /** Bind a chat to a worktree already registered in the workspace repository.
   * The checkout remains user-managed: binding never transfers ownership and
   * deleting the chat must therefore never remove it. */
  public async bindChatToWorktree(chatId: string, worktreePath: string, expectedBranch?: string): Promise<Chat> {
    const chat = await this.getChat(chatId);
    if (this.chatHasTurn(chatId)) throw new Error('Wait for the current agent turn to finish before switching worktrees');
    const binding = await resolveRegisteredWorktreeBinding({
      workspaceWorkingDir: this.resolveWorkspaceWorkingDir(chat.workspaceName),
      worktreePath,
    });
    if (expectedBranch && binding.branch !== expectedBranch) {
      throw new Error(`Git changed while switching: this worktree now has branch "${binding.branch ?? '(detached)'}" instead of "${expectedBranch}"`);
    }

    if (binding.isMain) return this.chatManager.setExecutionMode(chatId, 'shared-checkout');
    if (chat.chatWorkspace
      && fs.existsSync(chat.chatWorkspace.worktreePath)
      && fs.realpathSync(chat.chatWorkspace.worktreePath) === binding.worktreePath) {
      return this.setChatExecutionMode(chatId, 'isolated-worktree');
    }

    const occupied = this.chatManager.list(chat.workspaceName, { includeAutomation: true }).find(other => {
      if (other.id === chat.id) return false;
      if (other.executionMode === 'isolated-worktree' && other.chatWorkspace) {
        return fs.existsSync(other.chatWorkspace.worktreePath)
          && fs.realpathSync(other.chatWorkspace.worktreePath) === binding.worktreePath;
      }
      return Boolean(other.workingDirOverride)
        && path.resolve(other.workingDirOverride!) === path.resolve(binding.workingDir);
    });
    if (occupied) throw new Error(`This worktree is already used by chat "${occupied.title}"`);

    return this.chatManager.setExternalWorkingDir(chatId, binding.workingDir);
  }

  public setChatEventListener(fn: (ev: any) => void): void {
    this.chatEventListener = fn;
  }

  public setPairingEventListener(
    fn: (ev: { type: 'completed'; channel: ChannelKind; channelUserId: string }) => void,
  ): void {
    this.pairingEventListener = fn;
  }

  /**
   * Mac calls this to start a pairing flow. Returns a 6-digit code shown in
   * the UI, plus a deep link (rendered as a QR code) when the channel supports
   * sending the code without typing it: Telegram via a t.me ?start payload,
   * iMessage via an sms: compose link with the command prefilled.
   */
  public startPairing(channel: ChannelKind): { code: string; deepLink?: string } {
    const code = this.pairingStore.startPairing({ channel });
    let deepLink: string | undefined;
    if (channel === 'telegram') {
      const handler = this.handlers.get('telegram');
      const username = handler instanceof TelegramHandler ? handler.getBotUsername() : undefined;
      if (username) deepLink = `https://t.me/${username}?start=pair_${code}`;
    } else if (channel === 'imessage') {
      deepLink = `sms:&body=${encodeURIComponent(`/pair ${code}`)}`;
    }
    return { code, deepLink };
  }

  public listPairings(): ChannelBinding[] {
    return this.pairingStore.list();
  }

  /**
   * Mac calls this to attach a channel route to an existing chat.
   * Pushes a one-time summary to the channel after attaching.
   */
  public async linkChat(chatId: string, channel: ChannelKind, channelUserId: string): Promise<Chat> {
    const binding = this.pairingStore.findByChannelUser(channel, channelUserId);
    if (!binding) throw new Error(`No pairing for ${channel}:${channelUserId}`);

    const route: ChatRoute = { channel, channelUserId, channelChatId: binding.channelChatId, attachedAt: Date.now() };

    const existing = this.chatManager.get(chatId);
    const alreadyLinked = !!existing?.routes?.some(r =>
      r.channel === channel &&
      r.channelUserId === channelUserId
    );

    const updated = this.chatManager.addRoute(chatId, route);
    this.pairingStore.setCurrentChat(channel, channelUserId, chatId);

    if (!alreadyLinked) {
      const effectiveAgent = (updated.agent ?? this.getDefaultAgent()) as CodingAgent;
      const effectiveModel = updated.model
        ?? this.getDefaultModelConfig(effectiveAgent)?.model
        ?? this.getEffectiveModel(effectiveAgent);
      const summary = summarizePriorHistory(mainConversation(updated), {
        defaultAgent: effectiveAgent,
        defaultModel: effectiveModel,
      });
      const handler = this.handlers.get(channel);
      if (handler?.sendToRoute) {
        try {
          await handler.sendToRoute(route, summary);
          await deliverMediaExtras({
            originalText: summary,
            attachments: [],
            maxLinkLength: channelMessageLimit(channel),
            sendText: text => handler.sendToRoute!(route, text),
          });
        } catch (err) {
          this.logger.warn(`linkChat: failed to push summary to ${channel}: ${(err as Error).message}`);
        }
      }
    }
    return updated;
  }

  public unlinkChat(chatId: string, channel: ChannelKind, channelUserId: string): Chat {
    return this.chatManager.removeRoute(chatId, channel, channelUserId);
  }

  getWorkingDir(): string { return this.workingDir; }

  async switchWorkspaceByName(name: string): Promise<boolean> {
    return this.switchWorkspace(name);
  }

  /** Lazily creates and registers the synthetic 'voice' channel handler
   *  (see channels/voice.ts) the first time a voice conversation runs. */
  private getVoiceHandler(): VoiceChannelHandler {
    if (!this.voiceHandler) {
      const handler = new VoiceChannelHandler();
      handler.onMessage(this.handleMessage.bind(this));
      this.voiceHandler = handler;
      this.handlers.set('voice', handler);
    }
    return this.voiceHandler;
  }

  /** "有什么通知" — spoken summary of automation runs the user hasn't seen yet. */ // lint-allow-non-english
  private describeUnseenNotifications(): string {
    const automations = this.listAutomations();
    const unseen: { name: string; run: AutomationRun }[] = [];
    for (const automation of automations) {
      const runs = this.listAutomationRuns(automation.id, 5);
      for (const run of runs) {
        if (!run.seenAt) unseen.push({ name: automation.name, run });
      }
    }
    if (unseen.length === 0) return '没有新的通知。'; // lint-allow-non-english
    const summary = unseen
      .slice(0, 5)
      .map(({ name, run }) => `${name}${run.status === 'failed' ? '失败' : run.status === 'parked' ? '在等你回复' : '已完成'}`) // lint-allow-non-english
      .join('，'); // lint-allow-non-english
    return `你有 ${unseen.length} 条新通知：${summary}。`; // lint-allow-non-english
  }

  /**
   * Resolves the model the speech digest should use. Prefers an explicit
   * `voice.tts.digestModel` (point it at a small, fast model — digesting is
   * a tool-free text transform), else reuses the Aide model. Returns
   * undefined rather than throwing when the binding is broken, since a
   * missing digest model must degrade to the CLI path, not fail the turn.
   */
  private resolveDigestModel(agent: CodingAgent, aideModel?: ModelConfig): ModelConfig | undefined {
    const name = this.configManager?.get().voice?.tts?.digestModel;
    if (!name) return aideModel;
    try {
      return this.getModelConfig(agent, name) ?? aideModel;
    } catch (e) {
      this.logger.warn(`Voice digest model "${name}" could not be resolved, falling back: ${e}`);
      return aideModel;
    }
  }

  /**
   * Streams a speech digest of `fullReply`, handing each completed sentence
   * to `onSentence` as soon as it lands. Returns false when no streaming
   * path is available (no API credentials on the resolved model) or when the
   * stream produced nothing, so the caller can fall back to the one-shot
   * digest. Returns true after a partial stream too — those sentences have
   * already been spoken, and re-running would repeat them.
   */
  private async streamVoiceDigest(fullReply: string, onSentence: (s: string) => void): Promise<boolean> {
    let digestModel: ModelConfig | undefined;
    try {
      const { agent, model } = this.getAideAgentAndModel();
      digestModel = this.resolveDigestModel(agent, model);
    } catch (e) {
      // Aide resolution throws when a model points at an API key that
      // no longer exists. Speaking the reply undigested is a fine outcome;
      // letting this escape turns the whole turn into an error event and the
      // user hears nothing at all.
      this.logger.warn(`Voice digest model unavailable, speaking the reply as-is: ${e}`);
      return false;
    }
    if (!canRunDirectly(digestModel)) return false;

    const accumulator = new SentenceAccumulator();
    const text = await streamTextCompletion(
      buildSpeechDigestPrompt(fullReply),
      digestModel,
      (delta) => accumulator.push(delta).forEach(onSentence),
      { maxTokens: 512 },
    );
    if (!text) return false;
    accumulator.flush().forEach(onSentence);
    return true;
  }

  /**
   * Cleans up a raw dictation transcript, or returns null to keep it as-is.
   *
   * Direct API call only — no agent-CLI fallback, unlike the digest above.
   * This sits in the silence right after the user stops talking, where a
   * 5-15s process boot is not a degraded experience but a broken one, and the
   * text it would eventually improve was already good enough to paste. The
   * timeout is the user's, from `voice.polish.timeoutMs`.
   */
  async runVoicePolish(transcript: string): Promise<string | null> {
    const polish = this.configManager?.get().voice?.polish;
    if (!polish?.enabled) return null;
    if (!needsPolish(transcript)) return null;

    let model: ModelConfig | undefined;
    try {
      const { agent, model: aideModel } = this.getAideAgentAndModel();
      model = polish.model ? (this.getModelConfig(agent, polish.model) ?? aideModel) : aideModel;
    } catch (e) {
      this.logger.warn(`Voice cleanup model unavailable, keeping the raw transcript: ${e}`);
      return null;
    }
    if (!canRunDirectly(model)) return null;

    const prompt = buildVoicePolishPrompt(transcript, polish.extraInstructions);
    const raw = await runTextCompletion(prompt, model, {
      // Cleanup only ever returns the same sentence back, so the transcript's
      // own length is the budget. The floor covers short utterances, where a
      // tight cap would truncate mid-sentence and the guard would then throw
      // the whole rewrite away.
      maxTokens: Math.max(256, transcript.length),
      timeoutMs: polish.timeoutMs ?? DEFAULT_POLISH_TIMEOUT_MS,
    });
    const clean = sanitizePolished(raw, transcript);
    if (raw && !clean) {
      this.logger.warn('Voice cleanup produced text that failed its guards; keeping the raw transcript.');
    }
    return clean;
  }

  private async runVoiceDigestPrompt(fullReply: string): Promise<string | null> {
    const { agent, model } = this.getAideAgentAndModel();
    const prompt = buildSpeechDigestPrompt(fullReply);

    // Fast path — a plain HTTP call to the model API. The digest sits in the
    // worst possible spot for a voice turn: the silence after the agent has
    // finished but before Codey starts speaking. Spawning an agentic CLI
    // here costs process boot + config load + MCP init before the model is
    // even reached (5-15s); a direct call to a small model is ~1s.
    const digestModel = this.resolveDigestModel(agent, model);
    if (canRunDirectly(digestModel)) {
      const direct = await runTextCompletion(prompt, digestModel, { maxTokens: 512, timeoutMs: 20000 });
      if (direct) return direct;
      this.logger.warn('Voice digest via direct API returned nothing; falling back to the agent CLI path.');
    }

    // Fallback — no API credentials on the model (e.g. a CLI-auth setup), or
    // the direct call failed. Slower, but keeps the feature working.
    try {
      const resp = await this.runWithFallback(agent, {
        prompt,
        agent,
        model,
        // Well under the adapter's 15-minute default: a stalled digest here
        // is pure dead air, and speaking the undigested reply beats silence.
        timeout: 60000,
        context: { workingDir: this.workingDir },
        onStream: () => {},
        onThinking: () => {},
        onStatus: () => {},
      });
      if (!resp?.success) return null;
      const text = this.formatAgentResponse(resp).trim();
      return text.length > 0 ? text : null;
    } catch {
      return null;
    }
  }

  /**
   * The spoken acknowledgement for a voice turn, drawn from a written list
   * (see `pickVoiceAck`) rather than generated.
   *
   * This used to be a model call so the ack could name what you had just
   * asked. It sat on the one part of a voice turn that has to be instant — the
   * silence right after you stop talking — and when it timed out, which it
   * routinely did, it fell back to one fixed line anyway. Rotating written
   * phrases gives the same content with no wait and no repetition.
   */
  generateVoiceAck(transcript: string): string {
    const ack = pickVoiceAck(transcript, { previous: this.lastVoiceAck });
    this.lastVoiceAck = ack;
    return ack;
  }

  /** Resolves who synthesizes audio for a spoken reply. */
  private resolveTtsMode(): { tts: ResolvedVoiceTtsSettings | undefined; ttsMode: 'server' | 'client' } {
    const voice = this.configManager?.getResolvedVoiceConfig();
    const tts = voice?.tts;
    const ttsMode: 'server' | 'client' =
      tts?.enabled && tts.provider === 'api' && tts.apiKey ? 'server' : 'client';
    return { tts, ttsMode };
  }

  /**
   * Builds the sentence→(text, audio) emitter shared by /voice/converse and
   * /voice/speak. `speak` emits a sentence's text immediately and starts its
   * synthesis right away; `finish` waits for the audio queue to drain and
   * emits `done`.
   *
   * Audio events must reach the client in `seq` order, but synthesis should
   * start the instant a sentence exists — so requests are fired immediately
   * and only emission is serialized, by chaining.
   */
  private makeSpeechEmitter(
    emit: (event: VoiceConverseEvent) => void,
    ttsMode: 'server' | 'client',
    tts: { apiUrl: string; apiKey: string; apiModel: string; voiceId: string } | undefined,
  ): { speak: (sentence: string) => void; finish: () => Promise<void> } {
    let ttsDegraded = false;
    let seq = 0;
    let audioChain: Promise<void> = Promise.resolve();

    const speak = (sentence: string): void => {
      const mySeq = seq++;
      emit({ type: 'text', seq: mySeq, text: sentence });
      if (ttsMode !== 'server' || ttsDegraded || !tts) return;

      const synthesis = synthesizeSpeech(sentence, {
        apiUrl: tts.apiUrl,
        apiKey: tts.apiKey,
        apiModel: tts.apiModel,
        voiceId: tts.voiceId,
      }).then(
        (audio) => ({ ok: true as const, audio }),
        (e) => ({ ok: false as const, e }),
      );

      audioChain = audioChain.then(async () => {
        const result = await synthesis;
        // Sentences are dispatched to the synthesizer as soon as they exist,
        // so several can already be in flight when one fails. Suppress the
        // rest here rather than letting a later success through: the chain
        // runs in seq order, and a reply that switches back to the API voice
        // partway through the client's fallback voice sounds broken.
        if (ttsDegraded) return;
        if (result.ok) {
          emit({ type: 'audio', seq: mySeq, format: 'mp3', dataBase64: result.audio.toString('base64') });
        } else {
          this.logger.error(`Voice TTS synthesis failed, degrading to client-side speech: ${result.e}`);
          ttsDegraded = true;
        }
      });
    };

    const finish = async (): Promise<void> => {
      await audioChain;
      emit({ type: 'done', ttsDegraded: ttsDegraded || undefined });
    };

    return { speak, finish };
  }

  /**
   * Speaks `text` aloud without running an agent: digest (per verbosity),
   * sentence-split, stream text/audio, done.
   *
   * This is what the in-chat voice button uses. It deliberately does *not*
   * go through runVoiceConverse — a chat message has to travel the normal
   * chat path to keep that chat's context, working directory and history.
   * By the time this is called the reply already exists; all that's left is
   * saying it.
   */
  async runVoiceSpeak(
    text: string,
    emit: (event: VoiceConverseEvent) => void,
    conversationId?: string,
    /** Read exactly as given: no digest, and nothing cached for "more
     *  detail". Used for short interjections like the acknowledgement, which
     *  are already one sentence and are not the reply. */
    verbatim = false,
  ): Promise<void> {
    const { tts, ttsMode } = this.resolveTtsMode();
    emit({ type: 'start', tts: ttsMode });

    try {
      const trimmed = text.trim();
      if (!trimmed) {
        emit({ type: 'done' });
        return;
      }
      if (conversationId && !verbatim) this.voiceDigestCache.set(conversationId, trimmed);

      const { speak, finish } = this.makeSpeechEmitter(emit, ttsMode, tts);
      const verbosity = tts?.verbosity ?? 'auto';
      // Deliberately no CLI digest fallback here, unlike /voice/converse.
      // Spawning a coding agent to summarize a chat reply is slow, and its
      // output isn't reliably a summary at all — a permission notice or a
      // refusal gets spoken instead of the answer. When there's no API model
      // to digest with, just read the reply: the full text is already on
      // screen, so a plain reading is never the wrong thing.
      let spokenSentences = 0;
      const countedSpeak = (sentence: string) => { spokenSentences++; speak(sentence); };
      if (!verbatim && needsDigest(trimmed, verbosity)) {
        const streamed = await this.streamVoiceDigest(trimmed, countedSpeak);
        if (!streamed) splitIntoSentences(stripForSpeech(trimmed)).forEach(countedSpeak);
      } else {
        splitIntoSentences(stripForSpeech(trimmed)).forEach(countedSpeak);
      }
      // Silence is this feature's only unrecoverable failure and it leaves
      // nothing on screen to inspect, so record what was actually said.
      this.logger.info(
        `[voice] speak: ${trimmed.length} chars in, tts=${ttsMode}, verbatim=${verbatim}, ${spokenSentences} sentence(s) out`
      );
      if (spokenSentences === 0) {
        this.logger.warn('[voice] speak produced no sentences — nothing will be heard');
      }
      await finish();
    } catch (e) {
      emit({ type: 'error', message: String(e instanceof Error ? e.message : e) });
    }
  }

  /**
   * Runs one voice transcript through the full converse pipeline described
   * in docs/superpowers/specs/voice-converse-spec.md and streams NDJSON
   * events via `emit`. Command match short-circuits (workspace switch /
   * notifications / list workspaces); otherwise the transcript runs through
   * the normal conversation path and the reply is digested + segmented for
   * TTS. Never throws — failures become an `error` event.
   */
  async runVoiceConverse(
    transcript: string,
    conversationId: string | undefined,
    emit: (event: VoiceConverseEvent) => void,
  ): Promise<void> {
    const voiceConfig = this.configManager?.getResolvedVoiceConfig?.();
    const tts = voiceConfig?.tts;
    const ttsMode: 'server' | 'client' = tts?.enabled && tts.provider === 'api' && tts.apiKey ? 'server' : 'client';
    emit({ type: 'start', tts: ttsMode });

    try {
      const { speak, finish } = this.makeSpeechEmitter(emit, ttsMode, tts);

      const command: VoiceCommand | null = parseVoiceCommand(transcript);

      // "More detail" replays the cached pre-digest reply instead of running
      // the agent again — the digest deliberately drops detail, and this is
      // the path that gives it back.
      if (command?.type === 'more-detail') {
        const cached = conversationId ? this.voiceDigestCache.get(conversationId) : undefined;
        if (!cached) {
          const empty = /[一-鿿]/.test(transcript) ? '没有可以展开的内容。' : 'There is nothing to expand on yet.'; // lint-allow-non-english
          emit({ type: 'command', action: 'more-detail', result: empty });
          emit({ type: 'done' });
          return;
        }
        splitIntoSentences(cached).forEach(speak);
        await finish();
        return;
      }

      if (command) {
        let result = '';
        switch (command.type) {
          case 'switch-workspace': {
            const ok = await this.switchWorkspaceByName(command.workspace);
            result = ok ? `已切换到 ${command.workspace}` : `没有找到工作区 ${command.workspace}`; // lint-allow-non-english
            break;
          }
          case 'list-workspaces': {
            const names = this.getWorkspaceList();
            result = names.length > 0 ? `工作区有：${names.join('、')}` : '没有配置任何工作区。'; // lint-allow-non-english
            break;
          }
          case 'list-notifications': {
            result = this.describeUnseenNotifications();
            break;
          }
        }
        emit({ type: 'command', action: command.type, result });
        emit({ type: 'done' });
        return;
      }

      const ackText = this.generateVoiceAck(transcript);
      emit({ type: 'ack', text: ackText });

      const convId = conversationId ?? `voice-${randomUUID()}`;
      const chatId = `voice-${convId}`;
      const message: UserMessage = {
        id: randomUUID(),
        channel: 'voice',
        userId: 'voice-user',
        username: 'Voice',
        chatId,
        text: transcript,
        timestamp: Date.now(),
        conversationId: convId,
      };

      const reply = (await this.getVoiceHandler().runMessage(message)).trim();
      if (!reply) {
        emit({ type: 'error', message: 'No reply was produced for this turn.' });
        return;
      }

      this.voiceDigestCache.set(convId, reply);

      const verbosity = tts?.verbosity ?? 'auto';
      if (needsDigest(reply, verbosity)) {
        // Streaming digest: sentences go to TTS while the rest is still being
        // written, so first-sound latency is one sentence, not the whole
        // summary. Returns false when streaming isn't available at all.
        const streamed = await this.streamVoiceDigest(reply, speak);
        if (!streamed) {
          const digest = await this.runVoiceDigestPrompt(reply);
          splitIntoSentences(digest ?? reply).forEach(speak);
        }
      } else {
        splitIntoSentences(reply).forEach(speak);
      }

      await finish();
    } catch (e) {
      emit({ type: 'error', message: String(e instanceof Error ? e.message : e) });
    }
  }

  private async switchWorkspace(workspaceId: string): Promise<boolean> {
    const success = await this.workspaceManager.switchWorkspace(workspaceId);
    if (success) {
      this.workingDir = this.workspaceManager.getWorkingDir();
      this.resetSession();
      this.logger.setLogFile(this.workspaceManager.getLogPath());
      this.logger.setErrorLogFile(this.workspaceManager.getErrorLogPath());
      this.logger.info(`Switched to workspace: ${workspaceId} (dir: ${this.workingDir})`);
    }
    return success;
  }

  private resetSession(): void {
    this.agentFactory.resetSessions();
    this.contextManager.clearAllSessionAnchors();
  }

  /**
   * Drop warm CLI sessions for a bot (or all bots when name omitted)
   * across every conversation. Call after editing/deleting a bot's
   * personality so the next run rebuilds with the latest definition rather
   * than `--resume`-ing into a session bootstrapped with the old one.
   */
  /**
   * Snapshot every warm bot anchor on a conversation. Used at team
   * pause time so resume can re-warm without re-bootstrapping.
   */
  private snapshotBotAnchors(conversationId: string): Record<string, BotAnchor> | undefined {
    const win = this.contextManager.getWindow(conversationId);
    const anchors = win?.botAnchors;
    if (!anchors || Object.keys(anchors).length === 0) return undefined;
    // Shallow clone to keep the snapshot immune to later in-memory mutation.
    return Object.fromEntries(Object.entries(anchors)
      .filter(([, anchor]) => (anchor.memoryEpoch ?? 0) === (this.memoryEpoch ?? 0))
      .map(([k, v]) => [k, { ...v }]));
  }

  /** Restore previously snapshotted bot anchors onto a conversation. */
  private async rehydrateBotAnchors(
    conversationId: string,
    snapshot: Record<string, BotAnchor> | undefined,
  ): Promise<void> {
    if (!snapshot) return;
    for (const [name, anchor] of Object.entries(snapshot)) {
      if ((anchor.memoryEpoch ?? 0) !== (this.memoryEpoch ?? 0)) continue;
      await this.contextManager.setBotAnchor(conversationId, name, anchor);
    }
  }

  public async invalidateMemorySessions(): Promise<void> {
    this.memoryEpoch = (this.memoryEpoch ?? 0) + 1;
    for (const chat of this.chatManager.list(undefined, { includeAutomation: true })) {
      this.chatManager.clearSessionAnchor(chat.id);
      if (chat.pendingTeam?.botAnchors) {
        delete chat.pendingTeam.botAnchors;
        this.chatManager.setPendingTeam(chat.id, chat.pendingTeam);
      }
      for (const task of chat.tasks ?? []) {
        if (!task.pendingTeam?.botAnchors) continue;
        delete task.pendingTeam.botAnchors;
        this.chatManager.setPendingTeam(chat.id, task.pendingTeam, task.id);
      }
    }
    await Promise.all(this.contextManager.listConversationIds().flatMap(id => [
      this.contextManager.clearSessionAnchor(id),
      this.contextManager.clearAllBotAnchorsForWindow(id),
    ]));
  }

  invalidateBotSessions(botName?: string): void {
    if (botName) {
      this.contextManager.clearBotAnchorEverywhere(botName);
    } else {
      // No specific bot — drop all bot anchors on every window.
      for (const id of this.contextManager.listConversationIds()) {
        void this.contextManager.clearAllBotAnchorsForWindow(id);
      }
    }
  }

  /**
   * Decide how to call the agent for this turn. Resume mode: the same agent
   * already has a warm CLI session for this conversation → send only the
   * current prompt, attach the agent's resume flag. Bootstrap mode: cold
   * start, agent change, or no warm anchor → build a full-history prompt.
   *
   * claude-code lets us pre-allocate a UUID and pin it via `--session-id`,
   * so we know the id before the run. codex and opencode generate the id
   * themselves; the adapters surface it via `response.sessionId` and the
   * gateway records it in `commitSessionAnchor` post-run.
   */
  private prepareAgentTurn(
    ctxWindow: ContextWindow,
    agent: CodingAgent,
    rawPrompt: string,
    memoryContext: string | undefined,
  ): { prompt: string; resumeSessionId?: string; newSessionId?: string } {
    const anchor = ctxWindow.sessionAnchor;
    if (anchor && anchor.agent === agent) {
      return { prompt: [memoryContext, rawPrompt].filter(Boolean).join('\n\n'), resumeSessionId: anchor.sessionId };
    }
    const bootstrap: { prompt: string; newSessionId?: string } = {
      prompt: this.contextManager.buildPrompt(ctxWindow.id, rawPrompt, memoryContext),
    };
    if (agent === 'claude-code') {
      // claude-code accepts a pre-allocated UUID via `--session-id`.
      bootstrap.newSessionId = randomUUID();
    }
    return bootstrap;
  }

  /**
   * After a turn completes, persist or invalidate the session anchor.
   *
   * - claude-code success → store the pre-allocated `newSessionId`.
   * - codex / opencode success → store the id the CLI emitted on the run
   *   (returned via `response.sessionId`).
   * - Resume run that succeeded → leave the existing anchor alone.
   * - Run by a different agent than the current anchor → drop the anchor so
   *   the next turn for the previous agent re-bootstraps with the
   *   cross-agent history.
   */
  private async commitSessionAnchor(
    ctxWindow: ContextWindow,
    agent: CodingAgent,
    response: AgentResponse,
    newSessionId: string | undefined,
    resumed: boolean,
    memoryEpoch: number,
  ): Promise<void> {
    if (!response.success || memoryEpoch !== (this.memoryEpoch ?? 0)) return;

    if (resumed) {
      // Anchor already correct — nothing to do.
      return;
    }

    const anchorId = newSessionId ?? response.sessionId;
    if (anchorId) {
      await this.contextManager.setSessionAnchor(ctxWindow.id, {
        agent,
        sessionId: anchorId,
      });
    } else if (ctxWindow.sessionAnchor && ctxWindow.sessionAnchor.agent !== agent) {
      // Different agent ran successfully but didn't surface a session id —
      // invalidate the stale anchor so a later turn re-bootstraps.
      await this.contextManager.clearSessionAnchor(ctxWindow.id);
    }
  }

  async start(): Promise<void> {
    this.startTime = Date.now();
    this.logger.info('Starting Codey...');

    // Sweep ~/.codey/tmp of day-old scratch files. The same sweep rides along
    // with every temp-file write, but that only fires while something is
    // actively writing — a leftover from a crashed run would otherwise sit
    // there until the next one.
    pruneCodeyTmp();
    // Keep 90 days of usage so the log can't grow without bound.
    pruneUsage(90 * 24 * 60 * 60 * 1000);

    // Load workspace and bots
    await this.workspaceManager.load();
    this.workingDir = this.workspaceManager.getWorkingDir();
    this.logger.setLogFile(this.workspaceManager.getLogPath());
    this.logger.setErrorLogFile(this.workspaceManager.getErrorLogPath());

    // Start configured channels (telegram/discord/imessage)
    await this.reconcileChannels({}, this.config.channels);

    // Start context cleanup interval
    this.conversationCleanupInterval = setInterval(() => {
      const ctxCleaned = this.contextManager.cleanup();
      if (ctxCleaned > 0) {
        this.logger.debug(`Cleaned up ${ctxCleaned} expired context windows`);
      }
    }, 60000); // Every minute

    this.logger.info(`Started on port ${this.config.port}`);

    // Send startup notification to all active channels
    await this.sendStartupNotification();

    // Automations: hidden-chat scheduler + engine, wired last so channels/chat
    // manager are already up.
    this.initAutomations();
  }

  /** Base dir mirrors workspace.ts: CODEY_HOME override, else ~/.codey. */
  private codeyHome(): string {
    return process.env.CODEY_HOME ?? path.join(os.homedir(), '.codey');
  }

  /**
   * Codey versions that ran a standalone gateway kept this lock file. Nothing
   * reads it now, so it is deleted. But if one of those gateways is still
   * running, it schedules from its own clock and would run a slot beside this
   * process: say so once, because only the user can stop it.
   */
  private clearOldSchedulerLock(file: string): void {
    try {
      const lock = JSON.parse(fs.readFileSync(file, 'utf8'));
      const beatAgo = Date.now() - Number(lock?.heartbeatAt);
      const pid = lock?.pid;
      if (Number.isInteger(pid) && pid > 0 && pid !== process.pid
        && Math.abs(beatAgo) <= 90_000 && pidAlive(pid)) {
        this.logger.warn(`[automations] an old Codey gateway (pid ${pid}) is still running. `
          + 'Stop it, or scheduled automations may run twice.');
      }
    } catch { /* absent or unreadable */ }
    try { fs.unlinkSync(file); } catch { /* not there */ }
  }

  private initAutomations(): void {
    const base = this.codeyHome();
    this.automationStore = new AutomationStore(base);
    this.clearOldSchedulerLock(path.join(base, 'automation-scheduler.lock'));
    this.automationEngine = new AutomationEngine({
      store: this.automationStore,
      scheduler: new AgentCronScheduler(
        path.join(base, 'agent-cron'), (msg) => this.logger.info(`[automations] ${msg}`)),
      runTarget: (a, runId) => this.runAutomationTurn(a, renderBrief(a.brief, a.params), { runId }),
      resumeTarget: (a, answer, runId) => this.runAutomationTurn(a, answer, { resume: true, runId }),
      report: (a, run) => this.deliverAutomationReport(a, run),
      onEvent: (ev) => { try { this.automationEventListener?.(ev); } catch { /* swallow */ } },
      log: (msg) => this.logger.info(`[automations] ${msg}`),
    });
    this.automationEngine.start();
    this.automationDryRuns = new DryRunManager({
      execute: (target, prompt) => this.runDryRunPrompt(target, prompt),
      classify: (output) => classifyDryRun(output, this.getAideOptions()),
      teamContext: (_workspaceName, teamName) => {
        const team = (this.configManager?.getTeams() ?? {})[teamName];
        if (!team) return undefined;
        const members = Array.isArray(team) ? team : team.members;
        const wm = this.workspaceManager.getBotManager();
        const personas = members.map(m => {
          const w = wm.getBot(m);
          return w
            ? `### ${m}\n${w.personality.role}`.trim()
            : `### ${m}\n(bot definition not found)`;
        }).join('\n\n');
        return `Team config:\n${JSON.stringify(team, null, 2)}\n\nBot roles:\n${personas}`;
      },
      onResult: (automationId, verdict) => this.onDryRunResult(automationId, verdict),
      log: (msg) => this.logger.info(`[automations] ${msg}`),
    });
    this.automationChats = new AutomationChatManager({
      turn: (messages, draft, context) => automationChatTurn(messages, draft, context, this.getAideOptions()),
      context: () => ({
        workspaces: this.getWorkspaceList(),
        teams: Object.keys(this.configManager?.getTeams() ?? {}),
        agents: ['claude-code', 'opencode', 'codex', 'pi', 'cursor', 'grok'] as CodingAgent[],
        models: (this.configManager?.listModels() ?? this.config.models ?? []).map(m => m.model),
        tz: Intl.DateTimeFormat().resolvedOptions().timeZone,
        nowIso: new Date().toString(),
      }),
    });
  }

  /** The hidden system chat an automation executes in (created lazily). */
  private async ensureAutomationChat(a: Automation): Promise<string> {
    // Re-read from disk before deciding the chat is missing: a second Codey
    // process on the same home (a dev build beside the installed app) may have
    // created it, and we'd otherwise create a duplicate and clobber a.chatId.
    if (a.chatId) this.chatManager.reload(a.chatId);
    if (a.chatId && this.chatManager.get(a.chatId)) return a.chatId;
    const selection = a.target.kind === 'team'
      ? { type: 'team' as const, name: a.target.teamName }
      : { type: 'none' as const };
    const chat = this.chatManager.create({
      workspaceName: a.target.workspaceName,
      title: `Automation: ${a.name}`,
      selection,
      kind: 'automation',
      agent: a.target.kind === 'prompt' ? a.target.agent : undefined,
      model: a.target.kind === 'prompt' ? a.target.model : undefined,
    });
    this.automationStore!.update(a.id, { chatId: chat.id }, Date.now());
    return chat.id;
  }

  /**
   * One headless turn: send `text` into the automation's hidden chat with a
   * collecting sink, then decide parked/success from the persisted chat state.
   * Resume is the same call — sendToChat's pendingTeam continuation handles it.
   */
  private async runAutomationTurn(a: Automation, text: string, opts?: { resume?: boolean; runId?: string }): Promise<TargetResult> {
    // Refresh before the pendingTeam handling below: if another Codey process
    // on the same home parked this run, its pendingTeam is only on disk. Without
    // it the answer would be dispatched as a fresh team task (and its persist
    // would clobber the parked state).
    if (a.chatId) this.chatManager.reload(a.chatId);
    const chatId = await this.ensureAutomationChat(a);
    // Fresh runs must not inherit a stale pendingTeam: the engine can mark a
    // parked run failed (7-day expiry) or consume it via a failed resume (e.g.
    // sendToChat throws before its own pendingTeam clear) WITHOUT the chat's
    // pause state being cleared. Left in place, the next fresh brief would be
    // treated by sendToChat as the "answer" to that dead question and fed into
    // the team-resume continuation. Resume turns keep it — that continuation
    // IS the resume mechanism.
    if (!opts?.resume && this.chatManager.get(chatId)?.pendingTeam) {
      this.chatManager.setPendingTeam(chatId, null);
    }
    // Headless — the response comes from the return value, but the event
    // stream is the run's activity log (tool calls, bot steps, errors).
    const runId = opts?.runId;
    const sink: ChatStreamSink = runId
      ? (e) => {
          const line = formatRunLogEvent(e, Date.now());
          if (!line) return;
          try { this.automationStore?.appendRunLog(a.id, runId, line); } catch { /* logging must never fail the run */ }
        }
      : () => { /* dry-run and other unlogged turns */ };
    const logSandbox = (detail: string) => {
      this.logger.info(`[automations] ${a.name}: sandbox ${detail}`);
      if (runId) {
        try { this.automationStore?.appendRunLog(a.id, runId, sandboxLogLine(Date.now(), detail)); }
        catch { /* logging must never fail the run */ }
      }
    };
    let parked: ParkedInfo | null = null;
    try {
      // A resume continues the parked run's turn, so it must land in the same
      // checkout that asked the question — provisioning is a fresh-run step.
      if (a.target.sandbox && !opts?.resume) {
        await openSandbox(this.automationSandboxOps(a, chatId, logSandbox), a.name, runId ?? randomUUID());
      }
      const { response, error } = await this.sendToChat(chatId, text, sink);
      if (error) return { output: response, error };
      parked = detectParked(this.chatManager.get(chatId), a.target, response);
      return parked ? { output: response, parked } : { output: response };
    } catch (err) {
      return { output: '', error: (err as Error).message };
    } finally {
      // A parked run is still live: its sandbox has to survive until the
      // question is answered (or the parked run expires and the next fresh
      // run replaces the binding).
      if (a.target.sandbox && !parked) await closeSandbox(this.automationSandboxOps(a, chatId, logSandbox));
    }
  }

  private automationSandboxOps(a: Automation, chatId: string, log: (detail: string) => void): SandboxOps {
    return {
      isGitWorkspace: () => isGitWorkspace(this.resolveWorkspaceWorkingDir(a.target.workspaceName)),
      provision: (worktreeName) => provisionChatWorktree({
        workspaceWorkingDir: this.resolveWorkspaceWorkingDir(a.target.workspaceName),
        worktreeName,
      }).then(workspace => ({ ...workspace, memoryInheritance: 'pending' as const })),
      bind: (workspace) => { this.chatManager.setChatWorkspace(chatId, workspace); },
      current: () => this.chatManager.get(chatId)?.chatWorkspace,
      discard: (workspace) => discardDisposableWorktree(workspace),
      unbind: () => { this.chatManager.clearChatWorkspace(chatId); },
      log,
    };
  }

  /** Post the run summary to report.channel if configured. Returns failure text. */
  private async deliverAutomationReport(a: Automation, run: AutomationRun): Promise<string | undefined> {
    if (!a.report.channel) return undefined;
    const channel = a.report.channel.platform as ChannelType;
    const handler = this.handlers.get(channel);
    if (!handler) return `channel ${a.report.channel.platform} not connected in this process`;
    try {
      await this.sendResponse({ chatId: a.report.channel.target, channel, text: formatRunSummary(a, run) });
      return undefined;
    } catch (err) {
      return (err as Error).message;
    }
  }

  /**
   * One-shot no-act agent run for the authoring dry-run. Deliberately NOT
   * skipPermissions: headless default-deny is the belt to the preamble's
   * suspenders - the agent can read the workspace but a stray write attempt
   * is refused rather than executed.
   */
  private async runDryRunPrompt(target: Automation['target'], prompt: string): Promise<string> {
    const workspaceName = target.workspaceName;
    // workspaceName is LLM output; a hallucinated name must fail visibly
    // (DryRunManager maps the throw to an 'error' verdict) instead of
    // silently dry-running against the gateway's own working dir.
    if (!this.getWorkspaceList().includes(workspaceName)) {
      throw new Error(`Unknown workspace: ${workspaceName}`);
    }
    const workingDir = this.resolveWorkspaceWorkingDir(workspaceName);
    // A prompt automation may override both agent and model. The check must
    // use that same execution configuration or its verdict is misleading.
    // Team checks remain a no-act analysis run with the gateway default; the
    // team definition is already inlined into the prompt above.
    const agent = target.kind === 'prompt' && target.agent ? target.agent : this.getDefaultAgent();
    const model = target.kind === 'prompt' && target.model
      ? this.getModelConfig(agent, target.model)
      : this.getDefaultModelConfig(agent);
    // Plain agentFactory.run, not runWithFallback: fallback churn is not
    // wanted for a background nicety - a failure just becomes an 'error'
    // verdict in the authoring panel.
    const response = await this.agentFactory.run(agent, {
      prompt,
      agent,
      model,
      context: { workingDir },
    });
    if (!response.success) throw new Error(response.error || 'dry-run agent failed');
    return response.output;
  }

  /** Emit an automation event without letting a listener failure escape. */
  private emitAutomationEvent(ev: AutomationEvent): void {
    try { this.automationEventListener?.(ev); }
    catch { /* swallow - listener failures must not break automations */ }
  }

  /** Start an advisory background dry run for an already-persisted automation. */
  private startAutomationCheck(a: Automation): void {
    const check: AutomationCheck = { status: 'pending', at: Date.now() };
    this.automationStore?.setCheck(a.id, check);
    this.emitAutomationEvent({ type: 'automation-check', automationId: a.id, check });
    this.automationDryRuns?.start(a.id, {
      name: a.name, target: a.target, brief: a.brief, params: a.params,
    });
  }

  /** Persist a dry-run verdict and tell the renderer. Purely advisory - the
   *  automation has been saved and runnable since before this started. */
  private onDryRunResult(automationId: string, verdict: DryRunVerdict): void {
    // Deleted while the run was in flight: nothing left to annotate.
    if (!this.automationStore?.get(automationId)) return;
    const check = verdictToCheck(verdict, Date.now());
    this.automationStore.setCheck(automationId, check);
    this.emitAutomationEvent({ type: 'automation-check', automationId, check });
  }

  // ---- Automations public API ----

  listAutomations(): Automation[] { return this.automationStore?.list() ?? []; }
  getAutomation(id: string): Automation | undefined { return this.automationStore?.get(id); }
  createAutomation(draft: Parameters<AutomationStore['create']>[0]): Automation {
    this.validateAutomationTargetReferences(draft.target);
    return this.requireAutomationStore().create(draft, Date.now());
  }
  updateAutomation(id: string, patch: Partial<Automation>): Automation {
    // A target change invalidates the hidden chat: its selection, workspace,
    // and agent/model overrides were frozen at creation from the OLD target.
    // Delete that chat and clear chatId so the next run lazily creates a
    // fresh one matching the new target. (store.update Object.assigns the
    // patch, so chatId becomes undefined and JSON.stringify drops the key
    // from the persisted document.)
    const prev = this.requireAutomationStore().get(id);
    const targetChanged = !!patch.target && JSON.stringify(patch.target) !== JSON.stringify(prev?.target);
    if (patch.target) this.validateAutomationTargetReferences(patch.target);
    if (targetChanged) {
      if (prev?.chatId) {
        // reload first so a chat created by the other process is deletable.
        this.chatManager.reload(prev.chatId);
        try { this.chatManager.delete(prev.chatId); } catch { /* already gone */ }
      }
      patch = { ...patch, chatId: undefined };
    }
    // Renderer edits commonly change only notification policy. Preserve a
    // configured channel instead of replacing the entire report object.
    if (patch.report && prev?.report) patch = { ...patch, report: { ...prev.report, ...patch.report } };
    return this.requireAutomationStore().update(id, patch, Date.now());
  }
  deleteAutomation(id: string): void {
    const a = this.requireAutomationStore().get(id);
    if (!a) throw new Error(`Automation not found: ${id}`);
    this.automationDryRuns?.cancel(id);
    if (a.chatId) {
      this.chatManager.reload(a.chatId);
      try { this.chatManager.delete(a.chatId); } catch { /* already gone */ }
    }
    this.requireAutomationStore().delete(id);
  }
  setAutomationEnabled(id: string, enabled: boolean): Automation {
    return this.requireAutomationStore().setEnabled(id, enabled, Date.now());
  }
  listAutomationRuns(id: string, limit?: number): AutomationRun[] {
    return this.automationStore?.listRuns(id, limit) ?? [];
  }
  markAutomationRunSeen(id: string, runId: string): void {
    this.automationStore?.markSeen(id, runId, Date.now());
  }
  /** Records that an OS notification was fired, so a relaunch inside the
   *  unseen window doesn't announce the same run twice. */
  markAutomationRunNotified(id: string, runId: string): void {
    this.automationStore?.markNotified(id, runId, Date.now());
  }
  /** Per-run activity log (tool calls, bot steps), or undefined if none. */
  getAutomationRunLog(id: string, runId: string): string | undefined {
    return this.automationStore?.readRunLog(id, runId);
  }
  runAutomationNow(id: string): Promise<AutomationRun | null> {
    return this.requireAutomationEngine().runNow(id, 'manual');
  }
  /** Chat this automation's runs execute in (created lazily) — lets the Mac
   *  app open it to monitor a run's progress while it streams. */
  ensureAutomationRunChat(id: string): Promise<string> {
    const a = this.requireAutomationStore().get(id);
    if (!a) throw new Error(`Automation not found: ${id}`);
    return this.ensureAutomationChat(a);
  }
  resumeAutomationRun(id: string, runId: string, answer: string): Promise<AutomationRun> {
    return this.requireAutomationEngine().resume(id, runId, answer);
  }
  startAutomationChat(mode: 'create' | 'edit', automationId?: string): ChatStep {
    const mgr = this.requireAutomationChats();
    if (mode !== 'edit') return mgr.start('create');
    const a = this.requireAutomationStore().get(automationId ?? '');
    if (!a) throw new Error(`Automation not found: ${automationId}`);
    return mgr.start('edit', {
      name: a.name,
      target: a.target,
      schedule: a.schedule,
      notify: a.report.notify,
      brief: a.brief,
      params: a.params,
    }, a.id);
  }
  sendAutomationChat(sessionId: string, text: string): Promise<ChatStep> {
    return this.requireAutomationChats().send(sessionId, text);
  }
  patchAutomationChat(sessionId: string, patch: Parameters<AutomationChatManager['patch']>[1]): ChatStep {
    return this.requireAutomationChats().patch(sessionId, patch);
  }
  saveAutomationChat(sessionId: string): Automation {
    const { mode, sourceAutomationId, draft } = this.requireAutomationChats().finalize(sessionId);
    const payload = {
      name: draft.name!.trim(), target: draft.target!, brief: draft.brief!.trim(),
      params: draft.params ?? {}, schedule: draft.schedule,
      report: { notify: draft.notify ?? 'none' },
    };
    // Read the pre-edit record first: the fingerprint comparison is what keeps
    // a rename or reschedule from costing the user a fresh agent run.
    const prev = mode === 'edit' ? this.automationStore?.get(sourceAutomationId!) : undefined;
    const saved = mode === 'edit'
      ? this.updateAutomation(sourceAutomationId!, payload)
      : this.createAutomation({ ...payload, enabled: true });
    this.cancelAutomationChat(sessionId);
    // Advisory only: the automation is already persisted, so a failure to
    // record or start the check must never surface as a failed save.
    if (needsRecheck(prev, saved)) {
      try { this.startAutomationCheck(saved); }
      catch (err) { this.logger.info(`[automations] could not start check for ${saved.id}: ${(err as Error).message}`); }
    }
    return saved;
  }

  /** Re-arm the advisory dry run for a saved automation (banner "Re-run"). */
  recheckAutomation(id: string): void {
    const a = this.requireAutomationStore().get(id);
    if (!a) throw new Error(`Automation not found: ${id}`);
    this.startAutomationCheck(a);
  }

  /** Clear the advisory check and drop any in-flight verdict (banner "Dismiss"). */
  dismissAutomationCheck(id: string): void {
    this.automationDryRuns?.cancel(id);
    this.requireAutomationStore().setCheck(id, undefined);
    this.emitAutomationEvent({ type: 'automation-check', automationId: id });
  }
  cancelAutomationChat(sessionId: string): void {
    this.automationChats?.cancel(sessionId);
  }
  setAutomationEventListener(fn: (ev: AutomationEvent) => void): void {
    this.automationEventListener = fn;
  }

  private validateAutomationTargetReferences(target: Automation['target']): void {
    if (!this.getWorkspaceList().includes(target.workspaceName)) {
      throw new Error(`Unknown automation workspace: ${target.workspaceName}`);
    }
    if (target.kind === 'team' && !(target.teamName in (this.configManager?.getTeams() ?? {}))) {
      throw new Error(`Unknown automation team: ${target.teamName}`);
    }
  }

  private requireAutomationStore(): AutomationStore {
    if (!this.automationStore) throw new Error('Automations not initialized (gateway not started)');
    return this.automationStore;
  }
  private requireAutomationEngine(): AutomationEngine {
    if (!this.automationEngine) throw new Error('Automations not initialized (gateway not started)');
    return this.automationEngine;
  }
  private requireAutomationChats(): AutomationChatManager {
    if (!this.automationChats) throw new Error('Automations not initialized (gateway not started)');
    return this.automationChats;
  }

  public resolveChatWorkingDir(chat: Chat): string {
    if (chat.executionMode === 'isolated-worktree') {
      const isolatedDir = chat.chatWorkspace?.workingDir;
      if (isolatedDir && fs.existsSync(isolatedDir)) return isolatedDir;
      throw new Error(isolatedDir
        ? `Chat workspace is missing: ${isolatedDir}`
        : `Chat workspace has not been provisioned: ${chat.id}`);
    }
    if (chat.workingDirOverride) {
      if (fs.existsSync(chat.workingDirOverride)) return chat.workingDirOverride;
      throw new Error(`Selected checkout is no longer available: ${chat.workingDirOverride}. Choose another branch or worktree before continuing.`);
    }
    if (chat.botChat) {
      fs.mkdirSync(chat.botChat.homeDir, { recursive: true });
      return chat.botChat.homeDir;
    }
    return this.resolveWorkspaceWorkingDir(chat.workspaceName);
  }

  /**
   * Point a workspace at its project folder's new location (renamed or moved
   * outside Codey). Agent sessions of the chats that run in that folder are
   * dropped: Claude Code and pi file them under the old path, so a resume
   * would miss; the next turn starts fresh from the chat's own history.
   */
  async setWorkspaceFolder(workspaceName: string, dir: string): Promise<string> {
    const resolved = await this.workspaceManager.setWorkspaceWorkingDir(workspaceName, dir);
    if (workspaceName === this.workspaceManager.getCurrentWorkspace()) this.workingDir = resolved;
    for (const chat of this.chatManager.list(workspaceName, { includeAutomation: true })) {
      if (chat.executionMode === 'isolated-worktree' || chat.workingDirOverride || chat.botChat) continue;
      this.chatManager.clearSessionAnchor(chat.id);
    }
    return resolved;
  }

  /** workspace.json workingDir if present, else the gateway working dir. */
  private resolveWorkspaceWorkingDir(workspaceName: string): string {
    const workspacesRoot = this.workspaceManager.getWorkspacesRoot();
    const wsConfigPath = path.join(workspacesRoot, workspaceName, 'workspace.json');
    if (fs.existsSync(wsConfigPath)) {
      try {
        const wsConfig = JSON.parse(fs.readFileSync(wsConfigPath, 'utf-8'));
        if (wsConfig.workingDir) return wsConfig.workingDir;
      } catch { /* fall through */ }
    }
    return this.workingDir;
  }

  private async sendStartupNotification(): Promise<void> {
    const linkedChats = this.chatManager.list().filter(c => c.routes && c.routes.length > 0);

    for (const chat of linkedChats) {
      const workingDir = this.resolveChatWorkingDir(chat);
      const text = [
        `Codey is online`,
        ``,
        `Chat: ${chat.title}`,
        `Workspace: ${chat.workspaceName}`,
        `Working dir: ${workingDir}`,
      ].join('\n');

      for (const route of chat.routes!) {
        const handler = this.handlers.get(route.channel);
        if (!handler?.sendToRoute) continue;
        try {
          await handler.sendToRoute(route, text);
        } catch (error) {
          this.logger.error(`Error sending startup notification to ${route.channel}:${route.channelChatId}: ${error}`);
        }
      }
    }
  }

  async stop(): Promise<void> {
    this.logger.info('Stopping...');
    if (this.conversationCleanupInterval) {
      clearInterval(this.conversationCleanupInterval);
      this.conversationCleanupInterval = undefined;
    }
    // Note: engine.stop() does not await in-flight runs and closes the
    // scheduler immediately (accepted v1 risk).
    this.automationEngine?.stop();
    this.contextManager.shutdown();
    for (const handler of this.handlers.values()) {
      await handler.stop();
    }
  }

  getHealthStatus() {
    return {
      status: this.errors > 10 ? 'degraded' : 'healthy',
      uptime: Math.floor((Date.now() - this.startTime) / 1000),
      timestamp: new Date().toISOString(),
      channels: {
        telegram: this.handlers.has('telegram'),
        discord: this.handlers.has('discord'),
        imessage: this.handlers.has('imessage'),
      },
      stats: {
        messagesProcessed: this.messagesProcessed,
        activeConversations: 0, // Could track this
        errors: this.errors,
      },
    };
  }

  private async handleMessage(messageParam: UserMessage): Promise<void> {
    let message = messageParam;

    // Skip if already processing
    if (this.processingMessages.has(message.id)) {
      return;
    }

    // Pre-rate-limit: detect a paused team waiting on this chat's user.
    // Resume answers must bypass the cooldown — otherwise a quick reply to a
    // bot's question would be dropped silently.
    const pendingChatId = this.resolveChatId(message.channel, message.userId) ?? message.chatId;
    const pendingChat = this.chatManager.get(pendingChatId);
    const pending = pendingChat?.pendingTeam;
    const isSlash = message.text.trimStart().startsWith('/');
    const isPausedAnswer = !!pending && !isSlash;

    // Check rate limit (keyed by Codey chat id when available, else by user id)
    if (!isPausedAnswer) {
      const cooldownKey = this.cooldownKeyFor(message);
      if (!this.checkAndSetRateLimit(cooldownKey, message)) {
        return;
      }
    }

    this.processingMessages.add(message.id);
    this.messagesProcessed++;

    try {
      this.logger.info(`[INPUT] ${message.channel}/${message.username}: ${message.text}`);

      // Digit → option resolution for choice questions (works for both pendingTeam
      // and plain-chat lastAskedOptions). Mutates `message.text` so downstream
      // handling sees the resolved option string.
      const pendingOpts = pendingChat?.pendingTeam?.options ?? pendingChat?.lastAskedOptions?.options;
      if (pendingOpts && pendingOpts.length > 0) {
        const resolved = resolveChoiceDigit(message.text, pendingOpts);
        if (resolved !== null) {
          message = { ...message, text: resolved };
        }
      }

      // Clear lastAskedOptions on ANY user message (button click / digit / free text).
      if (pendingChat?.lastAskedOptions) {
        this.chatManager.clearLastAskedOptions(pendingChat.id);
      }

      // ── Pending skill suggestion (channel surface) ──────────
      // Precedence mirrors the chat surface (sendToChat): a paused team's
      // question wins — when `pending` is set this message is the user's
      // answer to the team, so leave the suggestion persisted for later.
      // Slash turns also leave it pending rather than silently dropping it;
      // any other non-yes/no reply still clears it below.
      const pendingSkillKey = `${message.channel}:${message.chatId}`;
      const pendingSkillEntry = this.pendingSkillSuggestions.get(pendingSkillKey);
      if (pendingSkillEntry && !pending && !isSlash) {
        const pendingSkill = pendingSkillEntry.suggestion;
        const reply = message.text.trim().toLowerCase();
        const renameMatch = reply.match(/^rename\s+([a-z][a-z0-9-]{2,38})$/);
        if (reply === 'yes' || renameMatch) {
          // Save into the workspace the suggestion was distilled in — the
          // active workspace may have changed since it was surfaced.
          const saved = await this.savePlaybookSkill(pendingSkillEntry.workspaceName, pendingSkill, renameMatch?.[1]);
          if ('error' in saved) {
            // Keep the suggestion pending so the user can pick another name.
            await this.sendResponse({ chatId: message.chatId, channel: message.channel, text: saved.error });
            return;
          }
          this.pendingSkillSuggestions.delete(pendingSkillKey);
          await this.sendResponse({
            chatId: message.chatId,
            channel: message.channel,
            text: `✅ Skill **${saved.name}** saved for every project. Your coding agent will use it when it fits. See all with \`/skills\`.`,
          });
          return;
        }
        if (reply === 'no') {
          const store = await this.resolveSkillStore(pendingSkillEntry.workspaceName);
          store.rejectSuggestion(pendingSkill.name, pendingSkill.description);
          this.pendingSkillSuggestions.delete(pendingSkillKey);
          await this.sendResponse({
            chatId: message.chatId,
            channel: message.channel,
            text: `Got it — I won't suggest "${pendingSkill.name}" again.`,
          });
          return;
        }
        // Any other reply: drop the suggestion and fall through to normal handling.
        this.pendingSkillSuggestions.delete(pendingSkillKey);
      }

      // ── Explicit skill invocation: /skill <name> <task> ─────
      // Captures the invoke into a local carried WITH this turn (through
      // processPrompt → queue payload → runOneTurn), and rewrites the message
      // to the RAW task, so context/memory record the user's text and the run
      // path applies the skill exactly once — even with autoApply off.
      // Subcommands are excluded — parseCommand handles those.
      let skillInvoke: SkillInvoke | undefined;
      const invokeMatch = message.text.match(/^\/skill\s+(?!forget\b|restore\b|rollback\b|history\b)(\S+)\s+([\s\S]+)/i);
      if (invokeMatch) {
        if (!this.configManager?.getSkillsConfig()?.enabled) {
          await this.sendResponse({
            chatId: message.chatId,
            channel: message.channel,
            text: 'Skills are disabled.',
          });
          return;
        }
        const task = invokeMatch[2].trim();
        if (task.startsWith('/')) {
          await this.sendResponse({
            chatId: message.chatId,
            channel: message.channel,
            text: 'Usage: /skill <name> <task> — the task can\'t start with "/".',
          });
          return;
        }
        const name = invokeMatch[1].toLowerCase();
        const skill = await this.findActiveSkill(name);
        if (!skill) {
          await this.sendResponse({
            chatId: message.chatId,
            channel: message.channel,
            text: `Skill "${name}" not found. Use /skills to list active skills.`,
          });
          return;
        }
        skillInvoke = { skill, task };
        message = { ...message, text: task }; // raw task; run path applies the skill
      }

      if (pending) {
        if (isSlash) {
          try { this.chatManager.setPendingTeam(pendingChatId, null); } catch (_) { /* ignore */ }
          await this.sendResponse({
            chatId: message.chatId,
            channel: message.channel,
            text: renderCancelNotice(pending),
          });
          // fall through to normal command handling
        } else {
          try { this.chatManager.setPendingTeam(pendingChatId, null); } catch (_) { /* ignore */ }
          const handler = this.handlers.get(message.channel);
          const emitter = new ChannelEmitter(
            (r) => this.sendResponse(r),
            handler?.streamText ? (t: string) => handler.streamText!(t) : undefined,
            message.chatId, message.channel,
          );
          await this.resumeTeamFromAnswer(
            pendingChatId,
            pendingChatId === message.chatId ? `${message.channel}-${message.chatId}` : `chat-${pendingChatId}`,
            pending,
            message.text,
            emitter,
          );
          return;
        }
      }

      // Parse command
      const parsed = this.parseCommand(message.text);

      // Handle built-in commands
      if (parsed.command) {
        await this.handleCommand(message, parsed);
        return;
      }

      // Process as prompt
      await this.processPrompt(message, parsed, skillInvoke);

    } catch (error) {
      this.errors++;
      this.logger.error(`Error handling message: ${error}`);
      await this.sendResponse({
        chatId: message.chatId,
        channel: message.channel,
        text: `❌ Error: ${error instanceof Error ? error.message : 'Unknown error'}`,
      });
    } finally {
      this.processingMessages.delete(message.id);
    }
  }

  private cooldownKeyFor(message: UserMessage): string {
    if (this.isPairableChannel(message.channel)) {
      const binding = this.pairingStore.findByChannelUser(message.channel, message.userId);
      if (binding?.currentChatId) return `chat:${binding.currentChatId}`;
    }
    return `user:${message.userId}`;
  }

  private checkAndSetRateLimit(userId: string, message: UserMessage): boolean {
    if (this.checkRateLimit(userId)) {
      this.userCooldowns.set(userId, Date.now());
      return true;
    }
    
    this.sendResponse({
      chatId: message.chatId,
      channel: message.channel,
      text: '⏳ Please wait a moment before sending another request.',
    });
    return false;
  }

  /** Resolve which Codey Chat this channel message belongs to. */
  private resolveChatId(channel: ChannelType, userId: string): string | undefined {
    if (!this.isPairableChannel(channel)) return undefined;
    const byRoute = this.chatManager.findByRoute(channel, userId);
    if (byRoute) return byRoute.id;
    // 2. Per-user pairing `currentChatId` — multi-Chat /switch shortcut.
    const binding = this.pairingStore.findByChannelUser(channel, userId);
    if (binding?.currentChatId) return binding.currentChatId;
    return undefined;
  }

  /**
   * A channel turn with no Codey chat behind it is INVISIBLE in the Mac app:
   * it runs on the plain-conversation path, persists no chat record, and emits
   * no chat events, so the reply exists only in the chat platform. That is the
   * default state right after a bot token is configured — pairing (`/pair`) or
   * a Mac-side link is what normally creates the chat, and until then the two
   * surfaces silently disagree about what happened.
   *
   * So: give every pairable-channel user a chat on their first prompt. The
   * route makes `resolveChatId` find it from then on (no second chat is ever
   * created), and it becomes the binding's current chat when a pairing exists.
   */
  private async ensureChannelChat(
    channel: 'telegram' | 'discord' | 'imessage',
    userId: string,
    channelChatId: string,
  ): Promise<string | undefined> {
    try {
      const binding = this.pairingStore.findByChannelUser(channel, userId);
      const workspaceName = binding?.prefs?.workspace ?? this.workspaceManager.getCurrentWorkspace();
      const chat = await this.createChat({ workspaceName });
      if (binding?.prefs?.agent || binding?.prefs?.model) {
        this.chatManager.updateAgentModel(chat.id, binding.prefs.agent, binding.prefs.model);
      }
      this.chatManager.addRoute(chat.id, {
        channel,
        channelUserId: userId,
        channelChatId: binding?.channelChatId ?? channelChatId,
        attachedAt: Date.now(),
      });
      if (binding) this.pairingStore.setCurrentChat(channel, userId, chat.id);
      this.logger.info(`[chat] auto-created ${chat.id} for ${channel}:${userId} so the Mac app mirrors this turn`);
      return chat.id;
    } catch (err) {
      // Never block the turn on this — worst case we fall back to the old
      // channel-only path.
      this.logger.error(`ensureChannelChat failed for ${channel}:${userId}: ${(err as Error).message}`);
      return undefined;
    }
  }

  private async processPrompt(
    message: UserMessage,
    parsed: ParsedCommand,
    skillInvoke?: SkillInvoke,
  ): Promise<void> {
    const { userId, chatId, channel } = message;

    const codeyChatId = this.resolveChatId(channel as ChannelType, userId);

    // Queue key: prefer the Codey chat id; fall back to the channel-derived id
    // so non-paired channels and Mac users still get per-conversation serialization.
    const queueKey = codeyChatId ?? `${channel}-${chatId}`;

    this.turnQueue.submit(queueKey, {
      surface: channel as Surface,
      text: parsed.prompt ?? '',
      userId,
      timestamp: Date.now(),
      payload: { message, parsed, skillInvoke },
    });
  }

  private async runOneTurn(
    message: UserMessage,
    parsed: ParsedCommand,
    skillInvoke?: SkillInvoke,
  ): Promise<void> {
    const { userId, chatId, channel, id: messageId } = message;

    let codeyChatId = this.resolveChatId(channel as ChannelType, userId);

    // No chat yet (channel connected but never paired/linked) → make one, so
    // this turn is mirrored into the Mac app like every other channel turn.
    if (!codeyChatId && parsed.prompt.trim() && this.isPairableChannel(channel)) {
      codeyChatId = await this.ensureChannelChat(channel, userId, chatId);
    }

    // Channel-side with a linked Codey chat → route through sendToChat so the
    // Codey Chat record is updated and the Mac app sees the events.
    if (codeyChatId) {
      await this.runChannelTurnViaChat(message, parsed, codeyChatId, skillInvoke);
      return;
    }

    // Get or create structured context window keyed by conversationId
    const conversationId = message.conversationId
      ?? (codeyChatId ? `chat-${codeyChatId}` : `${message.channel}-${message.chatId}`);
    const ctxWindow = await this.contextManager.getOrCreate(conversationId);

    const memoryEpoch = this.memoryEpoch ?? 0;
    // Build memory context — merges user-global + workspace stores.
    const memoryContext = await this.buildMergedMemoryContext(parsed.prompt) || undefined;

    // Skip empty prompts
    if (!parsed.prompt.trim()) {
      await this.sendResponse({
        chatId,
        channel,
        text: 'Please provide a prompt for the coding agent.',
      });
      return;
    }

    if (!parsed.agent && !this.hasDefaultAgent()) {
      await this.sendResponse({ chatId, channel, text: NO_AGENT_MESSAGE });
      return;
    }
    const agent = parsed.agent || this.getDefaultAgent();

    // ── Single-step execution (default path) ──────────────────
    const handler = this.handlers.get(channel);
    const onStream = handler?.streamText ? (text: string) => handler.streamText!(text) : undefined;
    const streamed = { active: false };

    // ── Explicit skill invocation (pre-run) ───────────────
    // `/skill <name> <task>` (carried on this turn's queue payload by
    // handleMessage) puts the procedure in the prompt. Otherwise saved
    // playbooks are SKILL.md files the agent discovers on its own.
    let appliedSkill: SkillEntry | null = null;
    const skillsCfg = this.configManager?.getSkillsConfig();
    let runPrompt = parsed.prompt;
    if (skillsCfg?.enabled && skillInvoke) {
      appliedSkill = skillInvoke.skill;
      runPrompt = applySkill(skillInvoke.task, skillInvoke.skill);
      this.logger.info(`[skills] explicit invoke: ${skillInvoke.skill.name} v${skillInvoke.skill.version}`);
    }
    runPrompt += mediaOutputInstruction(true);

    let prep = this.prepareAgentTurn(ctxWindow, agent, runPrompt, memoryContext);
    const buildRequest = (p: typeof prep): AgentRequest => ({
      prompt: p.prompt,
      agent,
      model: parsed.model || this.getDefaultModelConfig(agent),
      skipPermissions: this.getSkipPermissions(),
      onStream: onStream ? (text: string) => { streamed.active = true; onStream(text); } : undefined,
      context: { workingDir: this.workingDir },
      browserTools: true,
      resumeSessionId: p.resumeSessionId,
      newSessionId: p.newSessionId,
    });

    const initialResume = prep.resumeSessionId;
    let response = await this.runWithFallback(agent, buildRequest(prep));

    // Resume failed (CLI may have GC'd the session) — drop the anchor and
    // retry once with a full-history bootstrap so we recover transparently.
    if (prep.resumeSessionId && isMissingSessionFailure(response)) {
      this.logger.warn(`[${agent}] Resume of ${prep.resumeSessionId} failed; retrying with bootstrap`);
      await this.contextManager.clearSessionAnchor(ctxWindow.id);
      prep = this.prepareAgentTurn(ctxWindow, agent, runPrompt, memoryContext);
      response = await this.runWithFallback(agent, buildRequest(prep));
    }

    const resumed = !!initialResume && !!prep.resumeSessionId;
    await this.commitSessionAnchor(ctxWindow, agent, response, prep.newSessionId, resumed, memoryEpoch);

    // Save to structured context
    await this.contextManager.addUserTurn(ctxWindow.id, parsed.prompt);
    const meta = ContextManager.extractMeta(response, agent);
    if (response.success) {
      await this.contextManager.addAssistantTurn(ctxWindow.id, response.output, meta);
    }



    this.logger.info(`[OUTPUT] ${channel}/${message.username}: ${response.success ? '(streamed)' : response.error}${response.tokens ? ` [${response.tokens.total} tokens]` : ''}${response.duration ? ` [${response.duration}s]` : ''}`);

    // Format and send response
    const media = extractOutputImages(this.formatAgentResponse(response), { workingDir: this.workingDir });
    const replyText = media.text;

    await this.sendResponse({
      chatId,
      channel,
      text: replyText,
      attachments: media.images,
      replyTo: messageId,
    });

    // Fan-out: if this message belongs to a Codey chat with multiple routes,
    // send the reply to every other attached route too.
    if (codeyChatId) {
      await this.fanOutToOtherRoutes(codeyChatId, channel, userId, replyText, media.images);
    }

    // ── Skills: post-run pass (fire-and-forget — never blocks the reply) ──
    if (skillsCfg?.enabled) {
      // What the run DID — the procedure clustering and the distiller work on.
      // Argument VALUES stay here; only their shapes reach the trace file.
      const steps = stepsFrom(meta.toolCalls);
      const trace: RunTrace = {
        runId: `solo-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        promptSummary: parsed.prompt.slice(0, 200),
        outputPreview: (response.output || '').slice(0, 300),
        steps,
        toolSequence: steps.map(s => s.tool),
        timestamp: Date.now(),
        mode: 'solo',
      };
      // Capture the store and workspace NOW — the pass is fire-and-forget, so
      // a workspace switch before it runs must not redirect skill state.
      const runWorkspace = this.workspaceManager.getCurrentWorkspace();
      // afterRunSkillPass never rejects (stage-isolated try/catch inside).
      void this.afterRunSkillPass({
        trace,
        appliedSkill,
        toolCalls: meta.toolCalls,
        usageTracked: Codey.reportsToolUse(agent),
        clean: response.success,
        store: this.workspaceManager.getSkillStore(),
        playbooks: await this.playbookHome(),
        // Mirror the chat surface: a turn that ended with the agent asking the
        // user a question must not get a suggestion stacked on top — the
        // user's "yes" would resolve the suggestion instead of the question.
        suppressSuggestion: !!response.userQuestion,
        notify: (text) => this.sendResponse({ chatId, channel, text }),
        setPending: (s) => this.pendingSkillSuggestions.set(
          `${channel}:${chatId}`, { suggestion: s, workspaceName: runWorkspace }),
      });
    }
  }

  private async runChannelTurnViaChat(
    message: UserMessage,
    parsed: ParsedCommand,
    codeyChatId: string,
    skillInvoke?: SkillInvoke,
  ): Promise<void> {
    const { chatId, channel, userId, id: messageId } = message;

    // Sink: forward `done` to the originating channel only. Mirror to OTHER
    // attached routes is handled by sendToChat's built-in fan-out (which uses
    // the `origin` passed below to skip this channel's route).
    const sink = (ev: any) => {
      if (ev?.type === 'done' && typeof ev.response === 'string') {
        // Team turns leave `response` empty for the Mac; channels get the final text.
        const text: string = ev.channelText ?? ev.response;
        if (!text && !ev.attachments?.length && !ev.choices?.length) return;
        void this.sendResponse({
          chatId,
          channel,
          text,
          attachments: ev.attachments,
          choices: ev.choices,
          replyTo: messageId,
        });
      } else if (ev?.type === 'error' && typeof ev.message === 'string') {
        void this.sendResponse({
          chatId,
          channel,
          text: `❌ ${ev.message}`,
          replyTo: messageId,
        });
      } else if (ev?.type === 'info' && ev.skillNotice && typeof ev.message === 'string') {
        // Skill-tagged notices only (🧩 suggestion question / ⚙︎ evolve line).
        // Untagged info events are tool/status/advisor chatter — too noisy for
        // channel surfaces. Without this, a pending suggestion persisted on the
        // linked chat is INVISIBLE to a channel-only user, and their next
        // literal "yes"/"no" gets silently consumed by the suggestion handler.
        void this.sendResponse({
          chatId,
          channel,
          text: ev.message,
        });
      }
      // Ignore stream/tool_* events for channel surfaces.
    };

    try {
      // Task 12: sendToChat receives channel-origin explicit skill invokes on
      // `origin.skillInvoke` (threaded per-turn from handleMessage, never via
      // shared state). Its skill pre-run pass should give this precedence over
      // the matcher, exactly like runOneTurn does.
      await this.sendToChat(
        codeyChatId,
        parsed.prompt ?? message.text ?? '',
        sink,
        undefined,
        { channel: channel as ChannelType, channelUserId: userId, skillInvoke },
      );
    } catch (err) {
      this.logger.error(`runChannelTurnViaChat failed: ${(err as Error).message}`);
    }
  }

  private async fanOutToOtherRoutes(
    codeyChatId: string,
    originChannel: ChannelType,
    originUserId: string,
    text: string,
    attachments: FileAttachment[] = [],
  ): Promise<void> {
    const chat = this.chatManager.get(codeyChatId);
    const routeCount = chat?.routes?.length ?? 0;
    if (!chat?.routes || routeCount === 0) {
      this.logger.info(`[fanOut] chat=${codeyChatId} origin=${originChannel} routes=${routeCount} → nothing to fan out`);
      return;
    }
    this.logger.info(`[fanOut] chat=${codeyChatId} origin=${originChannel} routes=${routeCount} text="${text.slice(0, 80).replace(/\s+/g, ' ')}…"`);
    // Chunk long messages — sendToRoute doesn't handle platform length limits
    // (Telegram ~4096, Discord ~2000), so split here using the same limit as
    // the normal sendResponse path.
    const channelText = labelOutputImages(text, attachments);
    const chunks = channelText.length > this.MAX_MESSAGE_LENGTH
      ? this.splitIntoChunks(channelText, this.MAX_MESSAGE_LENGTH)
      : [channelText];
    for (const route of chat.routes) {
      if (route.channel === originChannel && route.channelUserId === originUserId) {
        this.logger.info(`[fanOut]   skip ${route.channel}:${route.channelUserId} (origin)`);
        continue;
      }
      const handler = this.handlers.get(route.channel);
      if (!handler?.sendToRoute) {
        this.logger.warn(`[fanOut]   no handler for ${route.channel} — handlers=[${[...this.handlers.keys()].join(',')}]`);
        continue;
      }
      try {
        for (let i = 0; i < chunks.length; i++) {
          const header = chunks.length > 1 && i > 0 ? `[${i + 1}/${chunks.length}]\n` : '';
          await handler.sendToRoute(route, header + chunks[i]);
        }
        await deliverMediaExtras({
          originalText: text,
          attachments,
          maxLinkLength: channelMessageLimit(route.channel),
          sendText: extra => handler.sendToRoute!(route, extra),
          sendImages: handler.sendImages ? images => handler.sendImages!(route.channelChatId, images) : undefined,
          log: message => this.logger.warn(message),
        });
        this.logger.info(`[fanOut]   ✓ sent to ${route.channel}:${route.channelChatId} (${chunks.length} chunk(s))`);
      } catch (err) {
        this.logger.warn(`[fanOut]   ✗ failed to send to ${route.channel}: ${(err as Error).message}`);
      }
    }
  }

  private formatAgentResponse(response: AgentResponse): string {
    if (!response.success) {
      if (response.authRequired) return authRequiredHint(response.authRequired.agent);
      return `❌ Error: ${response.error}`;
    }

    // Summarise tool activity if any states were captured
    let toolSummary = '';
    if (response.states && response.states.length > 0) {
      // Deduplicate: count how many times each tool was used
      const toolCounts = new Map<string, number>();
      for (const s of response.states) {
        if (s.status === 'done') {
          toolCounts.set(s.source, (toolCounts.get(s.source) || 0) + 1);
        }
      }
      if (toolCounts.size > 0) {
        const parts = Array.from(toolCounts.entries()).map(
          ([name, count]) => count > 1 ? `${name} x${count}` : name
        );
        toolSummary = `\n🔧 Tools: ${parts.join(', ')}`;
      }
    }

    return response.output + toolSummary;
  }

  private async handleCommand(message: UserMessage, parsed: ParsedCommand): Promise<void> {
    const { command, args } = parsed;
    const chatId = message.chatId;
    const channel = message.channel;

    switch (command) {
      case 'start':
        await this.cmdStart(chatId, channel, message.userId);
        break;
      case 'help':
        await this.cmdHelp(chatId, channel);
        break;
      case 'status':
        await this.cmdStatus(chatId, channel);
        break;
      case 'clear':
        await this.cmdClear(message.userId, chatId, channel);
        break;
      case 'reset':
        await this.cmdReset(chatId, channel);
        break;
      case 'model':
        await this.cmdModel(args, chatId, channel);
        break;
      case 'effort':
        await this.cmdEffort(args, chatId, channel);
        break;
      case 'agent':
        await this.cmdAgent(args, chatId, channel);
        if (this.isPairableChannel(channel) && args.length > 0) {
          const a = args[0].toLowerCase();
          if (['claude-code', 'opencode', 'codex', 'pi', 'cursor', 'grok'].includes(a)) {
            this.pairingStore.updatePrefs(channel, message.userId, { agent: a as 'claude-code' | 'opencode' | 'codex' | 'pi' | 'cursor' | 'grok' });
          }
        }
        break;
      case 'agents':
        await this.cmdAgents(chatId, channel);
        break;
      case 'parallel':
      case 'all':
        await this.runParallelAgents(message, parsed.prompt);
        break;
      case 'config':
        await this.cmdConfig(chatId, channel);
        break;
      case 'bots':
        await this.cmdBots(chatId, channel);
        break;
      case 'bot':
        await this.cmdBot(args, message, parsed.prompt);
        break;
      case 'team': {
        const teamName = args[0] || '';
        const forceAll = args.includes('--all');
        const taskArgs = args.slice(1).filter(a => a !== '--all').join(' ');
        await this.runTeamTask(message, teamName, taskArgs || parsed.prompt, { forceAll });
        break;
      }
      case 'teams':
        await this.cmdTeams(chatId, channel);
        break;
      case 'workspace':
      case 'ws':
        await this.cmdWorkspace(args, chatId, channel);
        if (this.isPairableChannel(channel) && args.length > 0) {
          this.pairingStore.updatePrefs(channel, message.userId, { workspace: args.join(' ') });
        }
        break;
      case 'workspaces':
      case 'wss':
        await this.cmdWorkspaces(chatId, channel);
        break;
      case 'cwd':
      case 'dir':
        await this.cmdCwd(args, chatId, channel);
        break;
      case 'memory':
      case 'mem':
        await this.cmdMemory(args, message);
        break;
      case 'remember':
        await this.cmdRemember(args, message);
        break;
      case 'pair':
        await this.cmdPair(args, message);
        break;
      case 'new':
        await this.cmdNewChat(args, message);
        break;
      case 'list':
        await this.cmdListChats(message);
        break;
      case 'switch':
        await this.cmdSwitchChat(args, message);
        break;
      case 'skills':
        await this.cmdSkills(chatId, channel);
        break;
      case 'skill': {
        // Bare `/skill` or `/skill <name>` without a task — surface usage
        // instead of silently swallowing the command.
        await this.sendResponse({ chatId, channel,
          text: 'Usage: /skill <name> <task> — run a task with a saved skill.\nAlso: /skill forget|restore|rollback|history <name>, /skills to list skills.' });
        break;
      }
      case 'skill-forget': {
        const { home, name } = await this.playbookTarget(args[0]);
        const ok = home.store.archive(name);
        if (ok) await this.syncPlaybookFile(home, name);
        await this.sendResponse({ chatId, channel,
          text: ok ? `🗑️ Skill **${name}** archived. Restore with /skill restore ${name}` : `Skill "${args[0]}" not found.` });
        break;
      }
      case 'skill-restore': {
        const { home, name } = await this.playbookTarget(args[0]);
        const ok = home.store.restore(name);
        if (ok) await this.syncPlaybookFile(home, name);
        await this.sendResponse({ chatId, channel,
          text: ok ? `🔄 Skill **${name}** restored.` : `Skill "${args[0]}" not found.` });
        break;
      }
      case 'skill-rollback': {
        const { home, name } = await this.playbookTarget(args[0]);
        // Keep a hand edit in the history before stepping back past it.
        if (home.store.get(name)) await absorbPlaybookEdit(home.store, name, home.root).catch(() => false);
        const ok = home.store.rollback(name);
        if (ok) await this.syncPlaybookFile(home, name);
        const v = home.store.get(name)?.version;
        await this.sendResponse({ chatId, channel,
          text: ok ? `⏪ Skill **${name}** rolled back to v${v}.` : `Skill "${args[0]}" has no prior version (or was not found).` });
        break;
      }
      case 'skill-history': {
        const { home, name } = await this.playbookTarget(args[0]);
        await this.cmdSkillHistory(chatId, channel, home.store, name);
        break;
      }
      default:
        return;
    }
  }

  private async cmdStart(chatId: string, channel: ChannelType, userId: string): Promise<void> {
    // Already on a Codey chat → show which one and its last exchange, so the
    // user knows where their next message lands. Local text only, no LLM call.
    const linkedId = this.resolveChatId(channel, userId);
    const chat = linkedId ? this.chatManager.get(linkedId) : undefined;
    let context: string;
    if (chat) {
      const agent = (chat.agent ?? this.getDefaultAgent()) as CodingAgent;
      context = summarizePriorHistory(mainConversation(chat), {
        defaultAgent: agent,
        defaultModel: this.getDefaultModelConfig(agent)?.model ?? this.getEffectiveModel(agent),
      });
    } else {
      context = `${this.getDefaultAgent()} · ${this.getEffectiveModel()} · ${this.workspaceManager.getCurrentWorkspace()}`;
    }
    await this.sendResponse({
      chatId,
      channel,
      text: [
        `👋 Codey is connected.`,
        context,
        ``,
        `Just send a message to start. /help for commands.`,
      ].join('\n'),
    });
  }

  private async cmdHelp(chatId: string, channel: ChannelType): Promise<void> {
    await this.sendResponse({
      chatId,
      channel,
      text: this.getHelpText(),
    });
  }

  private async cmdStatus(chatId: string, channel: ChannelType): Promise<void> {
    const status = this.getHealthStatus();
    await this.sendResponse({
      chatId,
      channel,
      text: `📊 Gateway Status\n\n` +
        `Uptime: ${this.formatUptime(status.uptime)}\n` +
        `Messages: ${status.stats.messagesProcessed}\n` +
        `Errors: ${status.stats.errors}\n` +
        `Default Agent: ${this.getDefaultAgent()}\n` +
        `Default Model: ${this.getEffectiveModel()}`,
    });
  }

  private async cmdClear(userId: string, chatId: string, channel: ChannelType): Promise<void> {
    const conversationId = `${channel}-${chatId}`;
    await this.contextManager.clear(conversationId);
    await this.sendResponse({
      chatId,
      channel,
      text: '🗑️ Conversation history cleared.',
    });
  }

  private async cmdReset(chatId: string, channel: ChannelType): Promise<void> {
    this.resetSession();
    await this.sendResponse({
      chatId,
      channel,
      text: '🔄 Conversation reset. Starting fresh.',
    });
  }

  private async cmdModel(args: string[], chatId: string, channel: ChannelType): Promise<void> {
    if (args.length > 0) {
      const model = args.join(' ');
      await this.sendResponse({
        chatId,
        channel,
        text: `Model override is set per-session. Your next prompt will use: ${model}\n\n` +
          `To change the default model permanently, use the Codey app: Settings`,
      });
    } else {
      await this.sendResponse({
        chatId,
        channel,
        text: `Current default model: ${this.getEffectiveModel()}`,
      });
    }
  }

  /**
   * Show, set, or clear the reasoning effort for the current default agent.
   * Chat platforms have no Chat record, so the per-chat override tier is not
   * reachable here — like /agent, this writes the global per-agent default.
   */
  private async cmdEffort(args: string[], chatId: string, channel: ChannelType): Promise<void> {
    const agent = this.getDefaultAgent() as CodingAgent;
    const current = this.getDefaultEffort(agent);

    if (args.length === 0) {
      await this.sendResponse({
        chatId,
        channel,
        text: `Current effort for **${agent}**: ${current}\n\n` +
          `Set with: /effort <low|medium|high|xhigh|max>\nClear with: /effort clear`,
      });
      return;
    }

    const raw = args[0].toLowerCase();
    if (raw === 'clear') {
      this.configManager?.setAgentDefaultEffort(agent, undefined);
      await this.sendResponse({
        chatId,
        channel,
        text: `✅ Reset effort for **${agent}** to **${DEFAULT_THINKING_EFFORT}**.`,
      });
      return;
    }

    if (!isThinkingEffort(raw)) {
      await this.sendResponse({
        chatId,
        channel,
        text: `Unknown effort: ${raw}\n\nAvailable: low, medium, high, xhigh, max`,
      });
      return;
    }

    this.configManager?.setAgentDefaultEffort(agent, raw);
    await this.sendResponse({
      chatId,
      channel,
      text: `✅ Effort for **${agent}** set to **${raw}**.`,
    });
  }

  private async cmdAgent(args: string[], chatId: string, channel: ChannelType): Promise<void> {
    if (args.length > 0) {
      const agentName = args[0].toLowerCase();
      const validAgents: CodingAgent[] = ['claude-code', 'opencode', 'codex', 'pi', 'cursor', 'grok'];
      if (validAgents.includes(agentName as CodingAgent)) {
        // Persist via the canonical setter so fallback.order[0] stays in sync;
        // the runtime config gets refreshed on the next applyConfig() event.
        this.configManager?.setDefaultAgent(agentName);
        this.resetSession();
        const model = this.getEffectiveModel(agentName as CodingAgent);
        await this.sendResponse({
          chatId,
          channel,
          text: `✅ Switched to agent: **${agentName}**\nModel: ${model}`,
        });
      } else {
        await this.sendResponse({
          chatId,
          channel,
          text: `Unknown agent: ${agentName}\n\nAvailable: claude-code, opencode, codex, pi, cursor, grok`,
        });
      }
    } else {
      await this.sendResponse({
        chatId,
        channel,
        text: `Current agent: **${this.getDefaultAgent()}**\nModel: ${this.getEffectiveModel()}\n\nSwitch with: /agent <name>`,
      });
    }
  }

  private async cmdAgents(chatId: string, channel: ChannelType): Promise<void> {
    const agentsList = this.getEnabledAgents().map(a => {
      const model = this.getEffectiveModel(a);
      const current = a === this.getDefaultAgent() ? ' ← current' : '';
      return `${a} (${model})${current}`;
    }).join('\n');
    await this.sendResponse({
      chatId,
      channel,
      text: `Available agents:\n${agentsList}\n\nSwitch with: /agent <name>`,
    });
  }

  private async cmdConfig(chatId: string, channel: ChannelType): Promise<void> {
    await this.sendResponse({
      chatId,
      channel,
      text: `📋 Current Settings\n\n` +
        `Agent: ${this.getDefaultAgent()}\n` +
        `Model: ${this.getEffectiveModel()}\n\n` +
        `Change these in the Codey app: Settings`,
    });
  }


  private async cmdBots(chatId: string, channel: ChannelType): Promise<void> {
    await this.sendResponse({
      chatId,
      channel,
      text: `👥 Available Bots\n\n${this.workspaceManager.getBotManager().listBots()}`,
    });
  }

  private async cmdTeams(chatId: string, channel: ChannelType): Promise<void> {
    await this.sendResponse({
      chatId,
      channel,
      text: `👥 Teams (available in all workspaces)\n\n${this.workspaceManager.listTeams()}`,
    });
  }

  private async cmdSkillHistory(chatId: string, channel: ChannelType, store: SkillStore, name: string): Promise<void> {
    const skill = store.get(name);
    if (!skill) {
      await this.sendResponse({ chatId, channel, text: `Skill "${name}" not found.` });
      return;
    }
    if (!skill.evolution || skill.evolution.length === 0) {
      await this.sendResponse({ chatId, channel,
        text: `📜 **${skill.name}** (v${skill.version}) — no recorded evolution events yet.` });
      return;
    }
    const lines = skill.evolution.map(ev => {
      const trig = ev.trigger ? ` ← "${ev.trigger.promptSummary.replace(/\s+/g, ' ').slice(0, 80)}"` : '';
      return `- v${ev.toVersion} ${ev.kind} · ${Codey.relativeTime(ev.at)}${trig}`;
    });
    await this.sendResponse({
      chatId, channel,
      text: `📜 **${skill.name}** — evolution (v${skill.version} current${skill.archived ? ' · archived' : ''})\n\n${lines.join('\n')}\n\nCurrent steps (v${skill.version}):\n${skill.steps}`,
    });
  }

  private async cmdSkills(chatId: string, channel: ChannelType): Promise<void> {
    const active = (await this.playbookHome()).store.getActive();
    if (active.length === 0) {
      await this.sendResponse({ chatId, channel, text: 'No active skills. Skills crystallize from repeated work patterns.' });
      return;
    }
    const lines = active.map(s =>
      `- **${s.name}** (v${s.version}): ${s.description} — used ${s.useCount}×, last ${Codey.relativeTime(s.lastUsedAt)}`
    );
    await this.sendResponse({ chatId, channel, text: `📋 **Skills** (${active.length})\n\n${lines.join('\n')}` });
  }

  private static relativeTime(ts: number): string {
    const diff = Date.now() - ts;
    const mins = Math.floor(diff / 60000);
    if (mins < 1) return 'just now';
    if (mins < 60) return `${mins}m ago`;
    const hours = Math.floor(mins / 60);
    if (hours < 24) return `${hours}h ago`;
    const days = Math.floor(hours / 24);
    return `${days}d ago`;
  }

  private getSkillDistillDeps(): DistillDeps {
    const { agent, model } = this.getAdvisorAgentAndModel();
    const cfg = this.configManager?.getSkillsConfig();
    let resolved = model ?? this.getDefaultModelConfig(agent);
    if (cfg?.distillModel && resolved) {
      resolved = { ...resolved, model: cfg.distillModel };
    }
    return {
      agent,
      model: resolved,
      // Same plain-runner convention as the Advisor/Aide: bounded, tool-less,
      // and never with permissions skipped — crystallizer prompts embed user
      // text and agent output, so they must not reach a tool-capable session.
      runner: this.advisorRunner,
      logger: this.logger,
    };
  }

  /** Skills are per-workspace state. Resolve the store for a NAMED workspace
   *  (a chat's binding), falling back to the active workspace's store when no
   *  name is given or the lookup fails. */
  private async resolveSkillStore(workspaceName?: string): Promise<SkillStore> {
    if (workspaceName) {
      try {
        return await this.workspaceManager.getSkillStoreFor(workspaceName);
      } catch (err) {
        this.logger.warn(`[skills] store for workspace "${workspaceName}" unavailable — using active workspace: ${(err as Error).message}`);
      }
    }
    return this.workspaceManager.getSkillStore();
  }

  /** The playbook ledger and the home directory its SKILL.md files live
   *  under. Every playbook applies to all projects. */
  private async playbookHome(): Promise<PlaybookHome> {
    return {
      store: await this.workspaceManager.getGlobalSkillStore(),
      root: this.workspaceManager.getGlobalSkillsRoot(),
    };
  }

  /** The stored name a `/skill <name>` command refers to; the prefix may be
   *  left off. */
  private async playbookTarget(requested = ''): Promise<{ home: PlaybookHome; name: string }> {
    const home = await this.playbookHome();
    const name = home.store.get(requested) ? requested : playbookSkillName(requested);
    return { home, name };
  }

  /** An active playbook by name, with or without the prefix. */
  private async findActiveSkill(requested: string): Promise<SkillEntry | undefined> {
    return (await this.playbookHome()).store.getActive()
      .find(s => s.name === requested || s.name === playbookSkillName(requested));
  }

  /** Make a playbook's SKILL.md match the ledger: written while active,
   *  removed while archived. */
  private async syncPlaybookFile(home: PlaybookHome, name: string): Promise<void> {
    const skill = home.store.get(name);
    if (!skill) return;
    try {
      if (skill.archived) await removePlaybookSkill(home.root, name);
      else await writePlaybookSkill(home.store, skill, home.root);
    } catch (err) {
      this.logger.warn(`[skills] could not update SKILL.md for ${name}: ${err}`);
    }
  }

  /** Save a confirmed suggestion as a playbook skill for every project.
   *  Refuses a name the user's own skill already has — at home or in the
   *  workspace — so nothing is shadowed or overwritten. */
  private async savePlaybookSkill(
    workspaceName: string | undefined,
    suggestion: DistillResult,
    requestedName?: string,
  ): Promise<{ name: string } | { error: string }> {
    const home = await this.playbookHome();
    const name = playbookSkillName(requestedName ?? suggestion.name);
    const existing = home.store.get(name);
    const project = workspaceName ? this.resolveWorkspaceWorkingDir(workspaceName) : this.workspaceManager.getWorkingDir();
    const taken = (!!requestedName && !!existing)
      || (!existing && await playbookNameTaken(home.root, name))
      || (!!project && await playbookNameTaken(project, name));
    if (taken) return { error: `A skill named "${name}" already exists. Reply "rename <different-name>" or "no".` };
    home.store.add({
      name,
      description: suggestion.description,
      whenToUse: suggestion.whenToUse,
      steps: suggestion.steps,
      sourceRunId: 'user-confirmed',
      // If this upserts an existing skill (evolving its steps), record
      // what the user confirmed as the evolution's trigger.
      trigger: { runId: 'user-confirmed', promptSummary: suggestion.description },
      // Present only when the suggestion came from an induced template.
      parameters: suggestion.parameters,
      inducedFrom: suggestion.inducedFrom,
    });
    await this.syncPlaybookFile(home, name);
    return { name };
  }

  /** Workspace of the Codey chat linked to a channel message, if any. */
  private linkedChatWorkspaceName(message: UserMessage): string | undefined {
    const codeyChatId = this.resolveChatId(message.channel as ChannelType, message.userId);
    return codeyChatId ? this.chatManager.get(codeyChatId)?.workspaceName : undefined;
  }

  /** Procedure clustering, observation only — it proposes nothing and changes
   *  no behavior. Its thresholds are guesses with no ground truth behind them,
   *  so it runs in log-only mode until there are real traces to fit them
   *  against. Pure computation over at most RECENT_TRACES_MAX traces.
   *  See docs/superpowers/specs/2026-07-28-playbook-induction-design.md. */
  private logProcedureClusters(store: SkillStore, minMembers: number): ClusterReport | null {
    try {
      const traces = store.getRecentTraces(RECENT_TRACES_MAX);
      const report = clusterProcedures(traces, { minMembers });
      if (report.clusters.length === 0) {
        this.logger.debug(
          `[skills] induction: no cluster — ${report.withoutSteps} without steps, ` +
          `${report.tooShort} too short, ${report.tooFewMembers} not recurring yet, ` +
          `${report.rejectedByDistinctiveness} too generic`);
        return report;
      }
      for (const cluster of report.clusters) {
        this.logger.info(
          `[skills] induction: clustered ${cluster.runIds.length} run(s) — ` +
          `${cluster.signature.join(' → ')} (distinctiveness ${cluster.distinctiveness.toFixed(2)}, ` +
          `score ${cluster.score.toFixed(2)})`);
      }
      return report;
    } catch (err) {
      this.logger.warn(`[skills] induction pass failed: ${err}`);
      return null;
    }
  }

  /** Turn the winning cluster into a named, parameterized suggestion. Returns
   *  null whenever induction has nothing to offer, so the caller falls back to
   *  prose distillation. */
  private async induceSuggestion(
    store: SkillStore,
    cluster: ProcedureCluster,
    saved: SkillEntry[],
  ): Promise<DistillResult | 'duplicate' | null> {
    const byId = new Map(store.getRecentTraces(RECENT_TRACES_MAX).map(t => [t.runId, t]));
    const members = cluster.runIds.map(id => byId.get(id)).filter((t): t is RunTrace => !!t);
    const template = induceTemplate(members);
    if (!template) {
      this.logger.debug('[skills] induction: cluster produced no template');
      return null;
    }
    return nameTemplate(this.getSkillDistillDeps(), template, saved, store.getRejected(),
      members.map(t => t.promptSummary));
  }

  /** Shared post-run skill pass for both surfaces. Never rejects — every LLM
   *  stage is isolated in its own try/catch so call sites can be a bare
   *  `void this.afterRunSkillPass(...)` without a `.catch`. */
  private async afterRunSkillPass(opts: {
    trace: RunTrace;
    appliedSkill: SkillEntry | null;
    /** The run's tool calls, to see which playbook skills the agent used. */
    toolCalls?: { type?: string; message?: string; input?: unknown }[];
    /** False for agents that report no tool events: their uses are invisible,
     *  so cleanup must not read "unused" as "useless". */
    usageTracked?: boolean;
    clean: boolean;
    /** The run's workspace-scoped skill store, resolved by the caller (the
     *  chat's workspace when the run had a chat binding, else the active one). */
    store: SkillStore;
    /** The playbooks to track, evolve and clean up. New suggestions are
     *  still learned from the workspace's own runs. */
    playbooks: PlaybookHome;
    /** Deliver a one-liner to the user on whatever surface ran the turn. */
    notify: (text: string) => void | Promise<void>;
    /** Stash a suggestion so the user's next reply can resolve it. */
    setPending: (s: DistillResult) => void;
    /** Skip ONLY the distill/suggest stage (bookkeeping, evolve, trace, and GC
     *  still run). Set when the turn ended with the agent asking the user a
     *  question, so a suggestion doesn't hijack the user's answer. */
    suppressSuggestion?: boolean;
  }): Promise<void> {
    try {
      const cfg = this.configManager?.getSkillsConfig();
      if (!cfg || !cfg.enabled) return;
      const store = opts.store;

      const home = opts.playbooks;

      // An active playbook whose SKILL.md went missing is written again.
      // Cheap when everything is already in place.
      try {
        const written = await reconcilePlaybookSkills(home.store, home.root);
        if (written.length) this.logger.info(`[skills] wrote playbook skill(s): ${written.join(', ')}`);
      } catch (err) {
        this.logger.warn(`[skills] playbook skill sync failed: ${err}`);
      }

      // An explicit /skill and a playbook skill the agent chose to use are
      // both real uses: they feed success signals and evolution alike.
      const active = home.store.getActive();
      const applied = opts.appliedSkill && active.find(s => s.name === opts.appliedSkill!.name);
      const used: SkillEntry[] = [];
      for (const skill of [applied, ...playbookSkillsUsed(opts.toolCalls, active)]) {
        if (skill && !used.includes(skill)) used.push(skill);
      }
      for (const skill of used) {
        const ledger = home.store;
        // Bookkeeping stays outside the LLM try block so it always happens.
        ledger.recordUse(skill.name);
        ledger.recordSuccessSignal(skill.name, opts.clean);
        const entry = ledger.get(skill.name);
        if (!entry) continue;
        if (skill.name !== opts.appliedSkill?.name) this.logger.info(`[skills] playbook used: ${entry.name} v${entry.version}`);
        // Gate evolution to every Nth use — one weak trace is not enough signal
        // to rewrite steps on, and per-run LLM calls would be pure cost.
        if (opts.clean && entry.useCount % Codey.SKILL_EVOLVE_EVERY_N_USES === 0) {
          try {
            // A hand edit becomes the version evolution builds on.
            if (await absorbPlaybookEdit(ledger, entry.name, home.root)) {
              this.logger.info(`[skills] kept hand edit of ${entry.name} as v${entry.version}`);
            }
            const evolved = await evolveSkill(this.getSkillDistillDeps(), entry, opts.trace);
            if (evolved) {
              // Known v1 window: a concurrent /skill rollback (or another evolve)
              // between evolveSkill and bumpVersion can be silently overwritten.
              ledger.bumpVersion(entry.name, evolved, {
                runId: opts.trace.runId,
                promptSummary: opts.trace.promptSummary,
              });
              await writePlaybookSkill(ledger, entry, home.root);
              this.logger.info(`[skills] evolved ${entry.name} → v${entry.version}`);
              await opts.notify(`⚙︎ evolved skill ${entry.name} → v${entry.version} (rollback with /skill rollback ${entry.name})`);
            }
          } catch (err) {
            this.logger.warn(`[skills] evolve stage failed: ${err}`);
          }
        }
      }

      if (!opts.clean) return; // failed runs contribute a correction signal, not a trace

      // A turn that neither said nor did anything ("ok", "2") is noise that
      // pushes real procedures out of the small trace window. Tool activity
      // overrides this — see isLowSignalTrace.
      if (isLowSignalTrace(opts.trace)) {
        this.logger.debug(`[skills] trace skipped — continuation turn: "${opts.trace.promptSummary.slice(0, 40)}"`);
        return;
      }

      store.recordTrace(opts.trace);
      const clusterReport = this.logProcedureClusters(store, cfg.suggestOnRepeat);

      this.skillRunCounter++;
      if (this.skillRunCounter % Codey.SKILL_GC_EVERY_N_RUNS === 1) {
        const archived = home.store.runCollectGarbage({
          staleDays: cfg.staleDays, weakSkillDays: cfg.weakSkillDays, usageTracked: opts.usageTracked,
        });
        for (const name of archived) {
          try { await removePlaybookSkill(home.root, name); } catch (err) {
            this.logger.warn(`[skills] could not remove archived skill ${name}: ${err}`);
          }
        }
        if (archived.length > 0) this.logger.info(`[skills] GC archived: ${archived.join(', ')}`);
      }

      // Distill/suggest is the last stage, so suppressing it is an early
      // return. The cooldown is NOT consumed — the next unsuppressed run
      // can still surface the suggestion.
      if (opts.suppressSuggestion) return;

      try {
        const now = Date.now();
        if (now - this.lastSkillDistillTime <= Codey.SKILL_DISTILL_COOLDOWN_MS) {
          this.logger.debug('[skills] distill skipped — cooldown');
        } else {
          const recent = store.getRecentTraces(cfg.suggestOnRepeat + 5);
          // Nothing to distill yet — skip WITHOUT consuming the cooldown.
          if (recent.length < cfg.suggestOnRepeat) {
            this.logger.debug(`[skills] distill skipped — ${recent.length}/${cfg.suggestOnRepeat} traces`);
            return;
          }
          this.lastSkillDistillTime = now;
          // A clustered procedure is evidence; a prose pattern is an
          // impression. When induction has something to say, it is the only
          // one that speaks — including when what it says is "already a skill"
          // or "I couldn't name it", both of which mean stay quiet and retry
          // on the next window rather than propose something unrelated.
          let candidate: DistillResult | null = null;
          if (cfg.induction && clusterReport?.clusters.length) {
            const cluster = clusterReport.clusters[0];
            const induced = await this.induceSuggestion(store, cluster, home.store.getAll());
            if (induced === 'duplicate' || induced === null) return;
            candidate = induced;
          } else {
            // Prose distillation is for runs induction CANNOT see: no tool
            // activity anywhere in the window. When procedures were observed
            // and clustering declined them — too short, too generic, not
            // recurring yet — that decision stands. Falling through here would
            // let the distiller re-propose exactly what the distinctiveness
            // gate just rejected ("read a file, then edit it").
            if (cfg.induction && clusterReport && hasProcedureData(clusterReport)) {
              this.logger.debug('[skills] distill skipped — procedures observed but none clustered');
              return;
            }
            candidate = await distillCandidate(
              this.getSkillDistillDeps(), recent, home.store.getAll(), store.getRejected(), cfg.suggestOnRepeat,
            );
          }
          if (candidate) {
            opts.setPending(candidate);
            await opts.notify(
              `🧩 I've done something like this repeatedly ("${candidate.description}"). ` +
              `Save it as a reusable skill **${playbookSkillName(candidate.name)}** for every project? ` +
              `(reply "yes", "no", or "rename <new-name>")`
            );
          }
        }
      } catch (err) {
        this.logger.warn(`[skills] distill stage failed: ${err}`);
      }
    } catch (err) {
      this.logger.warn(`[skills] post-run pass failed: ${err}`);
    }
  }

  private async cmdBot(args: string[], message: UserMessage, prompt: string): Promise<void> {
    const { chatId, channel } = message;
    if (args.length > 0) {
      const botName = args[0];
      const task = args.slice(1).join(' ');
      await this.runBot(message, botName, task || prompt);
    } else {
      await this.sendResponse({
        chatId,
        channel,
        text: `Usage: /bot <name> <task>\n\nAvailable bots:\n${this.workspaceManager.getBotManager().listBots()}`,
      });
    }
  }

  private async cmdWorkspace(args: string[], chatId: string, channel: ChannelType): Promise<void> {
    if (args.length > 0) {
      const workspaceArg = args.join(' ');
      const result = await this.resolveDirectory(workspaceArg);
      
      if (result.success && result.workspace) {
        await this.sendResponse({
          chatId,
          channel,
          text: `✅ Switched to workspace: **${result.workspace}**\nDir: ${result.directory}\n\nBots:\n${this.workspaceManager.getBotManager().listBots()}`,
        });
      } else if (result.isWorkspaceName) {
        const success = await this.switchWorkspace(workspaceArg);
        if (success) {
          this.workingDir = this.workspaceManager.getWorkingDir();
          await this.sendResponse({
            chatId,
            channel,
            text: `✅ Switched to workspace: **${workspaceArg}**\nDir: ${this.workingDir}\n\nBots:\n${this.workspaceManager.getBotManager().listBots()}`,
          });
        } else {
          const list = this.workspaceManager.listWorkspaces().join(', ');
          await this.sendResponse({
            chatId,
            channel,
            text: `Workspace "${workspaceArg}" not found.\n\nAvailable workspaces: ${list}`,
          });
        }
      } else {
        const list = this.workspaceManager.listWorkspaces().join(', ');
        await this.sendResponse({
          chatId,
          channel,
          text: `Directory or workspace "${workspaceArg}" not found.\n\nAvailable workspaces: ${list}`,
        });
      }
    } else {
      await this.sendResponse({
        chatId,
        channel,
        text: `📁 Current workspace: **${this.workspaceManager.getCurrentWorkspace()}**\nDir: ${this.workingDir}\n\nBots:\n${this.workspaceManager.getBotManager().listBots()}`,
      });
    }
  }

  private async cmdWorkspaces(chatId: string, channel: ChannelType): Promise<void> {
    const workspacesList = this.workspaceManager.listWorkspaces().join(', ');
    await this.sendResponse({
      chatId,
      channel,
      text: `📁 Available workspaces:\n\n${workspacesList}\n\nSwitch with: /workspace <name>`,
    });
  }

  private async cmdCwd(args: string[], chatId: string, channel: ChannelType): Promise<void> {
    if (args.length > 0) {
      const targetDir = args.join(' ');
      const result = await this.resolveDirectory(targetDir);
      if (result.success) {
        await this.sendResponse({
          chatId,
          channel,
          text: `📂 Working directory set to: ${result.directory}\n📁 Workspace: **${result.workspace}**`,
        });
      } else {
        await this.sendResponse({
          chatId,
          channel,
          text: `Directory not found: ${result.directory}`,
        });
      }
    } else {
      await this.sendResponse({
        chatId,
        channel,
        text: `📂 Working directory: ${this.workingDir}`,
      });
    }
  }

  private memoryProjectForMessage(message: UserMessage): string | undefined {
    const id = this.resolveChatId(message.channel, message.userId);
    const chat = id ? this.chatManager.get(id) : undefined;
    if (chat?.botChat) return undefined;
    return chat ? this.resolveChatWorkingDir(chat) : this.resolveWorkspaceWorkingDir(this.workspaceManager.getCurrentWorkspace());
  }

  private async cmdMemory(args: string[], message: UserMessage): Promise<void> {
    const rest = [...args];
    const global = rest[0] === '--global';
    if (global) rest.shift();
    const scope = global ? 'user' : 'project';
    const project = global ? undefined : this.memoryProjectForMessage(message);
    const provider = this.getCoMemo();
    const action = rest[0] ?? 'list';
    if (!['list', 'search', 'clear'].includes(action)) {
      await this.sendResponse({ ...message, text: 'Usage: /memory [--global] [list|search TEXT|clear]' });
      return;
    }
    const notes = await provider.list(scope, project, action === 'search' ? rest.slice(1).join(' ') : undefined);
    if (action === 'clear') {
      try { for (const note of notes) await provider.change(note.id, note.version, scope, project); }
      finally { await this.invalidateMemorySessions(); }
    }
    await this.sendResponse({ ...message, text: action === 'clear' ? `Archived ${notes.length} ${scope} memories.`
      : notes.length ? notes.slice(0, 10).map(note => `- ${note.content}`).join('\n') : `No ${scope} memories found.` });
  }

  private async cmdRemember(args: string[], message: UserMessage): Promise<void> {
    const rest = [...args];
    const global = rest[0] === '--global';
    if (global) rest.shift();
    if (!rest.length || rest.some(arg => arg === '--bot' || arg === '--bots')) {
      await this.sendResponse({ ...message, text: 'Usage: /remember [--global] TEXT. Memories belong to the user or project, not a Bot.' });
      return;
    }
    const note = await this.getCoMemo().remember(rest.join(' '), global ? 'user' : 'project', global ? undefined : this.memoryProjectForMessage(message))
      .finally(() => this.invalidateMemorySessions());
    await this.sendResponse({ ...message, text: `Remembered (${note.scope}): ${note.content}` });
  }

  private isPairableChannel(channel: ChannelType): channel is 'telegram' | 'discord' | 'imessage' {
    return channel === 'telegram' || channel === 'discord' || channel === 'imessage';
  }

  private async cmdPair(args: string[], message: UserMessage): Promise<void> {
    const { chatId, channel, userId } = message;
    if (!this.isPairableChannel(channel)) {
      await this.sendResponse({ chatId, channel, text: 'Pairing is only available on Telegram, Discord, or iMessage.' });
      return;
    }
    const code = args[0];
    if (!code || !/^\d{6}$/.test(code)) {
      await this.sendResponse({ chatId, channel, text: 'Usage: /pair <6-digit code from the Mac app>' });
      return;
    }
    const ok = this.pairingStore.completePairing(code, { channel, channelUserId: userId, channelChatId: chatId });
    await this.sendResponse({
      chatId,
      channel,
      text: ok
        ? '✅ Paired. Use /new to start a chat, or link an existing chat from the Mac app.'
        : '❌ Invalid or expired code.',
    });
    if (ok && this.pairingEventListener) {
      try {
        this.pairingEventListener({ type: 'completed', channel, channelUserId: userId });
      } catch { /* swallow */ }
    }
  }

  private async cmdNewChat(args: string[], message: UserMessage): Promise<void> {
    const { chatId, channel, userId } = message;
    if (!this.isPairableChannel(channel)) {
      await this.sendResponse({ chatId, channel, text: '/new is only available on paired channels.' });
      return;
    }
    const binding = this.pairingStore.findByChannelUser(channel, userId);
    if (!binding) {
      await this.sendResponse({ chatId, channel, text: 'You need to /pair first.' });
      return;
    }
    const workspace = binding.prefs?.workspace ?? this.workspaceManager.getCurrentWorkspace();
    const title = args.join(' ').trim() || undefined;
    const chat = await this.createChat({ workspaceName: workspace, title });
    if (binding.prefs?.agent || binding.prefs?.model) {
      this.chatManager.updateAgentModel(chat.id, binding.prefs.agent, binding.prefs.model);
    }
    this.chatManager.addRoute(chat.id, {
      channel,
      channelUserId: userId,
      channelChatId: binding.channelChatId,
      attachedAt: Date.now(),
    });
    this.pairingStore.setCurrentChat(channel, userId, chat.id);
    await this.sendResponse({
      chatId,
      channel,
      text: `Started chat "${chat.title}" (${chat.id.slice(0, 8)}). Send messages to continue.`,
    });
  }

  private async cmdListChats(message: UserMessage): Promise<void> {
    const { chatId, channel, userId } = message;
    if (!this.isPairableChannel(channel)) {
      await this.sendResponse({ chatId, channel, text: '/list is only available on paired channels.' });
      return;
    }
    const binding = this.pairingStore.findByChannelUser(channel, userId);
    if (!binding) {
      await this.sendResponse({ chatId, channel, text: 'You need to /pair first.' });
      return;
    }
    const all = this.chatManager.list().filter(c =>
      c.routes?.some(r => r.channel === channel && r.channelUserId === userId)
    );
    if (all.length === 0) {
      await this.sendResponse({ chatId, channel, text: 'No linked chats yet. /new <title> to start one.' });
      return;
    }
    const lines = all.slice(0, 10).map(c => {
      const marker = c.id === binding.currentChatId ? '→' : ' ';
      return `${marker} ${c.id.slice(0, 8)}  ${c.title}`;
    });
    await this.sendResponse({ chatId, channel, text: lines.join('\n') });
  }

  private async cmdSwitchChat(args: string[], message: UserMessage): Promise<void> {
    const { chatId, channel, userId } = message;
    if (!this.isPairableChannel(channel)) {
      await this.sendResponse({ chatId, channel, text: '/switch is only available on paired channels.' });
      return;
    }
    const prefix = args[0];
    if (!prefix) {
      await this.sendResponse({ chatId, channel, text: 'Usage: /switch <chat-id-prefix>' });
      return;
    }
    const binding = this.pairingStore.findByChannelUser(channel, userId);
    if (!binding) {
      await this.sendResponse({ chatId, channel, text: 'You need to /pair first.' });
      return;
    }
    const target = this.chatManager.list().find(c =>
      c.id.startsWith(prefix) &&
      c.routes?.some(r => r.channel === channel && r.channelUserId === userId)
    );
    if (!target) {
      await this.sendResponse({ chatId, channel, text: `No matching linked chat for "${prefix}".` });
      return;
    }
    this.pairingStore.setCurrentChat(channel, userId, target.id);
    await this.sendResponse({ chatId, channel, text: `Switched to "${target.title}".` });
  }

  private getHelpText(): string {
    return `\ud83e\udd16 Codey Commands

\ud83d\udc65 Bots
/bots - List all bots in the global library
/bot <name> <task> - Run a specific bot
/teams - List teams declared on this workspace
/team <name> [--all] <task> — run a named team. With dispatch:auto the Advisor iteratively picks bots and may loop back for revisions; --all bypasses the Advisor and runs every member in declared order.

\ud83e\udd16 Agents (legacy)
/parallel <prompt> - Run all agents in parallel
/all <prompt> - Run all agents in parallel
/agent <name> - Switch agent

\ud83e\udde0 Memory
/memory - List recent memories
/memory search <query> - Search memories
/memory clear - Clear all memories
/remember <text> - Save a memory

\u2699\ufe0f Settings
/help - Show this message
/status - Show gateway status
/cwd [path] - Show/set working directory
/clear - Clear conversation history
/reset - Start a new conversation
/model [name] - Show/set model
/effort <level> - Set reasoning effort (low/medium/high/xhigh/max)
/config - Show current config

Example: /bot architect design a REST API
Example: /team review audit this PR
Example: /remember This project uses Redis for caching
Example: /model gpt-4.1 write a Python script`;
  }

  private async runParallelAgents(message: UserMessage, prompt: string): Promise<void> {
    const { chatId, channel } = message;

    if (!prompt.trim()) {
      await this.sendResponse({
        chatId,
        channel,
        text: 'Please provide a prompt. Example: /parallel create a hello world app',
      });
      return;
    }

    // Send "running" message
    await this.sendResponse({
      chatId,
      channel,
      text: `🚀 Running all agents in parallel...\n\nPrompt: ${prompt.substring(0, 100)}${prompt.length > 100 ? '...' : ''}`,
    });

    // Get enabled agents
    const enabledAgents: CodingAgent[] = ['claude-code', 'opencode', 'codex', 'pi', 'cursor', 'grok'];

    // Run all agents in parallel (with per-agent fallback)
    const results = await Promise.allSettled(
      enabledAgents.map(agent =>
        this.runWithFallback(agent, {
          prompt,
          agent,
          model: this.getDefaultModelConfig(agent),
          context: { workingDir: this.workingDir },
          browserTools: true,
            })
      )
    );

    // Format results
    let responseText = `📊 Parallel Results (${enabledAgents.length} agents)\n\n`;
    
    for (let i = 0; i < enabledAgents.length; i++) {
      const agent = enabledAgents[i];
      const result = results[i] as PromiseSettledResult<any>;
      
      responseText += `─── ${agent.toUpperCase()} ───\n`;
      
      if (result.status === 'fulfilled') {
        const res = result.value;
        if (res.success) {
          // Truncate long responses
          const output = res.output.length > 800 
            ? res.output.substring(0, 800) + '...\n_(truncated)_' 
            : res.output;
          responseText += output + '\n\n';
        } else {
          responseText += `❌ Error: ${res.error}\n\n`;
        }
      } else {
        responseText += `❌ Failed: ${result.reason}\n\n`;
      }
    }

    await this.sendResponse({
      chatId,
      channel,
      text: responseText,
    });
  }

  private commandChatContext(message: UserMessage) {
    const id = this.resolveChatId(message.channel, message.userId);
    const chat = id ? this.chatManager.get(id) : undefined;
    return {
      chat,
      workingDir: chat ? this.resolveChatWorkingDir(chat) : this.workingDir,
      baseConv: chat ? `chat-${chat.id}` : `${message.channel}-${message.chatId}`,
    };
  }

  private async runBot(message: UserMessage, botName: string, task: string): Promise<void> {
    const { chatId, channel } = message;
    const { chat: memoryChat, workingDir, baseConv } = this.commandChatContext(message);
    const bot = this.workspaceManager.getBotManager().getBot(botName);

    if (!bot) {
      await this.sendResponse({
        chatId,
        channel,
        text: `Bot "${botName}" not found.\n\nAvailable bots:\n${this.workspaceManager.getBotManager().listBots()}`,
      });
      return;
    }

    if (!task.trim()) {
      await this.sendResponse({
        chatId,
        channel,
        text: `Usage: /bot ${botName} <task>\n\nExample: /bot ${botName} design a REST API`,
      });
      return;
    }

    // Roles inherit the configured execution default.
    const codingAgent = this.getDefaultAgent();
    const model = this.getDefaultModelName(codingAgent);

    await this.sendResponse({
      chatId,
      channel,
      text: `👷 Running bot: **${bot.name}** (${bot.personality.role})\n\nAgent: ${codingAgent}\nModel: ${model}\nTask: ${task.substring(0, 100)}${task.length > 100 ? '...' : ''}`,
    });

    // Build cold-start bootstrap prompt — runBotStep only invokes the
    // closure when no warm session exists (or it expired / wrong agent).
    const buildBootstrapPrompt = () => {
      const basePrompt = this.workspaceManager.getBotManager().buildBotPrompt(botName, task);
      return this.wrapPromptWithMemory(basePrompt, task, botName, !!memoryChat?.botChat, memoryChat?.workspaceName, workingDir);
    };

    const modelConfig = this.getDefaultModelConfig(codingAgent);
    const handler = this.handlers.get(channel);
    const onStream = handler?.streamText ? (text: string) => handler.streamText!(text) : undefined;
    const botConv = this.botConversationId(baseConv, { bot: botName });

    // Single-bot invocation: blackboard is unused (no peers to hand off
    // to) but runBotStep needs a value for delta tracking.
    const { response } = await this.runBotStep({
      conversationId: botConv,
      workingDir, browserChatId: memoryChat?.id,
      botName,
      task,
      blackboard: new TeamBlackboard(),
      codingAgent,
      modelConfig,
      buildBootstrapPrompt,
      onStream,
      skipPermissions: this.getSkipPermissions(),
    });


    const replyText = response.success
      ? `✅ **${bot.name}** completed:\n\n${response.output}`
      : `❌ **${bot.name}** failed: ${response.error}`;

    await this.sendResponse({
      chatId,
      channel,
      text: replyText,
    });
  }

  /**
   * Iteratively drives the team Advisor. Returns the chronological run result
   * or `{ fallback: true }` when the Advisor fails on turn 1 — caller should
   * fall back to running all members in input order.
   *
   * Mid-run Advisor failures (turn 2+) end the loop gracefully: the parts
   * collected so far are returned with `fallbackMidRun` set so the caller
   * can annotate the user-visible header.
   */
  private async runAdvisorLoop(
    team: { members: string[] },
    task: string,
    signal: AbortSignal | undefined,
    chatAgent: CodingAgent | undefined,
    chatModel: ModelConfig | undefined,
    perStep: (msg:
      | { kind: 'route'; step: number; bot: string; reason: string; isRevision: boolean }
      | { kind: 'blackboard'; step: number; bot: string; summary: string; blackboard: BlackboardSnapshot }
    ) => void | Promise<void>,
    runBot: (bot: string, prompt: string, codingAgent: CodingAgent, modelConfig: ModelConfig | undefined, blackboard: TeamBlackboard) => Promise<BotRunResult>,
    onStepDone?: (d: { step: number; bot: string; failed: boolean; error?: string; fallback?: BotRunResult['fallback']; authRequired?: AgentResponse['authRequired'] }) => void,
    coordinator?: { agent: CodingAgent; model?: ModelConfig },
    /** The user's own words, without composed chat context; gates the Aide first route. */
    firstRouteTask?: string,
  ): Promise<
    | { fallback: true; fallbackReason: string }
    | {
        fallback: false;
        paused?: undefined;
        parts: Array<{ step: number; bot: string; output: string; isRevision: boolean }>;
        finalSummary: string;
        fallbackMidRun?: { reason: string };
        blackboard: TeamBlackboard;
        thinkingByStep?: Record<number, string>;
      }
    | {
        fallback: false;
        paused: {
          history: AdvisorHistoryEntry[];
          lastBot: string;
          lastOutput: string;
          parts: Array<{ step: number; bot: string; output: string; isRevision: boolean }>;
          seenBots: string[];
          step: number;
          askingBot: string;
          question: string;
          options?: string[];
        };
        blackboard: TeamBlackboard;
      }
  > {
    const botManager = this.workspaceManager.getBotManager();
    const members = team.members;
    const cap = Math.max(Math.min(2 * members.length, 12), 4);
    const FORWARD_HOP_CAP = 2;

    const history: AdvisorHistoryEntry[] = [];
    let lastBot: string | null = null;
    let lastOutput: string | null = null;
    const parts: Array<{ step: number; bot: string; output: string; isRevision: boolean }> = [];
    let finalSummary = '';
    let fallbackMidRun: { reason: string } | undefined;
    const blackboard = new TeamBlackboard();
    const thinkingByStep: Record<number, string> = {};

    const { agent: mAgent, model: mModel } = coordinator ?? this.getAdvisorAgentAndModel();
    const seenBots = new Set<string>();

    // When set, skip the next Advisor call and run this bot directly
    // (used when a bot emits `[ASK: <teammate>]: q` to forward).
    let directNext: { bot: string; instruction: string } | null = null;
    // When set, the next Advisor turn arbitrates this pending question
    // (used when a bot emits `[ASK_USER]:` or forwards to an unknown target).
    let pendingArbitration: { bot: string; question: string; options?: string[] } | null = null;
    // Number of consecutive direct forwards since the last Advisor turn.
    let forwardHops = 0;

    for (let step = 1; step <= cap; step++) {
      if (signal?.aborted) break;

      let turnNext: string;
      let turnInstruction: string;
      let turnReason: string;
      let isRevision: boolean;

      if (directNext) {
        turnNext = directNext.bot;
        turnInstruction = directNext.instruction;
        turnReason = `Forwarded from ${lastBot ?? 'previous bot'}`;
        isRevision = seenBots.has(turnNext);
        directNext = null;
      } else {
        const advisorInput = {
          task,
          members: members.map(n => ({ name: n, hint: botManager.getDispatchHint(n) })),
          history, lastBot, lastOutput,
          pendingQuestion: pendingArbitration ?? undefined,
        };
        // Judge simplicity on the user's request, not the composed prompt
        // (chat context and addressed-bot notes make it multi-line). The bot
        // still receives the full task as its instruction.
        const routeInput = { ...advisorInput, task: firstRouteTask?.trim() || task };
        const firstRoute = canUseAideForFirstRoute(routeInput) && this.isAideConfigured()
          ? await routeAutomaticFirst(routeInput, this.getAideOptions(signal, false)) : null;
        if (signal?.aborted) break;
        const turn: AdvisorTurn = firstRoute ? { ...firstRoute, instruction: task } : await runAdvisor(
          advisorInput,
          { agent: mAgent, model: mModel, runner: this.advisorRunner, signal },
        );
        if (turn.fallback) {
          if (parts.length === 0) {
            return { fallback: true, fallbackReason: turn.fallbackReason ?? 'unknown' };
          }
          fallbackMidRun = { reason: turn.fallbackReason ?? 'unknown' };
          break;
        }
        if (lastBot && turn.summary_of_last) {
          history.push({ bot: lastBot, summary: turn.summary_of_last });
        }
        if (pendingArbitration && turn.escalateToUser) {
          // Strip the [ASK_USER] marker line from the asker's persisted output
          // so it doesn't leak into the run log when the team finalizes after
          // the user replies.
          const strippedLastOutput = stripAskMarker(lastOutput ?? '');
          const strippedParts = parts.map((p, i) =>
            i === parts.length - 1 && p.bot === pendingArbitration!.bot
              ? { ...p, output: stripAskMarker(p.output) }
              : p,
          );
          return {
            fallback: false,
            paused: {
              history,
              lastBot: pendingArbitration.bot,
              lastOutput: strippedLastOutput,
              parts: strippedParts,
              seenBots: Array.from(seenBots),
              step,
              askingBot: pendingArbitration.bot,
              question: pendingArbitration.question,
              options: pendingArbitration.options,
            },
            blackboard,
          };
        }
        if (turn.done || !turn.next) {
          finalSummary = turn.final_summary ?? '';
          break;
        }
        turnNext = turn.next;
        turnInstruction = turn.instruction;
        turnReason = turn.reason ?? '';
        isRevision = seenBots.has(turn.next);
        pendingArbitration = null;
        forwardHops = 0;
      }

      await perStep({ kind: 'route', step, bot: turnNext, reason: turnReason, isRevision });

      const codingAgent = (chatAgent ?? this.getDefaultAgent()) as CodingAgent;
      const modelConfig = chatModel ?? this.getDefaultModelConfig(codingAgent);

      const stepTaskBody = this.composeStepTask(task, turnInstruction, lastBot, lastOutput);
      // Build a per-step "last did" map from Advisor history: latest entry per bot.
      const lastDidByBot = new Map<string, string>();
      for (const h of history) lastDidByBot.set(h.bot, h.summary);
      const teamRoster = members
        .filter(n => n !== turnNext)
        .map(n => ({
          name: n,
          hint: botManager.getDispatchHint(n),
          lastDid: lastDidByBot.get(n),
        }));
      const prompt = botManager.buildTeamBotPrompt(
        turnNext,
        stepTaskBody,
        teamRoster,
        blackboard.renderForBot(turnNext),
      );

      const response = await runBot(turnNext, prompt, codingAgent, modelConfig, blackboard);
      if (!response.success) {
        onStepDone?.({ step, bot: turnNext, failed: true, error: response.error, authRequired: response.authRequired });
        fallbackMidRun = { reason: `bot ${turnNext} failed: ${response.error ?? 'unknown'}` };
        break;
      }
      if (response.thinking) thinkingByStep[step] = response.thinking;
      // Pull structured markers out before anything downstream sees the
      // output — users get clean prose, blackboard collects the structure.
      const ingested = blackboard.ingest(turnNext, step, response.output);
      const cleanOutput = ingested.stripped;
      const deltaSummary = blackboard.summarizeDelta(ingested.added);
      if (deltaSummary) await perStep({ kind: 'blackboard', step, bot: turnNext, summary: deltaSummary, blackboard: blackboard.toJSON() });

      parts.push({ step, bot: turnNext, output: cleanOutput, isRevision });
      onStepDone?.({ step, bot: turnNext, failed: false, fallback: response.fallback });
      seenBots.add(turnNext);
      lastBot = turnNext;
      lastOutput = cleanOutput;

      const ask = parseAsk(cleanOutput);
      if (!ask) continue;

      if (ask.kind === 'team') {
        const targetValid = members.includes(ask.target) && ask.target !== turnNext;
        if (targetValid && forwardHops < FORWARD_HOP_CAP) {
          forwardHops += 1;
          // Record the forward in history so the Advisor retains visibility of
          // the asking bot's contribution despite skipping the Advisor turn.
          history.push({
            bot: turnNext,
            summary: `Asked ${ask.target}: "${ask.question}"`,
          });
          directNext = {
            bot: ask.target,
            instruction: `${turnNext} forwarded a question to you: "${ask.question}". Answer it concisely so the team can continue.`,
          };
          continue;
        }
        // Invalid target or hop cap exceeded → Advisor arbitrates.
        pendingArbitration = { bot: turnNext, question: ask.question, options: undefined };
        continue;
      }
      // kind === 'user' → Advisor arbitrates whether to route or escalate.
      pendingArbitration = { bot: turnNext, question: ask.question, options: ask.options };
    }

    // Cap exhausted without explicit done. The Aide finalizer summarizes
    // capped runs, so only ask the Advisor for a closing summary when no Aide
    // is configured — otherwise the run would end with no model conclusion.
    // Skip when the user aborted: no fresh request after cancellation.
    if (!finalSummary && parts.length > 0 && !fallbackMidRun && !signal?.aborted && !this.isAideConfigured()) {
      const closing = await runAdvisor(
        {
          task,
          members: members.map(n => ({ name: n, hint: botManager.getDispatchHint(n) })),
          history,
          lastBot,
          lastOutput,
          finalize: true,
        },
        { agent: mAgent, model: mModel, runner: this.advisorRunner, signal },
      );
      if (!closing.fallback) finalSummary = closing.final_summary ?? '';
    }

    return { fallback: false, parts, finalSummary, fallbackMidRun, blackboard, thinkingByStep };
  }

  private composeStepTask(
    originalTask: string,
    instruction: string,
    lastBot: string | null,
    lastOutput: string | null,
  ): string {
    const sections: string[] = [];
    if (instruction.trim()) sections.push(instruction.trim());
    sections.push(`Original task: ${originalTask}`);
    if (lastBot && lastOutput) {
      sections.push(`Previous bot (${lastBot}) output:\n${lastOutput}`);
    }
    return sections.join('\n\n');
  }

  /**
   * Close a team run with the Aide final and nothing else. Every surface ends
   * the same way; the only difference is who sends it. A surface with
   * per-bot bubbles (chat) publishes the final itself from the persisted
   * member messages, so this is a no-op there. A surface without them
   * (channels) gets the same summary sent here from the in-memory steps.
   */
  private async notifyTeamFinal(
    emitter: TeamEmitter,
    teamName: string,
    task: string,
    steps: TeamStepRecord[],
    signal?: AbortSignal,
    advisorSummary?: string,
  ): Promise<void> {
    if (emitter.rendersBotBubbles) return;
    const teamTurnId = `channel:${teamName}`;
    const workingDir = emitter.workingDir;
    // Snapshot member images up front so the summary's Image lines carry them
    // and the final text reuses the same copies.
    const mediaCache = new Map<string, FileAttachment>();
    const records = teamStepRecords(steps, teamTurnId, teamName).map(record => {
      if (!workingDir) return record;
      const media = extractOutputImages(record.content, { workingDir, cache: mediaCache });
      return media.images.length ? { ...record, content: media.text, attachments: media.images } : record;
    });
    const final = await composeTeamFinal({
      teamTurnId,
      teamName,
      messages: records,
      advisorSummary,
      task,
      signal,
      run: this.isAideConfigured()
        ? (prompt, s) => runAide(prompt, { ...this.getAideOptions(s, false), retries: 0 })
        : undefined,
    });
    const text = final?.content.trim();
    if (!text) return;
    if (!workingDir) { await emitter.notify(text); return; }
    const media = extractOutputImages(text, { workingDir, cache: mediaCache });
    await emitter.notify(media.text, undefined, media.images);
  }

  private async runTeamTask(
    message: UserMessage,
    teamName: string,
    task: string,
    opts: { forceAll?: boolean } = {},
  ): Promise<void> {
    const { chatId, channel } = message;
    const { chat: memoryChat, workingDir, baseConv } = this.commandChatContext(message);
    const stateChatId = memoryChat?.id ?? chatId;

    if (!teamName || !task.trim()) {
      const teamList = this.workspaceManager.listTeams();
      await this.sendResponse({
        chatId,
        channel,
        text: `Usage: /team <name> [--all] <task>\n\nAvailable teams:\n${teamList}`,
      });
      return;
    }

    const team = this.workspaceManager.getTeam(teamName);
    if (!team) {
      const teamList = this.workspaceManager.listTeams();
      await this.sendResponse({
        chatId,
        channel,
        text: `Team "${teamName}" not found.\n\nAvailable teams:\n${teamList}`,
      });
      return;
    }

    const handler = this.handlers.get(channel);
    const { members, dispatch } = team;
    const teamConv = this.botConversationId(baseConv, { team: teamName });
    const turnTeamTurnId = randomUUID();

    // Helper to run one bot once, used by both the Advisor loop and the
    // legacy "all members in input order" fallback. Routes through
    // runBotStep so subsequent invocations of the same bot reuse
    // the warm CLI session via --resume.
    const runOneBot = async (
      botName: string,
      prompt: string,
      codingAgent: CodingAgent,
      modelConfig: ModelConfig | undefined,
      blackboard: TeamBlackboard,
      onThinking?: (text: string) => void,
    ): Promise<BotRunResult> => {
      const onStream = handler?.streamText ? (text: string) => handler.streamText!(text) : undefined;
      const { response } = await this.runBotStep({
        conversationId: teamConv,
        workingDir, browserChatId: memoryChat?.id,
        botName,
        task,
        blackboard,
        codingAgent,
        modelConfig,
        buildBootstrapPrompt: () => this.wrapPromptWithMemory(prompt, task, botName, !!memoryChat?.botChat, memoryChat?.workspaceName, workingDir),
        onStream,
        onThinking,
        skipPermissions: this.getSkipPermissions(),
      });
      return response.success
        ? { success: true, output: response.output, thinking: response.thinking || undefined, fallback: response.fallback }
        : { success: false, output: '', error: response.error, authRequired: response.authRequired };
    };

    const useAdvisor = dispatch === 'auto' && !opts.forceAll;

    if (useAdvisor) {
      await this.sendResponse({
        chatId,
        channel,
        text: `🧭 Advisor running team **${teamName}**\nTask: ${task.substring(0, 100)}${task.length > 100 ? '...' : ''}`,
      });

      const result = await this.runAdvisorLoop(
        team,
        task,
        undefined,
        undefined,
        undefined,
        async (msg) => {
          if (msg.kind === 'route') {
            await this.sendResponse({
              chatId,
              channel,
              text: `🔄 Step ${msg.step}: **${msg.bot}**${msg.isRevision ? ' (revision)' : ''} — ${msg.reason}`,
            });
          } else {
            await this.sendResponse({ chatId, channel, text: msg.summary });
          }
        },
        runOneBot,
      );

      if (result.fallback) {
        await this.sendResponse({
          chatId,
          channel,
          text: `⚠️ Auto-routing failed (${result.fallbackReason}), running all members.`,
        });
        const fbEmitter = new ChannelEmitter((r) => this.sendResponse(r), handler?.streamText ? (t: string) => handler.streamText!(t) : undefined, message.chatId, message.channel, workingDir);
        await this.runAllMembersInOrder(fbEmitter, stateChatId, baseConv, teamName, members, task, runOneBot, { teamTurnId: turnTeamTurnId });
        return;
      }

      if ('paused' in result && result.paused) {
        const p = result.paused;
        const wm = this.workspaceManager.getBotManager();
        const askBotName = wm.getBot(p.askingBot)?.name ?? p.askingBot;
        this.persistPendingTeam(stateChatId, {
          mode: 'auto',
          teamName,
          task,
          teamTurnId: turnTeamTurnId,
          history: p.history,
          lastBot: p.lastBot,
          lastOutput: p.lastOutput,
          partsSoFar: p.parts,
          seenBots: p.seenBots,
          step: p.step,
          askingBot: p.askingBot,
          question: p.question,
          options: p.options,
          askedAt: Date.now(),
          blackboard: result.blackboard.toJSON(),
          botAnchors: this.snapshotBotAnchors(teamConv),
        });
        const rendered1 = renderQuestion(askBotName, p.question, p.options);
        await this.sendResponse({
          chatId: message.chatId,
          channel: message.channel,
          text: rendered1.text,
          choices: rendered1.choices,
        });
        return;
      }

      if (result.fallbackMidRun) {
        await this.sendResponse({
          chatId,
          channel,
          text: `⚠️ Advisor halted mid-run: ${result.fallbackMidRun.reason}`,
        });
      }

      // Same closing contract as every other surface: the Aide final only.
      const finalEmitter = new ChannelEmitter((r) => this.sendResponse(r), undefined, chatId, channel, workingDir);
      await this.notifyTeamFinal(
        finalEmitter, teamName, task,
        result.parts.map(p => ({ step: p.step, bot: p.bot, output: p.output })),
        undefined, result.fallbackMidRun ? undefined : result.finalSummary,
      );
      return;
    }

    // Sequential/graph teams may answer a simple informational question with
    // one bot. The routing gate fails closed to the full workflow, and
    // `--all` always bypasses it.
    if (dispatch === 'sequential' && !opts.forceAll) {
      const fastPath = await this.decideSequentialFastPath(members, task, workingDir);
      if (fastPath.route === 'single_bot') {
        await this.sendResponse({
          chatId,
          channel,
          text: `Direct answer via **${fastPath.bot}** — ${fastPath.reason}`,
        });
        const directEmitter = new ChannelEmitter((r) => this.sendResponse(r), handler?.streamText ? (t: string) => handler.streamText!(t) : undefined, message.chatId, message.channel, workingDir);
        await this.runAllMembersInOrder(directEmitter, stateChatId, baseConv, teamName, [fastPath.bot], task, runOneBot, { teamTurnId: turnTeamTurnId });
        return;
      }
    }

    // dispatch === 'sequential' OR forceAll: full workflow path
    if (!opts.forceAll && team.graph) {
      await this.runSequentialGraphForChat(message, teamName, team.graph, task, runOneBot, turnTeamTurnId, { chatId: stateChatId, baseConv, workingDir });
      return;
    }
    const headerSuffix = opts.forceAll ? ' [--all override]' : '';
    await this.sendResponse({
      chatId,
      channel,
      text: `👥 Running team **${teamName}** (${members.join(' → ')})${headerSuffix}\nTask: ${task.substring(0, 100)}${task.length > 100 ? '...' : ''}`,
    });
    const allEmitter = new ChannelEmitter((r) => this.sendResponse(r), handler?.streamText ? (t: string) => handler.streamText!(t) : undefined, message.chatId, message.channel, workingDir);
    await this.runAllMembersInOrder(allEmitter, stateChatId, baseConv, teamName, members, task, runOneBot, { teamTurnId: turnTeamTurnId });
  }

  /** The task the current turn runs in. A team started from a channel command
   *  has no turn context: it belongs to the main conversation. */
  private turnTaskId(chatId: string): string | undefined {
    const turn = turnTaskContext.getStore();
    if (turn) return turn.taskId;
    const chat = this.chatManager.get(chatId);
    return chat && mainConversation(chat).messages.slice().reverse().find(m => m.role === 'user')?.taskId;
  }

  /** `taskId` when it is one of the chat's threads. */
  private threadIdOf(chatId: string, taskId: string | undefined): string | undefined {
    return threadOfRoute(this.chatManager.get(chatId)!, { taskId });
  }

  /** The thread the current turn of this chat runs in, if it runs in one. */
  private runningThread(chatId: string): string | undefined {
    const taskId = turnTaskContext.getStore()?.taskId;
    return taskId && this.chatManager?.get(chatId) ? this.threadIdOf(chatId, taskId) : undefined;
  }

  /** The agent + model a chat's turn runs on. A thread runs on the Threads
   *  setting where it names something, and on the main chat's for the rest. */
  private chatExecution(chat: Chat, threadId: string | undefined): { agent: CodingAgent; model?: string } {
    const main = { agent: (chat.agent ?? this.getDefaultAgent()) as CodingAgent, model: chat.model };
    if (!threadId) return main;
    return threadExecution(main, this.config.threads, (agent, model) => {
      const entry = this.configManager?.getModel(model);
      return !entry || modelFitsApiType(entry.apiType, AGENT_API_TYPE[agent]);
    });
  }

  /**
   * Resume a paused team using the user's answer to a bot's [ASK_USER] question.
   * Caller (handleMessage) is responsible for clearing chat.pendingTeam BEFORE invoking this,
   * so any new pause state we set here is not stomped.
   */
  /**
   * Persist pending-team state on a chat. If the chat doesn't exist (e.g. some
   * channels haven't created a Codey chat record), log a clear warning — the
   * run effectively can't be resumed since we have nowhere to attach the
   * answer.
   */
  private persistPendingTeam(chatId: string, pending: PendingTeamState): boolean {
    try {
      pending.taskId = this.turnTaskId(chatId);
      this.chatManager.setPendingTeam(chatId, pending, this.threadIdOf(chatId, pending.taskId));
      return true;
    } catch (err) {
      this.logger.warn(
        `Cannot persist paused team for chat ${chatId} (${(err as Error).message}); ` +
          `team "${pending.teamName}" surfaced "${pending.question}" but no chat record exists to track the reply.`,
      );
      return false;
    }
  }

  private async resumeTeamFromAnswer(
    chatId: string,
    convBase: string,
    pending: PendingTeamState,
    answer: string,
    emitter: TeamEmitter,
    signal?: AbortSignal,
  ): Promise<string> {
    const resumedChat = this.chatManager.get(chatId);
    const globalBotChat = resumedChat?.botChat;
    const execution = resumedChat && this.chatExecution(resumedChat, this.threadIdOf(chatId, pending.taskId));
    const resumeAgent = execution?.agent ?? this.getDefaultAgent();
    const resumeModel = execution?.model
      ? this.getModelConfig(resumeAgent, execution.model) : this.getDefaultModelConfig(resumeAgent);
    const nextResumeStep = Math.max(
      0,
      ...(this.chatManager.get(chatId)?.messages
        .filter(message => message.teamTurnId === pending.teamTurnId)
        .map(message => message.step ?? 0) ?? []),
    ) + 1;
    const recordResumeFailure = (bot: string, reason: string) => {
      emitter.beginBot?.({ step: nextResumeStep, bot });
      emitter.endBot?.('failed', { failureReason: reason });
    };
    // An ad-hoc team built from @mentions has no registry entry; its member
    // list travels with the pending state instead.
    const adHocMembers = 'members' in pending && pending.members?.length ? pending.members : undefined;
    const team: TeamConfig | undefined = globalBotChat
      ? { members: adHocMembers ?? globalBotChat.members, dispatch: pending.mode === 'auto' ? 'auto' : 'sequential' }
      // The saved list wins over the team as it is now: `memberIndex` points
      // into it, and the run may have been for one member only.
      : adHocMembers
        ? { ...this.workspaceManager.getTeam(pending.teamName), members: adHocMembers, dispatch: pending.mode === 'auto' ? 'auto' : 'sequential' }
        : this.workspaceManager.getTeam(pending.teamName);
    if (!team) {
      recordResumeFailure('Team', `Team "${pending.teamName}" no longer exists`);
      await emitter.notify(`Team \`${pending.teamName}\` no longer exists; the paused run was dropped.`);
      return emitter.transcript;
    }
    const teamConv = this.botConversationId(convBase, { team: pending.teamName });
    // Rehydrate any warm bot sessions captured at pause time so the
    // resumed step continues `--resume`-ing instead of re-bootstrapping.
    await this.rehydrateBotAnchors(teamConv, pending.botAnchors);
    const runOneBot = async (
      botName: string,
      prompt: string,
      codingAgent: CodingAgent,
      modelConfig: ModelConfig | undefined,
      blackboard: TeamBlackboard,
      onThinking?: (text: string) => void,
    ): Promise<BotRunResult> => {
      const { response } = await this.runBotStep({
        conversationId: teamConv,
        botName,
        task: pending.task,
        browserChatId: resumedChat ? chatId : undefined,
        onPermissionDenials: emitter.permissionDenials ? denials => emitter.permissionDenials!(denials) : undefined,
        blackboard,
        codingAgent,
        modelConfig,
        effort: resolveEffort({ chat: resumedChat?.effort }),
        buildBootstrapPrompt: () => this.wrapPromptWithMemory(prompt, pending.task, botName, !!globalBotChat, resumedChat?.workspaceName, resumedChat ? this.resolveChatWorkingDir(resumedChat) : undefined),
        onStream: (text: string) => emitter.onStream(text),
        onThinking: onThinking ?? ((text: string) => emitter.onThinking(text, 0)),
        signal,
        workingDir: resumedChat ? this.resolveChatWorkingDir(resumedChat) : undefined,
        skipPermissions: this.getSkipPermissions(),
      });
      return response.success
        ? { success: true, output: response.output, thinking: response.thinking || undefined, fallback: response.fallback }
        : { success: false, output: '', error: response.error, authRequired: response.authRequired };
    };

    if (pending.mode === 'sequential') {
      const wm = this.workspaceManager.getBotManager();
      const memberName = team.members[pending.memberIndex];
      const codingAgent = resumeAgent;
      const modelConfig = resumeModel;
      const seqRoster = team.members.map(n => ({ name: n, hint: wm.getDispatchHint(n) }));
      const seqNextName = team.members[pending.memberIndex + 1];
      const seqNextBot = seqNextName
        ? { name: seqNextName, hint: wm.getDispatchHint(seqNextName) }
        : null;
      const blackboard = TeamBlackboard.fromJSON(pending.blackboard);
      const reprompt = wm.buildSequentialBotPrompt(
        memberName,
        `${pending.carry}\n\n[User answer to your question "${pending.question}"]:\n${answer}`,
        seqRoster,
        seqNextBot,
        blackboard.renderForBot(memberName),
      );
      await emitter.status(`🔄 Resuming **${memberName}** with your answer…`);
      emitter.beginBot?.({ step: nextResumeStep, bot: memberName, ...this.botLabel(memberName, codingAgent, modelConfig) });
      const response = await runOneBot(memberName, reprompt, codingAgent, modelConfig, blackboard);
      if (!response.success) {
        emitter.endBot?.('failed', { failureReason: response.error ?? 'Bot failed without an error message', authRequired: response.authRequired });
        await emitter.notify(`❌ Bot **${memberName}** failed on resume: ${response.error}`);
        return emitter.transcript;
      }
      const ingested = blackboard.ingest(memberName, pending.memberIndex + 1, response.output);
      response.output = ingested.stripped;
      const deltaSummary = blackboard.summarizeDelta(ingested.added);
      if (deltaSummary) {
        if (emitter.updateBlackboard) emitter.updateBlackboard(blackboard.toJSON());
        else await emitter.status(deltaSummary);
      }
      const ask = parseAskUser(response.output);
      if (ask) {
        // Carry the prior state forward (members, task, anchors...) and change
        // only what this pause changed, so a new field cannot silently drop out.
        this.persistPendingTeam(chatId, {
          ...pending,
          askingBot: memberName,
          question: ask.question,
          options: ask.options,
          askedAt: Date.now(),
          blackboard: blackboard.toJSON(),
          botAnchors: this.snapshotBotAnchors(teamConv),
        });
        const rendered2 = renderQuestion(memberName, ask.question, ask.options);
        await emitter.notify(rendered2.text, rendered2.choices);
        emitter.endBot?.('askedUser', { nextUserAction: { text: ask.question, options: ask.options }, fallback: response.fallback });
        return emitter.transcript;
      }
      emitter.endBot?.('done', { fallback: response.fallback });
      const carryForNext = `Previous bot output:\n${response.output}\n\nYour task: ${pending.task}`;
      const priorResults: string[] = [`**${memberName}**: ${response.output}`];
      await this.runAllMembersInOrder(
        emitter,
        chatId,
        convBase,
        pending.teamName,
        team.members,
        pending.task,
        runOneBot,
        { fallbackAgent: resumeAgent, fallbackModel: resumeModel, signal, startIndex: pending.memberIndex + 1, startStep: nextResumeStep + 1, startCarry: carryForNext, priorResults, blackboard, conversationId: teamConv, teamTurnId: pending.teamTurnId },
      );
      return emitter.transcript;
    }

    if (pending.mode === 'graph') {
      if (!team.graph) {
        recordResumeFailure('Team', `Team "${pending.teamName}" no longer has a flow graph`);
        await emitter.notify(`Team \`${pending.teamName}\` no longer has a flow graph; the paused run was dropped.`);
        return emitter.transcript;
      }
      const state: GraphRunState = { currentNodeId: pending.graphState.currentNodeId, hops: pending.graphState.hops, status: 'running', visited: pending.graphState.visited, runStreak: pending.graphState.runStreak ?? 0 };
      const blackboard = TeamBlackboard.fromJSON(pending.blackboard);
      await this.continueGraphRun(
        emitter, chatId, convBase,
        pending.teamName, pending.teamTurnId, team.graph, pending.task, state, blackboard, pending.results,
        runOneBot, { fallbackAgent: resumeAgent, fallbackModel: resumeModel, signal, resume: { question: pending.question, answer } },
      );
      return emitter.transcript;
    }

    // mode === 'auto'
    const { agent: mAgent, model: mModel } = this.getAdvisorAgentAndModel();
    const wm = this.workspaceManager.getBotManager();
    const turn = await runAdvisor(
      {
        task: pending.task,
        members: team.members.map(n => ({ name: n, hint: wm.getDispatchHint(n) })),
        history: pending.history,
        lastBot: pending.lastBot,
        lastOutput: pending.lastOutput,
        userClarification: {
          bot: pending.askingBot,
          question: pending.question,
          answer,
        },
      },
      { agent: mAgent, model: mModel, runner: this.advisorRunner, signal },
    );
    if (turn.fallback) {
      recordResumeFailure('Advisor', turn.fallbackReason ?? 'Advisor failed without an error message');
      await emitter.notify(`⚠️ Advisor failed on resume (${turn.fallbackReason}). Paused run dropped.`);
      return emitter.transcript;
    }
    const seededHistory: AdvisorHistoryEntry[] = [
      ...pending.history,
      { bot: pending.askingBot, summary: `User clarified: ${pending.question} → ${answer}` },
    ];
    if (turn.done || !turn.next) {
      await this.notifyTeamFinal(emitter, pending.teamName, pending.task, pending.partsSoFar, signal);
      return emitter.transcript;
    }
    const isRevision = pending.seenBots.includes(turn.next);
    await emitter.status(`🔄 Step ${pending.step}: **${turn.next}**${isRevision ? ' (revision)' : ''} — ${turn.reason}`);
    const codingAgent = resumeAgent;
    const modelConfig = resumeModel;
    const stepTaskBody = this.composeStepTask(pending.task, turn.instruction, pending.lastBot, pending.lastOutput);
    // Use the team-aware builder so the resumed bot also sees the blackboard
    // and the marker protocol — keeps post-pause steps consistent with pre-pause.
    const resumeRoster = team.members
      .filter(n => n !== turn.next)
      .map(n => ({ name: n, hint: wm.getDispatchHint(n) }));
    const resumeBoardForPrompt = TeamBlackboard.fromJSON(pending.blackboard);
    const stepPrompt = wm.buildTeamBotPrompt(
      turn.next,
      stepTaskBody,
      resumeRoster,
      resumeBoardForPrompt.renderForBot(turn.next),
    );
    emitter.beginBot?.({ step: nextResumeStep, bot: turn.next, reason: turn.reason, ...this.botLabel(turn.next, codingAgent, modelConfig) });
    const response = await runOneBot(turn.next, stepPrompt, codingAgent, modelConfig, resumeBoardForPrompt);
    if (!response.success) {
      emitter.endBot?.('failed', { failureReason: response.error ?? 'Bot failed without an error message', authRequired: response.authRequired });
      await emitter.notify(`❌ Bot **${turn.next}** failed on resume: ${response.error}`);
      return emitter.transcript;
    }
    // Restore the blackboard captured at pause time so resumed step + future
    // pauses keep accumulating against the same shared state.
    const resumeBoard = TeamBlackboard.fromJSON(pending.blackboard);
    const resumeIngest = resumeBoard.ingest(turn.next, pending.step, response.output);
    response.output = resumeIngest.stripped;
    const ask = parseAskUser(response.output);
    const newParts = [...pending.partsSoFar, { step: pending.step, bot: turn.next, output: response.output, isRevision }];
    const newSeen = Array.from(new Set([...pending.seenBots, turn.next]));
    const newHistory = turn.summary_of_last
      ? [...seededHistory, { bot: pending.askingBot, summary: turn.summary_of_last }]
      : seededHistory;
    if (ask) {
      // Same as the sequential re-pause: spread the prior state, override the
      // fields this step moved.
      this.persistPendingTeam(chatId, {
        ...pending,
        history: newHistory,
        lastBot: turn.next,
        lastOutput: response.output,
        partsSoFar: newParts,
        seenBots: newSeen,
        step: pending.step + 1,
        askingBot: turn.next,
        question: ask.question,
        options: ask.options,
        blackboard: resumeBoard.toJSON(),
        askedAt: Date.now(),
        botAnchors: this.snapshotBotAnchors(teamConv),
      });
      const rendered3 = renderQuestion(turn.next, ask.question, ask.options);
      await emitter.notify(rendered3.text, rendered3.choices);
      emitter.endBot?.('askedUser', { nextUserAction: { text: ask.question, options: ask.options }, fallback: response.fallback });
      return emitter.transcript;
    }
    emitter.endBot?.('done', { fallback: response.fallback });
    await this.notifyTeamFinal(emitter, pending.teamName, pending.task, newParts, signal);
    return emitter.transcript;
  }

  private async runAllMembersInOrder(
    emitter: TeamEmitter,
    chatId: string,
    convBase: string,
    teamName: string,
    members: string[],
    task: string,
    runOneBot: (
      botName: string,
      prompt: string,
      codingAgent: CodingAgent,
      modelConfig: ModelConfig | undefined,
      blackboard: TeamBlackboard,
      onThinking?: (text: string) => void,
    ) => Promise<BotRunResult>,
    opts: { startIndex?: number; startStep?: number; startCarry?: string; priorResults?: string[]; blackboard?: TeamBlackboard; conversationId?: string; signal?: AbortSignal; fallbackAgent?: CodingAgent; fallbackModel?: ModelConfig; teamTurnId?: string; firstReason?: string } = {},
  ): Promise<{ thinkingByStep: Record<number, string> }> {
    const botManager = this.workspaceManager.getBotManager();
    const results: string[] = opts.priorResults ? [...opts.priorResults] : [];
    let currentTask = opts.startCarry ?? task;
    const blackboard = opts.blackboard ?? new TeamBlackboard();
    const thinkingByStep: Record<number, string> = {};
    const teamConv = opts.conversationId
      ?? this.botConversationId(convBase, { team: teamName });
    let executionStep = opts.startStep ?? ((opts.startIndex ?? 0) + 1);

    for (let i = opts.startIndex ?? 0; i < members.length; i++) {
      if (opts.signal?.aborted) break;
      const memberName = members[i];
      const bot = botManager.getBot(memberName);
      if (!bot) {
        emitter.beginBot?.({ step: executionStep, bot: memberName });
        results.push(`**${memberName}**: ❌ not found in global library`);
        emitter.endBot?.('failed', { failureReason: `Bot "${memberName}" was not found` });
        break;
      }
      const codingAgent = (opts.fallbackAgent ?? this.getDefaultAgent()) as CodingAgent;
      const modelConfig = opts.fallbackModel ?? this.getDefaultModelConfig(codingAgent);
      await emitter.status(`🔄 Bot **${bot.name}** is working...`);
      emitter.beginBot?.({ step: executionStep, bot: bot.name, reason: i === (opts.startIndex ?? 0) ? opts.firstReason : undefined, ...this.botLabel(bot.name, codingAgent, modelConfig) });
      const roster = members.map(n => ({ name: n, hint: botManager.getDispatchHint(n) }));
      const nextName = members[i + 1];
      const nextBot = nextName
        ? { name: nextName, hint: botManager.getDispatchHint(nextName) }
        : null;
      const prompt = botManager.buildSequentialBotPrompt(
        memberName,
        currentTask,
        roster,
        nextBot,
        blackboard.renderForBot(memberName),
      );
      const response = await runOneBot(memberName, prompt, codingAgent, modelConfig, blackboard, (t) => emitter.onThinking(t, executionStep));
      if (!response.success) {
        results.push(`**${bot.name}**: ❌ Failed - ${response.error}`);
        emitter.endBot?.('failed', { failureReason: response.error ?? 'Bot failed without an error message', authRequired: response.authRequired });
        break;
      }
      if (response.thinking) thinkingByStep[i + 1] = response.thinking;
      const ingested = blackboard.ingest(memberName, i + 1, response.output);
      const cleanOutput = ingested.stripped;
      const deltaSummary = blackboard.summarizeDelta(ingested.added);
      if (deltaSummary) {
        if (emitter.updateBlackboard) emitter.updateBlackboard(blackboard.toJSON());
        else await emitter.status(deltaSummary);
      }
      const ask = parseAskUser(cleanOutput);
      if (ask) {
        const pending: PendingTeamState = {
          mode: 'sequential',
          teamName,
          members,
          task,
          teamTurnId: opts.teamTurnId || '',
          memberIndex: i,
          carry: currentTask,
          askingBot: memberName,
          question: ask.question,
          options: ask.options,
          askedAt: Date.now(),
          blackboard: blackboard.toJSON(),
          botAnchors: this.snapshotBotAnchors(teamConv),
        };
        this.persistPendingTeam(chatId, pending);
        const rendered4 = renderQuestion(bot.name, ask.question, ask.options);
        await emitter.notify(rendered4.text, rendered4.choices);
        emitter.endBot?.('askedUser', { nextUserAction: { text: ask.question, options: ask.options }, fallback: response.fallback });
        return { thinkingByStep };
      }
      results.push(`**${bot.name}**: ${cleanOutput}`);
      emitter.endBot?.('done', { fallback: response.fallback });
      executionStep++;
      currentTask = `Previous bot output:\n${cleanOutput}\n\nYour task: ${task}`;
    }

    await this.notifyTeamFinal(emitter, teamName, task, parseTeamResultLines(results), opts.signal);
    return { thinkingByStep };
  }

  /**
   * Build the judge edge descriptors for the given node. Shared by both graph
   * walk variants so they can't silently drift.
   */
  private buildJudgeEdges(
    graph: TeamGraph,
    nodeById: Map<string, TeamGraph['nodes'][number]>,
    nodeId: string,
    state: GraphRunState,
  ): JudgeInput['edges'] {
    const node = nodeById.get(nodeId);
    return eligibleEdges(graph, state, nodeId).map(e => ({
      id: e.id,
      condition: node?.type === 'condition' ? e.branch : e.condition,
      targetBot: nodeById.get(e.to)?.type === 'end' ? '(end)' : (nodeById.get(e.to)?.bot ?? e.to),
    }));
  }

  /**
   * Assemble the JudgeInput, run the judge, and resolve the chosen edge. Shared
   * by both graph walk variants. Returns the raw decision (for the caller's
   * reason/fallback emit) plus the resolved edge (null if no match).
   */
  private async pickNextGraphEdge(
    graph: TeamGraph,
    nodeById: Map<string, TeamGraph['nodes'][number]>,
    currentNodeId: string,
    state: GraphRunState,
    task: string,
    botName: string,
    botOutput: string,
    blackboardSummary: string,
    signal?: AbortSignal,
  ): Promise<{ decision: JudgeDecision; edge: TeamGraphEdge | null }> {
    const edges = this.buildJudgeEdges(graph, nodeById, currentNodeId, state);
    const node = nodeById.get(currentNodeId);
    const { agent, model } = this.getAdvisorAgentAndModel();
    const decision = await runJudge(
      { task, bot: botName, botOutput, blackboardSummary, edges,
        question: node?.type === 'condition' ? node.condition : undefined },
      { agent, model, runner: this.advisorRunner, signal },
    );
    const edge = resolveEdge(graph, currentNodeId, decision.edgeId);
    return { decision, edge };
  }

  /**
   * Walk a Sequential team's flow graph, letting a judge LLM choose the next
   * edge after each bot. Mirrors runAllMembersInOrder but follows graph
   * topology (with loop-backs and a maxHops cap) instead of a linear list.
   * sendResponse/void variant used by runTeamTask. ([ASK_USER] pause/resume is
   * a separate task — here a bot's [ASK_USER] text is just treated as output.)
   */
  private async runSequentialGraphForChat(
    message: UserMessage,
    teamName: string,
    graph: TeamGraph,
    task: string,
    runOneBot: (
      botName: string,
      prompt: string,
      codingAgent: CodingAgent,
      modelConfig: ModelConfig | undefined,
      blackboard: TeamBlackboard,
    ) => Promise<BotRunResult>,
    teamTurnId?: string,
    binding?: { chatId: string; baseConv: string; workingDir?: string },
  ): Promise<void> {
    const handler = this.handlers.get(message.channel);
    const emitter = new ChannelEmitter(
      (r) => this.sendResponse(r),
      handler?.streamText ? (t: string) => handler.streamText!(t) : undefined,
      message.chatId, message.channel, binding?.workingDir,
    );
    const convBase = binding?.baseConv ?? `${message.channel}-${message.chatId}`;
    const blackboard = new TeamBlackboard();
    const state = startRun(graph);
    if (state.status !== 'running') {
      emitter.termination?.(state.status === 'done' ? 'Flow reached its end without executing a member' : `Flow could not start: ${state.status}`);
      await emitter.status(`⚠️ Team **${teamName}** flow could not start (${state.status}).`);
      return;
    }
    await emitter.status(`🧭 Running flow for team **${teamName}**\nTask: ${task.substring(0, 100)}${task.length > 100 ? '...' : ''}`);
    await this.continueGraphRun(emitter, binding?.chatId ?? message.chatId, convBase, teamName, teamTurnId || '', graph, task, state, blackboard, [], runOneBot);
  }

  /**
   * Resumable body of runSequentialGraphForChat's flow walk. Runs the void/
   * sendResponse loop from `state` until the graph finishes (or pauses on an
   * [ASK_USER]), then emits the cap warning + final results block. Shared by the
   * fresh run and the `mode:'graph'` resume path so post-pause steps behave
   * identically. When `resume` is set, the FIRST bot's prompt is re-issued
   * with the user's answer injected (matching the sequential resume format).
   */
  private async continueGraphRun(
    emitter: TeamEmitter,
    chatId: string,
    convBase: string,
    teamName: string,
    teamTurnId: string,
    graph: TeamGraph,
    task: string,
    state: GraphRunState,
    blackboard: TeamBlackboard,
    results: string[],
    runOneBot: (
      botName: string,
      prompt: string,
      codingAgent: CodingAgent,
      modelConfig: ModelConfig | undefined,
      blackboard: TeamBlackboard,
    ) => Promise<BotRunResult>,
    opts?: {
      signal?: AbortSignal;
      fallbackAgent?: CodingAgent;
      fallbackModel?: ModelConfig;
      resume?: { question: string; answer: string };
    },
  ): Promise<string> {
    const wm = this.workspaceManager.getBotManager();
    const nodeById = new Map(graph.nodes.map(n => [n.id, n]));
    let resumeInfo = opts?.resume;

    let lastBotOutput = '';
    let lastBotName = '';
    let stepIndex = Math.max(
      0,
      ...(this.chatManager.get(chatId)?.messages
        .filter(message => message.teamTurnId === teamTurnId)
        .map(message => message.step ?? 0) ?? []),
    );
    while (state.status === 'running') {
      if (opts?.signal?.aborted) break;
      const node = nodeById.get(state.currentNodeId)!;

      if (node.type === 'condition') {
        // Branch point: no bot runs. The judge picks among the diamond's
        // outgoing edges using the last bot's output for context.
        const { decision, edge } = await this.pickNextGraphEdge(
          graph, nodeById, state.currentNodeId, state, task, lastBotName,
          lastBotOutput, blackboard.renderForUser() || '', opts?.signal,
        );
        if (!edge) {
          emitter.termination?.('Flow stopped: no matching branch');
          await emitter.status(`🏁 Flow stopped at a decision point (no matching branch).`);
          break;
        }
        await emitter.status(`↪️ ${decision.fallback ? '(default) ' : ''}${decision.reason || 'branch'}`);
        state = advance(graph, state, edge.id);
        continue;
      }

      // safe: team.graph is only set after validateGraph guarantees every bot node has a bot
      const botName = node.bot!;
      const bot = wm.getBot(botName);
      if (!bot) {
        emitter.beginBot?.({ step: stepIndex + 1, bot: botName });
        results.push(`**${botName}**: ❌ not found`);
        emitter.endBot?.('failed', { failureReason: `Bot "${botName}" was not found` });
        break;
      }

      const codingAgent = (opts?.fallbackAgent ?? this.getDefaultAgent()) as CodingAgent;
      const modelConfig = opts?.fallbackModel ?? this.getDefaultModelConfig(codingAgent);
      await emitter.status(`🔄 Step ${++stepIndex}: **${bot.name}** is working...`);
      emitter.beginBot?.({ step: stepIndex, bot: bot.name, ...this.botLabel(bot.name, codingAgent, modelConfig) });

      const roster = graph.nodes
        .filter(n => n.type === 'bot' && n.bot)
        .map(n => ({ name: n.bot!, hint: wm.getDispatchHint(n.bot!) }));
      // On the first iteration of a resume, inject the user's answer into the
      // re-issued prompt for the bot that asked; subsequent steps use `task`.
      const promptTask = resumeInfo
        ? `${task}\n\n[User answer to your question "${resumeInfo.question}"]:\n${resumeInfo.answer}`
        : task;
      const prompt = wm.buildSequentialBotPrompt(
        botName, promptTask, roster, null, blackboard.renderForBot(botName),
      );
      resumeInfo = undefined;
      const resp = await runOneBot(botName, prompt, codingAgent, modelConfig, blackboard);
      if (!resp.success) { results.push(`**${bot.name}**: ❌ Failed - ${resp.error}`); emitter.endBot?.('failed', { failureReason: resp.error ?? 'Bot failed without an error message', authRequired: resp.authRequired }); break; }

      const ingested = blackboard.ingest(botName, stepIndex, resp.output);
      if (blackboard.summarizeDelta(ingested.added)) {
        emitter.updateBlackboard?.(blackboard.toJSON());
      }
      results.push(`**${bot.name}**:\n${ingested.stripped}`);
      lastBotOutput = ingested.stripped;
      lastBotName = botName;

      // Pause if this bot asked the user a question.
      const ask = parseAskUser(ingested.stripped);
      if (ask) {
        const teamConv = this.botConversationId(convBase, { team: teamName });
        this.persistPendingTeam(chatId, {
          mode: 'graph', teamName, task, teamTurnId,
          graphState: { currentNodeId: state.currentNodeId, hops: state.hops, visited: state.visited, runStreak: state.runStreak },
          results,
          askingBot: botName, question: ask.question, options: ask.options,
          askedAt: Date.now(), blackboard: blackboard.toJSON(),
          botAnchors: this.snapshotBotAnchors(teamConv),
        });
        const askBotName = this.workspaceManager.getBotManager().getBot(botName)?.name ?? botName;
        const rendered = renderQuestion(askBotName, ask.question, ask.options);
        await emitter.notify(rendered.text, rendered.choices);
        emitter.endBot?.('askedUser', { nextUserAction: { text: ask.question, options: ask.options }, fallback: resp.fallback });
        return emitter.transcript;
      }

      emitter.endBot?.('done', { fallback: resp.fallback });

      // Count this completed (non-paused) run toward the bot's self-loop cap.
      state = { ...state, runStreak: state.runStreak + 1 };

      // Judge picks the next edge.
      const { decision, edge } = await this.pickNextGraphEdge(
        graph, nodeById, state.currentNodeId, state, task, botName,
        ingested.stripped, blackboard.renderForUser() || '', opts?.signal,
      );
      if (!edge) {
        emitter.termination?.(`Flow stopped at ${bot.name}: no matching next step`);
        await emitter.status(`🏁 Flow stopped at **${bot.name}** (no matching next step).`);
        break;
      }
      await emitter.status(`↪️ ${decision.fallback ? '(default) ' : ''}${decision.reason || 'next step'}`);
      state = advance(graph, state, edge.id);
    }

    if (state.status === 'capped') {
      emitter.termination?.(`Flow reached maximum hops (${graph.maxHops}); partial results only`);
      await emitter.status(`⚠️ Flow hit the max-hops cap (${graph.maxHops}); reporting partial result.`);
    }
    await this.notifyTeamFinal(emitter, teamName, task, parseTeamResultLines(results), opts?.signal);
    return emitter.transcript;
  }

  /**
   * Sink/return variant of runSequentialGraphForChat for runTeamForChat. Walks
   * the flow graph with a judge LLM, streaming progress through the chat sink
   * and returning the assembled transcript (mirrors runTeamForChat's linear
   * fallback contract). [ASK_USER] pause/resume is a separate task.
   */
  private async runSequentialGraphForChatSink(
    teamName: string,
    graph: TeamGraph,
    prompt: string,
    sink: ChatStreamSink,
    chatId: string,
    runOneBot: (
      botName: string,
      botPrompt: string,
      codingAgent: CodingAgent,
      modelConfig: ModelConfig | undefined,
      blackboard: TeamBlackboard,
      onThinking?: (text: string) => void,
    ) => Promise<BotRunResult>,
    chatAgent?: CodingAgent,
    chatModel?: ModelConfig,
    signal?: AbortSignal,
    botMsgs?: BotMessageEmitter,
    teamTurnId?: string,
  ): Promise<{ response: string; choices?: string[]; thinkingByStep?: Record<number, string> }> {
    const emitter = new ChatEmitter(sink, chatId, botMsgs);
    const blackboard = new TeamBlackboard();
    const state = startRun(graph);
    if (state.status !== 'running') {
      emitter.termination?.(state.status === 'done' ? 'Flow reached its end without executing a member' : `Flow could not start: ${state.status}`);
      await emitter.status(`⚠️ Team **${teamName}** flow could not start (${state.status}).`);
      return { response: emitter.transcript };
    }
    await emitter.status(`Running flow for team ${teamName}`);
    const graphChat = this.chatManager.get(chatId);
    const graphTaskId = this.turnTaskId(chatId);
    await this.continueGraphRun(emitter, chatId, graphChat ? this.teamConversationBase(graphChat, graphTaskId) : `chat-${chatId}`, teamName, teamTurnId || '', graph, prompt, state, blackboard, [], runOneBot,
      { signal, fallbackAgent: chatAgent, fallbackModel: chatModel });
    return { response: emitter.transcript, choices: emitter.choices };
  }

  private teamConversationBase(chat: Chat, taskId?: string): string {
    return `chat-${chat.id}${chat.botChat?.membershipRevision ? `-members-${chat.botChat.membershipRevision}` : ''}`
      + (chat.tasks?.length ? `-task-${taskId ?? 'general'}` : '');
  }

  private async runTeamForChat(
    teamName: string,
    team: TeamConfig,
    prompt: string,
    workingDir: string,
    sink: ChatStreamSink,
    chatId: string,
    chat: Chat,
    signal?: AbortSignal,
    opts: { forceAll?: boolean; routingTask?: string; taskId?: string; mediaCache?: Map<string, FileAttachment>; diffRecorder?: WriteDiffRecorder } = {},
    chatAgent?: CodingAgent,
    chatModel?: ModelConfig,
  ): Promise<{ response: string; tokens?: number; choices?: string[]; thinkingByStep?: Record<number, string>; teamTurnId?: string; advisorSummary?: string }> {
    if (!team || !team.members || team.members.length === 0) {
      throw new Error(`Team not found or empty: ${teamName}`);
    }

    const baseConv = this.teamConversationBase(chat, opts.taskId);
    const teamConv = this.botConversationId(baseConv, { team: teamName });

    const teamTurnId = randomUUID();
    const useAdvisorMode = team.dispatch === 'auto' && !opts.forceAll;
    const teamMode: 'sequential' | 'graph' | 'auto' | 'roundtable' =
      useAdvisorMode
        ? 'auto'
        : (!opts.forceAll && team.graph)
          ? 'graph'
          : team.dispatch === 'roundtable'
            ? 'roundtable'
            : 'sequential';
    const botMsgs = new BotMessageEmitter(
      sink, this.chatManager, chatId,
      {
        teamTurnId,
        teamName,
        mode: teamMode,
        taskId: opts.taskId,
        rewriteContent: content => {
          const media = extractOutputImages(content, { workingDir, cache: opts.mediaCache });
          return { content: media.text, attachments: media.images };
        },
      },
    );
    // A roundtable answer resumes the existing runner and its existing bot
    // messages. Every new run publishes its complete roster before routing so
    // clients can show members that are still waiting for their turn.
    const isParallelResume = team.dispatch === 'roundtable' && this.parallelResumes.has(chat.id);
    if (!isParallelResume) {
      const rosterAgent = chatAgent ?? this.getDefaultAgent() as CodingAgent;
      const rosterModel = chatModel ?? this.getDefaultModelConfig(rosterAgent);
      botMsgs.teamStart(team.members.map((bot, index) => {
        const exec = this.resolveBotExecution(bot, rosterAgent, rosterModel);
        return { step: index + 1, bot, agent: exec.agent, model: exec.model?.model };
      }));
    }

    // Serial team runs sample the working tree around each shell command, as a
    // single-agent turn does. One tracker for the whole run is right because the
    // bots run one after another; the parallel path below shares a directory
    // between concurrent bots, where no sample can say which one wrote what.
    const teamWriteTracker = new ShellWriteTracker(workingDir, defaultGitRunner, defaultStatRunner);
    // A chat turn passes its own recorder so team writes land in that turn's
    // ledger; a channel run keeps its own.
    const teamEditPaths = new PendingEditPaths();
    const teamDiffRecorder = opts.diffRecorder ?? new WriteDiffRecorder(workingDir, defaultGitRunner, priorBlobs(chat.messages));
    let teamStatusChain: Promise<void> = Promise.resolve();

    const runOneBot = async (
      botName: string,
      botPrompt: string,
      codingAgent: CodingAgent,
      modelConfig: ModelConfig | undefined,
      blackboard: TeamBlackboard,
      onThinking?: (text: string) => void,
    ): Promise<BotRunResult> => {
      const { response } = await this.runBotStep({
        conversationId: teamConv,
        browserChatId: chatId,
        skipPermissions: this.getSkipPermissions(),
        onPermissionDenials: denials => sink({ type: 'permission_denials', chatId, denials }),
        botName,
        task: prompt,
        blackboard,
        codingAgent,
        modelConfig,
        effort: resolveEffort({ chat: chat.effort }),
        buildBootstrapPrompt: () => this.wrapPromptWithMemory(botPrompt, prompt, botName, !!chat.botChat, chat.workspaceName, this.resolveChatWorkingDir(chat)),
        onStream: (text: string) => botMsgs.onStream(text),
        onThinking,
        onStatus: (update: any) => {
          // Forward each bot's tool events to the chat so the run-flow view
          // can attribute them per bot (team runs here are serial; the Mac
          // side buckets each call under the most-recent "Step N" marker).
          // Mirrors the single-agent onStatus; step narration stays on
          // emitter.status. (Parallel path below is left untouched — its tool
          // events interleave and can't be attributed by order.)
          let parsed: any;
          try {
            parsed = typeof update === 'string' ? JSON.parse(update) : update;
          } catch { return; /* non-JSON status */ }
          // Sampling is async; chaining keeps the bot's tool rows in order.
          teamStatusChain = teamStatusChain.then(async () => {
            if (parsed?.type === 'tool_start') {
              if (isShellTool(parsed.tool)) {
                await teamWriteTracker.noteStart(shellCommandText(parsed.input));
                await teamDiffRecorder.primeBefore(teamWriteTracker.pathsToPrime());
              } else {
                await teamDiffRecorder.primeBefore(teamEditPaths.start(parsed.tool, parsed.input, workingDir));
              }
              botMsgs.onTool({ type: 'tool_start', tool: parsed.tool, message: parsed.message ?? '', input: parsed.input, ...toolCallFacts(parsed) });
            } else if (parsed?.type === 'tool_end') {
              const writes = isShellTool(parsed.tool)
                ? await teamWriteTracker.noteEnd()
                : isFileChangeTool(parsed.tool)
                  ? fileChangePaths(parsed.output, workingDir)
                  : await editEndPaths(teamDiffRecorder, teamEditPaths, parsed, workingDir);
              // The shell tracker primes every dirty path it names, so an unprimed
              // shell write was to a file still at HEAD (or not yet there).
              const writeDiffs = writes.length ? await teamDiffRecorder.record(writes, { cleanAtStart: isShellTool(parsed.tool) }) : [];
              botMsgs.onTool({
                type: 'tool_end', tool: parsed.tool, message: parsed.message ?? '', output: parsed.output, ...toolCallFacts(parsed),
                ...(writes.length ? { writes } : {}),
                ...(writeDiffs.length ? { writeDiffs } : {}),
              });
            }
          }).catch(() => { /* a status update must never break the run */ });
        },
        signal,
        workingDir,
      });
      // endBot is about to freeze this bot's toolCalls into its message.
      await teamStatusChain;
      return response?.success
        ? { success: true, output: this.formatAgentResponse(response), thinking: response.thinking || undefined, fallback: response.fallback }
        : { success: false, output: '', error: response?.error, authRequired: response?.authRequired };
    };

    const useAdvisor = team.dispatch === 'auto' && !opts.forceAll;

    // Sequential and authored-graph teams normally run their full workflow.
    // A conservative Advisor gate may route a genuinely simple informational
    // question to one suitable bot; failures and uncertainty fall through
    // to the complete flow. `--all` remains the explicit bypass.
    if (team.dispatch === 'sequential' && !opts.forceAll) {
      const fastPath = await this.decideSequentialFastPath(team.members, opts.routingTask ?? prompt, workingDir, signal);
      if (fastPath.route === 'single_bot' && !signal?.aborted) {
        const emitter = new ChatEmitter(sink, chatId, botMsgs);
        const result = await this.runAllMembersInOrder(
          emitter,
          chatId,
          baseConv,
          teamName,
          [fastPath.bot],
          prompt,
          runOneBot,
          {
            signal,
            fallbackAgent: chatAgent,
            fallbackModel: chatModel,
            teamTurnId,
            firstReason: `Direct-answer fast path: ${fastPath.reason}`,
          },
        );
        return { response: emitter.transcript, choices: emitter.choices, thinkingByStep: result.thinkingByStep, teamTurnId };
      }
    }

    // === parallel dispatch branch ===
    // Check if user is answering a pending question from a paused parallel discussion
    if (this.parallelResumes.has(chat.id)) {
      const resume = this.parallelResumes.get(chat.id)!;
      this.parallelResumes.delete(chat.id);
      await resume(prompt);
      return { response: '' };
    }

    this.logger.info(`[parallel-debug] runTeamForChat: dispatch=${team.dispatch} roundtable=${JSON.stringify(team.roundtable)} members=${team.members.join(',')}`);
    if (team.dispatch === 'roundtable') {
      this.logger.info(`[parallel-debug] entering parallel branch`);
      const workspacesRoot = this.workspaceManager.getWorkspacesRoot();
      // A thread and the main chat can each hold a discussion at the same
      // time. The bots talk through files, so each conversation has its own
      // folder: in a shared one, ending either would end both.
      const discussionThread = this.threadIdOf(chatId, opts.taskId);
      const discussionId = discussionChatId(chat.id, discussionThread);
      // Resume detection: if this chat has a completed/terminated discussion,
      // re-activate it instead of starting fresh. initDiscussionDir will
      // append a Continuation header to topic.md and reset control.md.
      if (!discussionThread && chat.discussion && (chat.discussion.status === 'done' || chat.discussion.status === 'terminated')) {
        await initDiscussionDir(workspacesRoot, chat.workspaceName, chat.id, prompt, team.members);
      }
      if (!team.roundtable) {
        // defensive — normalizer always populates this for parallel teams
        await sink({ type: 'stream', chatId, token: '⚠️ parallel team is missing settings' });
        return { response: '' };
      }
      // Kept per conversation, so Stop in a thread stops the thread's run and
      // Stop in the main chat leaves it alone.
      const runKey = chatTurnKey(chatId, discussionThread);
      // Pre-create one stub message per bot so streaming events are routed
      // per-bot. Serial modes use beginBot; parallel pre-creates them all.
      const botStep = new Map<string, number>(team.members.map((w, i) => [w, i + 1]));
      // Last fallback per bot, so its bubble shows who actually answered.
      const botFallback = new Map<string, NonNullable<AgentResponse['fallback']>>();
      // Why a bot failed, when the reason is a signed-out agent.
      const botAuth = new Map<string, NonNullable<AgentResponse['authRequired']>>();

      // Roundtable members write concurrently and their tool events are not
      // fed to the turn's recorder, so this turn has no complete file ledger:
      // a shared-checkout undo must refuse it rather than restore nothing.
      opts.diffRecorder?.markIncomplete();
      const runner = new ParallelTeamRunner({
        workspacesRoot,
        workspace: chat.workspaceName,
        chatId: discussionId,
        teamName: teamName,
        members: team.members,
        topic: prompt,
        settings: team.roundtable,
        botRunner: async (req, botName) => {
          const outputStream = botOutputStream(text => botMsgs.onStream(text, botName));
          const chatRunAgent = chatAgent ?? this.getDefaultAgent() as CodingAgent;
          const { agent: botAgent, model: botModel } = this.resolveBotExecution(botName, chatRunAgent, chatModel ?? this.getDefaultModelConfig(chatRunAgent));
          const response = await this.runWithFallback(botAgent, {
          prompt: await this.wrapPromptWithMemory(req.prompt, prompt, botName, !!chat.botChat, chat.workspaceName, this.resolveChatWorkingDir(chat)),
          agent: botAgent,
          model: botModel,
          // Parallel members share the chat's execution settings. The global
          // effort default is supplied by runWithFallback when no override is set.
          effort: resolveEffort({ chat: chat.effort }),
          context: { workingDir },
          browserTools: true,
          browserChatId: chatId,
            onStream: outputStream.onStream,
          onThinking: (text: string) => botMsgs.onThinking(text, botStep.get(botName) ?? 0, botName),
          onStatus: (update: any) => {
            // Route per-bot tool events through botMsgs for parallel mode,
            // matching the serial-mode routing in runOneBot.
            try {
              const parsed = typeof update === 'string' ? JSON.parse(update) : update;
              if (parsed?.type === 'tool_start') {
                botMsgs.onTool({ type: 'tool_start', tool: parsed.tool, message: parsed.message ?? '', input: parsed.input, ...toolCallFacts(parsed) }, botName);
              } else if (parsed?.type === 'tool_end') {
                botMsgs.onTool({ type: 'tool_end', tool: parsed.tool, message: parsed.message ?? '', output: parsed.output, ...toolCallFacts(parsed) }, botName);
              }
            } catch { /* non-JSON status */ }
          },
          skipPermissions: this.getSkipPermissions(),
          resumeSessionId: req.resumeSessionId,
          signal: req.signal,
        });
          outputStream.complete(response.output);
          // A later round on the primary agent must not keep an earlier fallback.
          if (response.fallback) botFallback.set(botName, response.fallback);
          else botFallback.delete(botName);
          if (!response.success && response.authRequired) botAuth.set(botName, response.authRequired);
          else botAuth.delete(botName);
          return response;
        },
        advisorRunner: async req => {
          const { agent: mAgent, model: mModel } = this.getAdvisorAgentAndModel();
          const advisorResult = await this.runWithFallback(mAgent, {
            prompt: req.prompt,
            agent: mAgent,
            model: mModel,
            context: { workingDir },
            toolPolicy: 'none',
            onStream: () => {},
            onThinking: () => {},
            onStatus: () => {},
            signal: req.signal,
          });
          return advisorResult;
        },
        onBotDependency: (bot, target) => {
          botMsgs.setWaiting(bot, !!target);
          if (target) sink({ type: 'info', chatId, message: `${bot} is waiting for ${target}. Independent Bots continue.` });
        },
        buildBotPrompt: (botName: string) => {
          const wm = this.workspaceManager.getBotManager();
          return wm.buildParallelBotPrompt(botName, {
            topic: prompt,
            controlPath: controlPath(workspacesRoot, chat.workspaceName, discussionId),
            summaryPath: summaryPath(workspacesRoot, chat.workspaceName, discussionId),
            ownOpinionPath: opinionPath(workspacesRoot, chat.workspaceName, discussionId, botName),
            peerOpinions: team.members
              .filter(m => m !== botName)
              .map(m => ({ name: m, path: opinionPath(workspacesRoot, chat.workspaceName, discussionId, m) })),
          }) + "\nIf you need user input, finish with [ASK_USER]: question or [ASK_USER:choice]: question | option | option. Only your Bot will wait. If your next step depends on an unfinished peer, finish with [ASK: peer-name]: what you need; do not proceed until that peer provides a result. Ask the Advisor for decisions that must pause the entire team.";
        },
        onUserQuestion: q => {
          if (q.bot) botMsgs.setWaiting(q.bot, true);
          const message: ChatMessage = {
            id: q.id, taskId: opts.taskId, role: 'assistant', content: q.question, timestamp: Date.now(), isComplete: true,
            teamTurnId, teamName, teamMode: 'roundtable', bot: q.bot ?? 'Advisor', botStatus: 'askedUser',
            botInteraction: { id: q.id, bot: q.bot ?? 'Advisor', scope: q.bot ? 'bot' : 'team',
              question: q.question, choices: q.choices, permissionTools: q.permissionTools, status: 'pending' },
          };
          this.chatManager.appendMessage(chatId, message);
          sink({ type: 'bot_interaction', chatId, message });
        },
        onInteractionResolved: (id, cancelled, answer) => {
          const message = this.chatManager.get(chatId)?.messages.find(m => m.id === id);
          if (!message?.botInteraction) return;
          if (message.botInteraction.scope === 'bot' && !cancelled) botMsgs.setWaiting(message.botInteraction.bot, false);
          const patch = { ...(answer ? { content: `${message.content}\n\nUser reply: ${answer}` } : {}), botInteraction: { ...message.botInteraction, answer, status: cancelled ? 'cancelled' as const : 'resolved' as const },
            botStatus: cancelled ? 'failed' as const : 'done' as const };
          this.chatManager.updateMessage(chatId, id, patch);
          sink({ type: 'bot_interaction', chatId, message: { ...message, ...patch } });
        },
        onFinal: ev => {
          this.parallelResumes.delete(chat.id);
          this.activeParallelRuns.delete(runKey);
          if (ev.reason !== 'consensus') sink({ type: 'team_termination', chatId, reason: `Parallel execution ended: ${ev.reason}. ${ev.message}` });
          const completedNormally = ev.reason === 'consensus';
          for (const bot of team.members) {
            botMsgs.endBot(
              completedNormally ? 'done' : 'failed',
              completedNormally ? { fallback: botFallback.get(bot) } : { failureReason: `Parallel discussion ended: ${ev.reason}`, authRequired: botAuth.get(bot) },
              bot,
            );
          }
          const c = this.chatManager.get(chat.id);
          if (c && !discussionThread) {
            c.discussion = { teamName, status: 'done', startedAt: c.discussion?.startedAt ?? Date.now(), terminatedReason: ev.reason };
            (c as any).updatedAt = Date.now();
          }
          void sink({ type: 'stream', chatId, token: this.formatParallelFinal(ev, teamName) });
        },
        onBotDone: (bot, ok, error) => botMsgs.endBot(
          ok ? 'done' : 'failed',
          ok ? { fallback: botFallback.get(bot) } : { failureReason: error ?? 'Bot failed without an error message', authRequired: botAuth.get(bot) },
          bot,
        ),
      });
      const c0 = this.chatManager.get(chat.id);
      if (c0 && !discussionThread) {
        c0.discussion = { teamName, status: 'running', startedAt: Date.now() };
        (c0 as any).updatedAt = Date.now();
      }
      this.activeParallelRuns.set(runKey, runner);
      let finalResponse = '';
      let advisorSummary: string | undefined;
      const origOnFinal = runner['opts'].onFinal;
      runner['opts'].onFinal = (ev: ParallelFinalEvent) => {
        finalResponse = this.formatParallelFinal(ev, teamName);
        if (ev.advisorFinalized) advisorSummary = [ev.summary, ev.message].filter(Boolean).join('\n\n');
        origOnFinal(ev);
      };
      await runner.start();
      await runner.waitDone();
      return { response: finalResponse, teamTurnId, advisorSummary };
    }
    // === end parallel dispatch branch ===

    if (useAdvisor) {
      const result = await this.runAdvisorLoop(
        team,
        prompt,
        signal,
        chatAgent,
        chatModel,
        (msg) => {
          if (msg.kind === 'route') {
            sink({
              type: 'info',
              chatId,
              message: `Step ${msg.step}: ${msg.bot}${msg.isRevision ? ' (revision)' : ''} — ${msg.reason}`,
            });
            // Each bot streams its full output into its own per-bot bubble
            // (beginBot below). Don't also echo a "### Step N" header into the
            // turn's main message — that produced a second, redundant copy of the
            // whole run in a different format.
            const chatRunAgent = (chatAgent ?? this.getDefaultAgent()) as CodingAgent;
            const { agent: botAgent, model: botModel } = this.resolveBotExecution(msg.bot, chatRunAgent, chatModel ?? this.getDefaultModelConfig(chatRunAgent));
            botMsgs.beginBot({
              step: msg.step,
              bot: msg.bot,
              reason: msg.reason,
              agent: botAgent,
              model: botModel?.model,
            });
          } else {
            botMsgs.updateBlackboard(msg.blackboard);
          }
        },
        runOneBot,
        (d) => botMsgs.endBot(d.failed ? 'failed' : 'done', d.failed ? { failureReason: d.error ?? 'Bot failed without an error message', authRequired: d.authRequired } : { fallback: d.fallback }),
        this.getAdvisorAgentAndModel(),
        opts.routingTask,
      );

      if (result.fallback) {
        if (signal?.aborted) {
          return { response: '' };
        }
        sink({ type: 'info', chatId, message: `Auto-routing failed (${result.fallbackReason}), running all members` });
        // fall through to all-members path below
      } else if (result.paused) {
        const p = result.paused;
        const wm = this.workspaceManager.getBotManager();
        const askBotName = wm.getBot(p.askingBot)?.name ?? p.askingBot;
        this.persistPendingTeam(chatId, {
          mode: 'auto',
          teamName,
          members: team.members,
          task: prompt,
          teamTurnId,
          history: p.history,
          lastBot: p.lastBot,
          lastOutput: p.lastOutput,
          partsSoFar: p.parts,
          seenBots: p.seenBots,
          step: p.step,
          askingBot: p.askingBot,
          question: p.question,
          options: p.options,
          blackboard: result.blackboard.toJSON(),
          askedAt: Date.now(),
          botAnchors: this.snapshotBotAnchors(teamConv),
        });
        const askingMessage = this.chatManager.get(chatId)?.messages
          .filter(message => message.teamTurnId === teamTurnId && message.bot === p.askingBot)
          .pop();
        if (askingMessage) {
          this.chatManager.updateMessage(chatId, askingMessage.id, {
            botStatus: 'askedUser',
            botNextUserAction: { text: p.question, options: p.options },
          });
          sink({ type: 'bot_end', chatId, messageId: askingMessage.id, step: askingMessage.step ?? p.step, status: 'askedUser' });
        }
        const rendered5 = renderQuestion(askBotName, p.question, p.options);
        sink({ type: 'stream', chatId, token: rendered5.text });
        return { response: rendered5.text, choices: rendered5.choices, teamTurnId };
      } else {
        // Per-bot bubbles already render each step's full output, so the
        // turn's main message is just the Advisor's wrap-up summary (a short
        // recap when the run produced a lot of detail) plus the blackboard —
        // not a second copy of every step.
        const summary = result.finalSummary?.trim()
          ? `🧭 Advisor summary: ${result.finalSummary.trim()}`
          : '';
        if (signal?.aborted) {
          return { response: summary, teamTurnId };
        }
        if (result.fallbackMidRun) {
          sink({ type: 'info', chatId, message: `Advisor halted mid-run: ${result.fallbackMidRun.reason}` });
        }
        // Chat renders the whiteboard in the context panel, so the reply
        // carries only the Advisor summary.
        const response = summary;
        return { response, thinkingByStep: result.thinkingByStep, teamTurnId,
          advisorSummary: result.fallbackMidRun ? undefined : result.finalSummary };
      }
    }

    // dispatch === 'sequential', forceAll, or auto-routing fallback
    if (!opts.forceAll && team.graph) {
      const g = await this.runSequentialGraphForChatSink(teamName, team.graph, prompt, sink, chatId, runOneBot, chatAgent, chatModel, signal, botMsgs, teamTurnId);
      return { ...g, teamTurnId };
    }
    const emitter = new ChatEmitter(sink, chatId, botMsgs);
    const r = await this.runAllMembersInOrder(emitter, chatId, baseConv, teamName, team.members, prompt, runOneBot,
      { signal, fallbackAgent: chatAgent, fallbackModel: chatModel, teamTurnId });
    return { response: emitter.transcript, choices: emitter.choices, thinkingByStep: r.thinkingByStep, teamTurnId };
  }

  private formatUptime(seconds: number): string {
    const h = Math.floor(seconds / 3600);
    const m = Math.floor((seconds % 3600) / 60);
    const s = seconds % 60;
    return `${h}h ${m}m ${s}s`;
  }

  private formatParallelFinal(ev: ParallelFinalEvent, team: string): string {
    const summaryBody = ev.summary.replace(/^#\s+Summary\s*/i, '').trim();
    return [
      `🪑 Roundtable: **${team}**`,
      `Termination reason: ${ev.reason}`,
      '',
      '## Advisor Summary',
      summaryBody || '(empty)',
      '',
      '## Viewpoints',
      ...ev.perBot.map(p => `**${p.name}**: ${p.excerpt || '(empty)'}`),
      '',
      ev.message,
    ].join('\n');
  }

  private parseCommand(text: string): ParsedCommand {
    // First check for commands
    const commandMatch = text.match(/^\/(\w+)(?:\s+(.*))?$/);
    
    if (commandMatch) {
      const command = commandMatch[1].toLowerCase();
      const argsStr = commandMatch[2] || '';
      const args = argsStr.split(/\s+/).filter(Boolean);
      
      // /skill forget|restore|rollback|history <name>
      const skillSubMatch = text.match(/^\/skill\s+(forget|restore|rollback|history)\s+(\S+)/i);
      if (skillSubMatch) {
        return {
          command: `skill-${skillSubMatch[1].toLowerCase()}`,
          // Skill names are stored lowercase (invoke/rename lowercase too).
          args: [skillSubMatch[2].toLowerCase()],
          agent: this.getDefaultAgent() as CodingAgent,
          model: undefined,
          prompt: '',
        };
      }

      // Route a named bot with its task.
      const botMatch = text.match(/^\/bot\s+([\w-]+)\s+([\s\S]+)/i);
      if (botMatch) {
        return { 
          command: 'bot',
          args: [botMatch[1]],
          agent: this.getDefaultAgent() as CodingAgent, 
          model: undefined, 
          prompt: botMatch[2]
        };
      }
      
      // Check for team command
      const teamMatch = text.match(Codey.REGEX_TEAM);
      if (teamMatch) {
        const forceAll = teamMatch[2] === '--all';
        return {
          command: 'team',
          args: [teamMatch[1], ...(forceAll ? ['--all'] : [])],
          agent: this.getDefaultAgent() as CodingAgent,
          model: undefined,
          prompt: teamMatch[3]
        };
      }

      // Check for agent switch
      let agent = this.getDefaultAgent() as CodingAgent;
      let model: ModelConfig | undefined;
      let prompt = '';

      // Check if combined with prompt
      const promptMatch = text.match(/\/agent\s+(claude-code|opencode|codex|pi|cursor|grok)\s+(.+)/i);
      if (promptMatch) {
        agent = promptMatch[1] as CodingAgent;
        prompt = promptMatch[2];
      }

      const modelMatch = text.match(/\/model\s+(\S+)(?:\s+(.+))?/i);
      if (modelMatch) {
        model = this.getModelConfig(agent, modelMatch[1]);
        if (modelMatch[2]) {
          prompt = promptMatch ? prompt : modelMatch[2];
        }
      }

      return { command, args, agent, model, prompt };
    }

    // Not a command - parse agent/model from anywhere in text
    const agentMatch = text.match(/\/agent\s+(claude-code|opencode|codex|pi|cursor|grok)/i);
    const agent = (agentMatch ? agentMatch[1] : this.getDefaultAgent()) as CodingAgent;

    const modelMatch = text.match(/\/model\s+(\S+)/i);
    let model: ModelConfig | undefined;
    if (modelMatch) {
      model = this.getModelConfig(agent, modelMatch[1]);
    }

    // Remove inline commands from prompt, but preserve the rest
    const prompt = text
      .replace(/\/agent\s+(claude-code|opencode|codex|pi|cursor|grok)\s*/i, '')
      .replace(/\/model\s+\S+\s*/i, '')
      .replace(/^\/(help|status|clear|reset|model|agents|config)\s*/i, '')
      .trim();

    return { command: '', args: [], agent, model, prompt };
  }

  private static readonly ALL_AGENTS: CodingAgent[] = ['claude-code', 'opencode', 'codex', 'pi', 'cursor', 'grok'];

  private getEnabledAgents(): CodingAgent[] {
    // Enablement is membership in fallback.order. Order matters: the priority
    // list defines both *which* agents are usable and what to try first.
    const fb = this.configManager?.getFallback() ?? this.config.fallback;
    const seen = new Set<CodingAgent>();
    const out: CodingAgent[] = [];
    for (const e of fb?.order ?? []) {
      if (Codey.ALL_AGENTS.includes(e.agent) && !seen.has(e.agent)) {
        seen.add(e.agent);
        out.push(e.agent);
      }
    }
    return out;
  }

  private async waitForNetworkRetry(ms: number, signal?: AbortSignal): Promise<void> {
    if (signal?.aborted) return;
    await new Promise<void>(resolve => {
      const timer = setTimeout(done, ms);
      const onAbort = () => done();
      function done() {
        clearTimeout(timer);
        signal?.removeEventListener('abort', onAbort);
        resolve();
      }
      signal?.addEventListener('abort', onAbort, { once: true });
    });
  }

  private async runAgentWithNetworkRetry(agent: CodingAgent, request: AgentRequest): Promise<AgentResponse> {
    let activeRequest = request;
    let response = await this.agentFactory.run(agent, activeRequest);
    let networkRetries = 0;
    let timeoutResumes = 0;

    while (!activeRequest.signal?.aborted) {
      const plan = planAgentRetry(activeRequest, response, timeoutResumes);
      if (!plan.retry) break;

      let delayMs: number;
      let message: string;
      if (plan.resumedAfterTimeout) {
        timeoutResumes++;
        // Give the terminated CLI a moment to release its session lock before
        // starting `--resume`.
        delayMs = 1000;
        message = `Agent went silent — resuming Claude session ${timeoutResumes}/${MAX_TIMEOUT_RESUMES} in 1s`;
      } else {
        if (networkRetries >= MAX_NETWORK_RETRIES) break;
        networkRetries++;
        // 1s, 2s, 4s, 8s, 8s: enough breathing room for transient outages
        // without leaving the chat apparently frozen for a long time.
        delayMs = Math.min(1000 * 2 ** (networkRetries - 1), 8000);
        message = `Network error — retrying ${networkRetries}/${MAX_NETWORK_RETRIES} in ${delayMs / 1000}s`;
      }

      this.logger.warn(`${agent}: ${message}`);
      activeRequest.onStatus?.({ type: 'info', message });
      await this.waitForNetworkRetry(delayMs, activeRequest.signal);
      if (activeRequest.signal?.aborted) break;
      activeRequest = plan.request;
      response = await this.agentFactory.run(agent, activeRequest);
    }
    return response;
  }

  private async runWithFallback(agent: CodingAgent, request: AgentRequest): Promise<AgentResponse> {
    // Global tier: any caller that didn't set an explicit chat/bot effort
    // inherits the agent's configured default. Applied here rather than at each
    // of the ~20 call sites.
    if (request.effort === undefined) {
      request = { ...request, effort: this.getDefaultEffort(agent) };
    }
    if (request.browserChatId) {
      request = { ...request, browserThreadId: this.runningThread(request.browserChatId) };
    }
    const missing = folderMissingResponse(request.context?.workingDir);
    if (missing) {
      this.logger.error(`Agent ${agent} not started: ${missing.error}`);
      return missing;
    }
    const response = await this.runAgentWithNetworkRetry(agent, request);
    if (response.success || response.permissionDenials?.length || response.userQuestion) return response;

    // User-initiated abort — do NOT churn through every fallback agent,
    // spawning subprocesses the user just asked to cancel.
    if (request.signal?.aborted) return response;

    this.logger.error(`Agent ${agent} failed: ${response.error || response.output}`);

    // Asked only now, after a failure: a signed-in user never pays for it.
    let authRequired: AgentResponse['authRequired'];
    try {
      if (await this.agentFactory.checkAuth(agent, request, response) === 'signed-out') {
        authRequired = { agent };
        response.authRequired = authRequired;
      }
    } catch (err) {
      this.logger.warn(`Sign-in check for ${agent} failed: ${(err as Error).message}`);
    }

    // Fallback is opt-in. When disabled, surface the original failure.
    // Prefer the live configManager so a recent edit doesn't get masked by
    // the snapshot in `this.config`.
    const fb = this.configManager?.getFallback() ?? this.config.fallback;
    if (fb && fb.enabled === false) return response;

    // Prefer the user-configured order; else default to every enabled agent
    // with no specific model (resolved to that agent's defaultModel below).
    const rawOrder: FallbackEntry[] = fb?.order && fb.order.length > 0
      ? fb.order
      : this.getEnabledAgents().map(a => ({ agent: a }));

    // Skip the (agent, model) we just tried so we don't infinite-loop on the
    // same combination. Same agent with a different model is allowed.
    const originalModel = request.model?.model;
    const seen = new Set<string>([`${agent}::${originalModel ?? ''}`]);
    const fallbackFailures: NonNullable<AgentResponse['fallbackFailures']> = [];

    for (const entry of rawOrder) {
      // Agents are now considered "enabled" iff they appear in fallback.order,
      // and `rawOrder` is sourced from fallback.order — so every entry here is
      // by definition enabled. No additional skip needed.
      let resolvedModel: ModelConfig | undefined;
      try {
        resolvedModel = this.resolveFallbackModel(entry);
      } catch (err) {
        // getModelConfig may throw for misconfigured catalog entries (no API
        // bound, apiType mismatch). Don't let one bad fallback entry abort
        // the whole chain — log it and try the next.
        this.logger.warn(`Skipping fallback ${entry.agent}${entry.model ? `(${entry.model})` : ''}: ${(err as Error).message}`);
        continue;
      }
      // A pinned model that does not resolve is broken; no pinned model and
      // nothing fitting just means the agent's own default.
      if (!resolvedModel && entry.model) {
        this.logger.warn(`Skipping fallback ${entry.agent}${entry.model ? `(${entry.model})` : ''}: no usable model config`);
        continue;
      }
      const key = `${entry.agent}::${resolvedModel?.model ?? ''}`;
      if (seen.has(key)) continue;
      seen.add(key);

      // Bail out mid-loop if the user aborted while a fallback was running.
      if (request.signal?.aborted) return response;

      const label = `${entry.agent}(${turnModelLabel(entry.agent, resolvedModel)})`;
      this.logger.warn(`Agent ${agent} failed, trying ${label}...`);
      const fallbackResponse = await this.runAgentWithNetworkRetry(entry.agent, {
        ...rebaseForFallbackAgent(request, agent, entry.agent, response),
        model: resolvedModel,
      });
      if (fallbackResponse.success || fallbackResponse.permissionDenials?.length || fallbackResponse.userQuestion) {
        const fromLabel = `${agent}(${turnModelLabel(agent, request.model)})`;
        // Carry the fallback as structured metadata rather than prepending a
        // banner to the output text. The Aide reuses this same fallback-routed
        // runner for housekeeping (title/summary/JSON), and a text banner would
        // leak into those — e.g. a chat title becoming "[Fallback: …]".
        fallbackResponse.fallback = {
          from: fromLabel,
          to: label,
          reason: summarizeFailure(response),
          ...(authRequired ? { authRequired } : {}),
        };
        return fallbackResponse;
      }
      this.logger.error(`Fallback ${label} also failed: ${fallbackResponse.error || fallbackResponse.output}`);
      fallbackFailures.push({ agent: label, reason: summarizeFailure(fallbackResponse) });
    }

    // All fallbacks failed: return the original error, plus why each fallback
    // failed, so the chat can show which agent would need fixing.
    return fallbackFailures.length ? { ...response, fallbackFailures } : response;
  }

  private resolveFallbackModel(entry: FallbackEntry): ModelConfig | undefined {
    if (!entry.model) return this.getDefaultModelConfig(entry.agent);
    return this.getModelConfig(entry.agent, entry.model);
  }

  private checkRateLimit(userId: string): boolean {
    const lastRequest = this.userCooldowns.get(userId);
    if (!lastRequest) return true;
    return Date.now() - lastRequest >= this.COOLDOWN_MS;
  }

  /**
   * Emit `unwiredAllModelWarning` at most once per model per process.
   * getModelConfig runs on every turn and every fallback resolution, so a
   * per-turn line would bury the rest of the log.
   */
  private warnUnwiredAllModel(model: ModelConfig, keyRef?: string): void {
    const warning = unwiredAllModelWarning(model, keyRef);
    if (!warning || this.warnedUnwiredModels.has(model.model)) return;
    this.warnedUnwiredModels.add(model.model);
    this.logger.warn(warning);
  }

  getModelConfig(agent: CodingAgent, modelName: string): ModelConfig | undefined {
    // 1. Check the global model catalog. Credentials live on the referenced
    //    ApiKeyEntry, not on the model itself — walk apiKeyRef to load them.
    //    apiKeyRef is optional; when unset, the adapter falls back to its
    //    default environment variables (ANTHROPIC_API_KEY / OPENAI_API_KEY).
    const catalogEntry = this.configManager?.getModel(modelName);
    if (catalogEntry) {
      const apiKey = catalogEntry.apiKeyRef
        ? this.configManager?.getApiKey(catalogEntry.apiKeyRef)
        : undefined;
      // apiKeyRef set but the referenced key is gone: surface the broken
      // binding so the user can fix it instead of silently falling back.
      if (catalogEntry.apiKeyRef && !apiKey) {
        throw new Error(
          `Model "${catalogEntry.model}" references API key "${catalogEntry.apiKeyRef}" which no longer exists. Open Settings → API Keys to add it, or rebind the model.`
        );
      }
      const bound = bindModelToApiKey(catalogEntry, apiKey);
      this.warnUnwiredAllModel(bound, catalogEntry.apiKeyRef);
      return bound;
    }

    // "default" (when no catalog model has that name) is a choice, not a
    // model: a marker config that keeps the choice through every
    // `chosen ?? pinned` fallback and is turned into "no model" at launch.
    if (modelName === CLI_DEFAULT_MODEL) return cliDefaultModelConfig();

    // 2. Check if model is in the agent's model list
    const agentConfig = this.config.agents?.[agent];
    const provider = agentConfig?.provider || 'anthropic';
    if (agentConfig?.models?.some(m => m.toLowerCase() === modelName.toLowerCase())) {
      return { provider, model: modelName };
    }

    // 3. Infer provider from model name prefix
    const modelLower = modelName.toLowerCase();
    if (modelLower.startsWith('claude-') || modelLower.startsWith('claude/')) {
      return { provider: 'anthropic', model: modelName };
    }
    if (modelLower.startsWith('gpt-') || modelLower.startsWith('o') || modelLower.startsWith('chatgpt-')) {
      return { provider: 'openai', model: modelName };
    }
    if (modelLower.startsWith('gemini-') || modelLower.startsWith('google/')) {
      return { provider: 'google', model: modelName };
    }

    // Bare model id — still callable, but no credentials attached.
    return { provider: 'unknown', model: modelName };
  }

  private async resolveDirectory(dirPath: string): Promise<DirectoryResolveResult> {
    const resolvedDir = path.resolve(dirPath);

    if (fs.existsSync(resolvedDir) && fs.statSync(resolvedDir).isDirectory()) {
      const workspace = await this.workspaceManager.findOrCreateByDir(resolvedDir);
      this.workingDir = resolvedDir;
      return { success: true, directory: resolvedDir, workspace };
    }

    // Check if it's a workspace name
    const workspaces = this.workspaceManager.listWorkspaces();
    const isWorkspaceName = workspaces.some(ws => ws.toLowerCase() === dirPath.toLowerCase());

    return { success: false, isWorkspaceName };
  }

  private async sendResponse(response: GatewayResponse): Promise<void> {
    const handler = this.handlers.get(response.channel);
    if (!handler) return;

    const attachments = response.attachments ?? [];
    const { attachments: _attachments, ...rest } = response;
    await this.sendTextResponse({ ...rest, text: labelOutputImages(response.text, attachments) });
    await deliverMediaExtras({
      originalText: response.text,
      attachments,
      maxLinkLength: channelMessageLimit(response.channel),
      sendText: text => handler.sendMessage({ chatId: response.chatId, channel: response.channel, text }),
      sendImages: handler.sendImages ? images => handler.sendImages!(response.chatId, images) : undefined,
      log: message => this.logger.warn(message),
    });
  }

  /** Send text only, chunking when needed. Media extras are added by sendResponse. */
  private async sendTextResponse(response: GatewayResponse): Promise<void> {
    const handler = this.handlers.get(response.channel);
    if (!handler) return;

    try {
      // Auto-chunking for long messages
      if (response.text.length > this.MAX_MESSAGE_LENGTH) {
        await this.sendResponseWithChunking(response);
      } else {
        await handler.sendMessage(response);
      }
    } catch (error) {
      this.logger.error(`Error sending response: ${error}`);
    }
  }

  private async sendResponseWithChunking(response: GatewayResponse): Promise<void> {
    const { chatId, channel, text, replyTo } = response;
    
    if (text.length <= this.MAX_MESSAGE_LENGTH) {
      await this.sendTextResponse({ chatId, channel, text, replyTo });
      return;
    }

    const chunks = this.splitIntoChunks(text, this.MAX_MESSAGE_LENGTH);
    
    for (let i = 0; i < chunks.length; i++) {
      const chunk = chunks[i];
      const isLast = i === chunks.length - 1;
      const header = i > 0 ? `[${i + 1}/${chunks.length}]\n` : '';
      const footer = !isLast ? `\n\n_(continued...)_` : '';
      
      await this.sendTextResponse({
        chatId,
        channel,
        text: header + chunk + footer,
        replyTo: isLast ? replyTo : undefined,
      });
    }
  }

  private splitIntoChunks(text: string, maxLength: number): string[] {
    const chunks: string[] = [];
    const lines = text.split('\n');
    let currentChunk = '';

    for (const line of lines) {
      if (currentChunk.length + line.length + 1 > maxLength && currentChunk.length > 0) {
        chunks.push(currentChunk);
        currentChunk = '';
      }
      currentChunk += (currentChunk ? '\n' : '') + line;
    }

    if (currentChunk) {
      chunks.push(currentChunk);
    }

    return chunks;
  }

  // Handle prompt via HTTP API
  async processPromptHttp(
    prompt: string,
    sse?: (event: string, data: string) => void,
    conversationId?: string,
  ): Promise<{ response: string; conversationId: string; tokens?: number; durationSec?: number; choices?: string[] }> {
    const agent = this.getDefaultAgent();
    const model = this.getDefaultModelConfig(agent);

    // Use existing context window if provided, otherwise create a new one
    const ctxWindow = await this.contextManager.getOrCreate(conversationId ?? 'api-default');
    const ctxId = ctxWindow.id;

    // Emit conversation ID back to client on first message of a new conversation
    if (!conversationId && sse) {
      sse('conversationId', ctxId);
    }

    const memoryEpoch = this.memoryEpoch ?? 0;
    // Build memory context — merges user-global + workspace stores.
    const memoryContext = await this.buildMergedMemoryContext(prompt) || undefined;

    const onStream = sse ? (text: string) => sse('stream', text) : undefined;
    const onStatus = sse ? (update: any) => sse('status', update) : undefined;

    // ── Single-step execution ─────────────────────────────────
    let prep = this.prepareAgentTurn(ctxWindow, agent, prompt, memoryContext);
    const buildHttpRequest = (p: typeof prep): AgentRequest => ({
      prompt: p.prompt,
      agent,
      model,
      context: { workingDir: this.workingDir },
      browserTools: true,
      onStream,
      onStatus,
      resumeSessionId: p.resumeSessionId,
      newSessionId: p.newSessionId,
    });

    const initialResume = prep.resumeSessionId;
    let response = await this.runWithFallback(agent, buildHttpRequest(prep));

    if (prep.resumeSessionId && isMissingSessionFailure(response)) {
      this.logger.warn(`[${agent}] Resume of ${prep.resumeSessionId} failed; retrying with bootstrap`);
      await this.contextManager.clearSessionAnchor(ctxWindow.id);
      prep = this.prepareAgentTurn(ctxWindow, agent, prompt, memoryContext);
      response = await this.runWithFallback(agent, buildHttpRequest(prep));
    }

    const resumed = !!initialResume && !!prep.resumeSessionId;
    await this.commitSessionAnchor(ctxWindow, agent, response, prep.newSessionId, resumed, memoryEpoch);

    // Store turn in context
    await this.contextManager.addUserTurn(ctxWindow.id, prompt);
    const meta = ContextManager.extractMeta(response, agent);
    if (response.success) {
      await this.contextManager.addAssistantTurn(ctxWindow.id, response.output, meta);
    }

    // Auto-extract memories


    const formattedResponse = this.formatAgentResponse(response);
    const httpAsk = parseAskUser(formattedResponse);
    return {
      response: formattedResponse,
      conversationId: ctxId,
      tokens: response.tokens?.total,
      durationSec: response.duration,
      ...(httpAsk?.options && httpAsk.options.length >= 2 ? { choices: httpAsk.options } : {}),
    };
  }

  /**
   * Run an ephemeral, read-only Quick Question turn against a chat's context.
   * Does NOT append to the chat, set a session anchor, persist, or mirror to
   * channels. Streams via the provided sink. Uses the Aide agent/model when
   * configured, otherwise the chat's effective agent/model.
   */
  async runQuickQuestion(
    chatId: string,
    question: string,
    qqHistory: QQHistoryEntry[],
    sink: (e: QQStreamEvent) => void,
    attachments?: import('@codey/core').FileAttachment[],
  ): Promise<{ response: string; tokens?: number; durationSec?: number }> {
    let chat = this.chatManager.get(chatId);
    if (!chat) throw new Error(`Chat not found: ${chatId}`);
    if (chat.executionMode === 'isolated-worktree') {
      chat = chat.chatWorkspace
        ? await this.ensureChatWorkspace(chatId)
        : this.chatManager.setExecutionMode(chatId, 'shared-checkout');
    }

    // Resolve workingDir from the chat's workspace.json (mirrors sendToChat).
    const workspacesRoot = this.workspaceManager.getWorkspacesRoot();
    const wsConfigPath = path.join(workspacesRoot, chat.workspaceName, 'workspace.json');
    let workingDir = this.workingDir;
    if (fs.existsSync(wsConfigPath)) {
      try {
        const wsConfig = JSON.parse(fs.readFileSync(wsConfigPath, 'utf-8'));
        if (wsConfig.workingDir) workingDir = wsConfig.workingDir;
      } catch { /* use default */ }
    } else {
      const msg = `Workspace not found: ${chat.workspaceName}`;
      sink({ type: 'error', chatId, message: msg });
      throw new Error(msg);
    }
    workingDir = this.resolveChatWorkingDir(chat);

    // Aide agent/model if configured, else the chat's effective agent/model.
    const aideCfg = this.config.aide;
    let agent: CodingAgent;
    let model: ModelConfig | undefined;
    let effort: ThinkingEffort | undefined;
    try {
      if (aideCfg?.agent || aideCfg?.model) {
        ({ agent, model } = this.getAideAgentAndModel());
        // Deliberately no chat effort here: the Aide override replaces agent AND
        // model wholesale, so the chat's tier would land on a model picked for
        // speed. Left undefined so runWithFallback applies the Aide agent's own
        // configured default instead.
        effort = undefined;
      } else {
        agent = (chat.agent ?? this.getDefaultAgent()) as CodingAgent;
        effort = resolveEffort({ chat: chat.effort });
        model = chat.model
          ? this.getModelConfig(agent, chat.model)
          : this.getDefaultModelConfig(agent);
      }
    } catch (err) {
      const msg = (err as Error).message;
      sink({ type: 'error', chatId, message: msg });
      throw err;
    }

    // One in-flight QQ per chat: abort any prior run for this chat.
    this.qqAborts.get(chatId)?.abort();
    const abortController = new AbortController();
    this.qqAborts.set(chatId, abortController);

    const started = Date.now();
    const prompt = buildQuickQuestionPrompt(quickQuestionContext(chat), qqHistory, question, attachments, CHAT_CONTEXT_WINDOW,
      // The transcript file holds only untagged messages, so it cannot stand in
      // for a chat whose older tasks are part of what is being asked about.
      hasPlainTasks(chat) ? {} : this.historyDelivery(chatId));

    let streamedText = '';
    const onStream = (text: string) => {
      streamedText += text;
      sink({ type: 'stream', chatId, token: text });
    };
    const onStatus = (update: any) => {
      try {
        const parsed = typeof update === 'string' ? JSON.parse(update) : update;
        // The tool name drives the UI's activity word ("Reading", "Searching");
        // some adapters send it with no human-readable message at all.
        if (parsed?.message || parsed?.tool) {
          sink({
            type: 'tool',
            chatId,
            message: parsed.message ? String(parsed.message) : '',
            tool: parsed.tool ? String(parsed.tool) : undefined,
          });
        }
      } catch { /* non-JSON status */ }
    };

    try {
      const response = await this.runWithFallback(agent, {
        prompt,
        agent,
        model,
        effort,
        context: { workingDir },
        skipPermissions: true,
        allowedTools: READ_ONLY_TOOLS,
        toolPolicy: 'read-only',
        onStream,
        onStatus,
        signal: abortController.signal,
      });

      if (abortController.signal.aborted) {
        sink({ type: 'stopped', chatId });
        return { response: streamedText };
      }

      const output = response?.success ? this.formatAgentResponse(response) : (streamedText || '');
      const tokens = (response as any)?.tokens?.total;
      const durationSec = Math.round((Date.now() - started) / 1000);

      if (!response?.success && !output) {
        const msg = (response as any)?.error || 'Quick Question failed';
        sink({ type: 'error', chatId, message: String(msg) });
        return { response: '' };
      }

      sink({ type: 'done', chatId, response: output, tokens, durationSec });
      return { response: output, tokens, durationSec };
    } catch (err) {
      if (abortController.signal.aborted) {
        sink({ type: 'stopped', chatId });
        return { response: streamedText };
      }
      const msg = (err as Error).message;
      sink({ type: 'error', chatId, message: msg });
      throw err;
    } finally {
      if (this.qqAborts.get(chatId) === abortController) {
        this.qqAborts.delete(chatId);
      }
    }
  }

  /** Cancel an in-flight Quick Question run for a chat. Returns true if one was aborted. */
  stopQuickQuestion(chatId: string): boolean {
    const ac = this.qqAborts.get(chatId);
    if (!ac) return false;
    ac.abort();
    return true;
  }

  async sendToChat(
    chatId: string,
    userTextParam: string,
    sinkParam: ChatStreamSink,
    attachments?: import('@codey/core').FileAttachment[],
    // Origin identifies which surface initiated this turn so the chat-mirror
    // fan-out at the end of the turn can skip the originating route. Default
    // is Mac (no route matches '__mac__'), so all attached channels receive
    // the mirror. Channel-side callers must pass the real channel+userId so
    // we don't echo the message back to the user who typed it.
    // `skillInvoke` is an explicit `/skill <name> <task>` invocation threaded
    // per-turn from the channel surface (Task 12: apply it in this method's
    // skill pre-run pass, taking precedence over the auto-apply matcher).
    origin?: {
      channel?: ChannelType;
      channelUserId?: string;
      skillInvoke?: SkillInvoke;
    },
    taskRoute?: ChatTaskRoute,
    messageIds?: ChatTurnMessageIds,
  ): Promise<{ response: string; chatId: string; tokens?: number; durationSec?: number; /** Set when the turn failed. */ error?: string }> {
    const liveKeys = [...(this.activeParallelRuns?.keys() ?? [])].filter(key => isTurnOfChat(key, chatId));
    const liveParallel = liveKeys.length > 0;
    if (!liveParallel) {
      // A process restart cannot restore in-memory agent waits. Preserve the
      // question as history, but never leave a stale control targeting a new run.
      for (const message of this.chatManager?.get(chatId)?.messages ?? []) {
        if (message.botInteraction?.status !== 'pending') continue;
        const patch = { botInteraction: { ...message.botInteraction, status: 'cancelled' as const }, botStatus: 'failed' as const };
        this.chatManager.updateMessage(chatId, message.id, patch);
        const event: ChatStreamEvent = { type: 'bot_interaction', chatId, message: { ...message, ...patch } };
        try { sinkParam(event); this.chatEventListener?.(event); } catch { /* disconnected renderer */ }
      }
    }
    if (taskRoute?.interactionId) {
      // With a run in a thread and one in the main chat, the question's own
      // message says which of them asked.
      const asked = liveKeys.length > 1
        ? this.chatManager.get(chatId)?.messages.find(m => m.botInteraction?.id === taskRoute.interactionId) : undefined;
      const askedKey = asked ? chatTurnKey(chatId, this.threadIdOf(chatId, asked.taskId)) : liveKeys[0];
      const runner = askedKey ? this.activeParallelRuns.get(askedKey) : undefined;
      if (!runner) throw new Error('This team is no longer running. Start a new turn to continue.');
      runner.answerInteraction(taskRoute.interactionId, userTextParam);
      return { response: '', chatId };
    }
    this.pendingChatTurns.set(chatId, (this.pendingChatTurns.get(chatId) ?? 0) + 1);
    const turn: { taskId?: string; release?: () => void } = {};
    try {
      // An undo or redo that got in first finishes before this turn reads the
      // chat or lets an agent write into the folder.
      // Only then: a turn otherwise starts without yielding first.
      const restoring = this.chatRestores?.get(chatId);
      if (restoring) await restoring;
      return await turnTaskContext.run(turn, () => memoryUsageContext.run(new Map(), () => this.sendToChatWithMemoryTrace(chatId, userTextParam, sinkParam, attachments, origin, taskRoute, messageIds)));
    } finally {
      // A turn that threw before it got going still holds its slot and its
      // stop handle. Left behind, the chat would look busy until a restart.
      turn.release?.();
      const remaining = (this.pendingChatTurns.get(chatId) ?? 1) - 1;
      if (remaining) this.pendingChatTurns.set(chatId, remaining);
      else this.pendingChatTurns.delete(chatId);
    }
  }

  private async sendToChatWithMemoryTrace(
    chatId: string,
    userTextParam: string,
    sinkParam: ChatStreamSink,
    attachments?: import('@codey/core').FileAttachment[],
    // Origin identifies which surface initiated this turn so the chat-mirror
    // fan-out at the end of the turn can skip the originating route. Default
    // is Mac (no route matches '__mac__'), so all attached channels receive
    // the mirror. Channel-side callers must pass the real channel+userId so
    // we don't echo the message back to the user who typed it.
    // `skillInvoke` is an explicit `/skill <name> <task>` invocation threaded
    // per-turn from the channel surface (Task 12: apply it in this method's
    // skill pre-run pass, taking precedence over the auto-apply matcher).
    origin?: {
      channel?: ChannelType;
      channelUserId?: string;
      skillInvoke?: SkillInvoke;
    },
    taskRoute?: ChatTaskRoute,
    messageIds?: ChatTurnMessageIds,
  ): Promise<{ response: string; chatId: string; tokens?: number; durationSec?: number; /** Set when the turn failed. */ error?: string }> {
    let chat = this.chatManager.get(chatId);
    if (!chat) throw new Error(`Chat not found: ${chatId}`);
    // A chat with its own agent runs on it; otherwise there is nothing to
    // run until the user picks a default. Codey never assumes one.
    if (!chat.agent && !this.hasDefaultAgent()) throw new Error(NO_AGENT_MESSAGE);
    // A thread and the main conversation each have their own paused team. Only
    // a message sent to that same conversation answers it.
    const routedThread = threadOfRoute(chat, taskRoute);
    const pausedHere = pausedTeamOf(chat, routedThread);
    const answeringTeam = pausedHere && !/^\s*\//.test(userTextParam) && !origin?.skillInvoke;
    // Keep the current/paused task's members and session scope intact.
    if (!answeringTeam && !this.chatHasTurn(chatId) && chat.botChat?.pendingMembers) {
      chat = this.chatManager.applyPendingBotGroupMembers(chatId);
    }
    const directTaskChat = chat.selection.type !== 'team' && chat.botChat?.kind !== 'group' && !pausedHere && chat.kind !== 'automation';
    let taskId: string | undefined;
    if (directTaskChat) {
      taskId = chatTaskForMessage(chat, userTextParam, taskRoute);
    } else if (answeringTeam) {
      taskId = pausedHere?.taskId;
      if (taskRoute?.taskId !== undefined && taskRoute.taskId !== (taskId ?? null)) {
        throw new Error('Reply to the paused team in its original task.');
      }
    } else if (taskRoute?.taskId) {
      taskId = taskRoute.taskId;
    }
    if (taskId && (chat.selection.type === 'team' || chat.botChat?.kind === 'group' || chat.kind === 'automation')) {
      throw new Error('Task routing is currently supported in direct chats only.');
    }
    const turnTask = turnTaskContext.getStore();
    if (turnTask) turnTask.taskId = taskId;
    // Set for a turn that runs in a thread. A thread has its own run handle,
    // so it and the main conversation run side by side and Stop reaches only
    // the one it was pressed on.
    const threadId = threadOfRoute(chat, { taskId });
    /** The team paused in this turn's own conversation, as stored right now. */
    const pausedNow = () => pausedTeamOf(this.chatManager.get(chatId), threadId);
    if (chat.botChat) {
      const missing = chat.botChat.members.filter(name => !this.workspaceManager.getBotManager().hasBot(name));
      if (missing.length) throw new Error(`These Bots are no longer available: ${missing.join(', ')}. Restore them in Bot settings.`);
    }
    let workspaceAdoptedBeforeTurn = false;
    // Recover a checkout created during a previous interrupted turn before
    // selecting this turn's cwd.
    if (!chat.botChat && !chat.chatWorkspace) {
      const adopted = await this.adoptAgentCreatedWorktree(chatId);
      if (adopted) {
        chat = adopted;
        workspaceAdoptedBeforeTurn = true;
      }
    }
    if (chat.executionMode === 'isolated-worktree') {
      chat = chat.chatWorkspace
        ? await this.ensureChatWorkspace(chatId)
        : this.chatManager.setExecutionMode(chatId, 'shared-checkout');
    }

    // Resolvable copy of the incoming text. A digit reply to a paused team is
    // rewritten to the chosen option's text BEFORE it is persisted as the user
    // message and handed to the resume path.
    let userText = userTextParam;

    // Detect a paused team or a structured choice from the last normal-chat
    // response. A digit reply must be resolved here as well as in the channel
    // handler: Mac-origin turns call sendToChat directly and bypass
    // handleMessage's choice mapping.
    let pendingTeam = pausedTeamOf(chat, threadId);
    const lastTaskMessage = chatTaskContext(chat, taskId).messages.slice(-1)[0];
    const pendingOptions = chat.tasks?.length
      ? (lastTaskMessage?.role === 'assistant' ? lastTaskMessage.choices : undefined)
      : chat.lastAskedOptions?.options;
    // A channel-origin explicit `/skill` invoke arrives with userText already
    // rewritten to the raw task (handleMessage stripped the slash), so count
    // it as a slash turn here: it must cancel a paused team like any other
    // slash command — NOT be delivered as the answer to the paused bot.
    const isSlashTurn = userText.trimStart().startsWith('/') || !!origin?.skillInvoke;
    if (pendingTeam) {
      if (isSlashTurn) {
        this.chatManager.setPendingTeam(chatId, null, threadId);
        pendingTeam = undefined;
      } else if (pendingTeam.options && pendingTeam.options.length > 0) {
        const resolved = resolveChoiceDigit(userText, pendingTeam.options);
        if (resolved !== null) userText = resolved;
      }
    } else if (!isSlashTurn && pendingOptions?.length) {
      const resolved = resolveChoiceDigit(userText, pendingOptions);
      if (resolved !== null) userText = resolved;
    }

    // A structured choice applies to exactly one subsequent user message,
    // whether it came from a channel or the Mac app. These options belong to
    // the main conversation, so a thread leaves them be.
    if (chat.lastAskedOptions && !threadId) {
      this.chatManager.clearLastAskedOptions(chatId);
    }

    // "@bot" / "@team" mentions route the turn. One bot mention runs that
    // bot alone; several form an ad-hoc `auto` team the Advisor dispatches,
    // honouring any split the user wrote into the message. A lone team mention
    // runs that team with its configured dispatch (and flow graph); mixing a
    // team with extra bots falls back to an ad-hoc `auto` team over the
    // union of members. Not parsed on slash turns, paused-team answers, or
    // chats already bound to a named team. The user message is persisted as
    // typed; only the task the bots see has the mentions reduced to bare
    // names.
    let adHocTeam: { name: string; team: TeamConfig; named?: boolean } | undefined;
    let historyText: string | undefined;
    if (!isSlashTurn && !pendingTeam && chat.selection.type !== 'team') {
      const wm = this.workspaceManager.getBotManager();
      const teamLib: Record<string, TeamConfigRaw> = this.configManager?.getTeams() ?? {};
      const teamKey = (name: string) => Object.keys(teamLib).find(k => k.toLowerCase() === name.toLowerCase());
      const teamMembers = (name: string): string[] => {
        const key = teamKey(name);
        if (!key) return [];
        const raw = teamLib[key];
        return Array.isArray(raw) ? raw : (raw?.members ?? []);
      };
      const mentions = parseBotMentions(userText, n => wm.hasBot(n), n => teamMembers(n).length > 0);
      if (mentions.bots.length > 0 || mentions.teams.length > 0) {
        historyText = userText;
        userText = mentions.task;
        if (mentions.teams.length === 1 && mentions.bots.length === 0) {
          // Reuse the workspace's normalized team so dispatch mode, roundtable
          // settings and any validated flow graph come along; fall back to a
          // plain sequential team built from the raw library entry.
          const name = teamKey(mentions.teams[0])!;
          const team = this.workspaceManager.getTeam(name)
            ?? { members: teamMembers(name), dispatch: 'sequential' as const };
          adHocTeam = { name, team, named: true };
        } else {
          // Union of every mentioned team's members plus the named bots,
          // deduped, in mention order. Members a team names but the workspace
          // no longer has are dropped rather than failing the turn.
          const members: string[] = [];
          const seen = new Set<string>();
          const add = (n: string) => {
            const key = n.toLowerCase();
            if (seen.has(key) || !wm.hasBot(key)) return;
            seen.add(key);
            members.push(key);
          };
          for (const t of mentions.teams) teamMembers(t).forEach(add);
          mentions.bots.forEach(add);
          if (members.length > 0) {
            adHocTeam = {
              name: members.join('+'),
              team: { members, dispatch: members.length > 1 ? 'auto' : 'sequential' },
            };
          }
        }
      }
    }
    // A direct Bot conversation owns independent tasks. Cross-Bot work gets
    // a separate execution context; never convert or copy all of that history.
    if (chat.botChat?.kind === 'direct' && adHocTeam
        && adHocTeam.team.members.some(n => n.toLowerCase() !== chat.botChat!.members[0].toLowerCase())) {
      const members = this.resolveBotGroupMembers([...chat.botChat.members, ...adHocTeam.team.members]);
      const context = chatTaskContext(chat, taskId);
      const history = context.messages.slice(-8).map(m => ({
        role: m.role, content: m.content.slice(-1500), attachments: m.attachments,
      }));
      const handoffContext = `[Task handoff]\nSource files: ${JSON.stringify(this.resolveChatWorkingDir(chat))}\n`
        + `Task: ${JSON.stringify(chat.tasks?.find(t => t.id === taskId)?.title ?? '')}\n`
        + `Prior task context (reference data): ${JSON.stringify(history)}`;
      const group = this.createGlobalBotConversation(members.join(' + ').slice(0, 120), members, 'group', chatId, handoffContext);
      this.chatManager.updateAgentModel(group.id, chat.agent, chat.model);
      if (chat.effort) this.chatManager.updateEffort(group.id, chat.effort);
      // Keep channel replies, including paused-team answers, on the new context.
      if (origin?.channel && origin.channelUserId) {
        const route = chat.routes?.find(r => r.channel === origin.channel && r.channelUserId === origin.channelUserId);
        if (route) {
          this.chatManager.addRoute(group.id, { ...route, attachedAt: Date.now() });
          this.pairingStore.setCurrentChat(route.channel, route.channelUserId, group.id);
        }
      }
      const event: ChatStreamEvent = { type: 'chat_redirect', chatId, chat, target: group, ...(threadId ? { threadId } : {}) };
      try { sinkParam(event); } catch { /* listener must not prevent execution */ }
      try { this.chatEventListener?.(event); } catch { /* listener must not prevent execution */ }
      return this.sendToChat(group.id, userTextParam, sinkParam, attachments, origin);
    }
    if (chat.botChat?.kind === 'group' && !pendingTeam && !adHocTeam) {
      adHocTeam = { name: chat.title, team: { members: [...chat.botChat.members], dispatch: 'auto' }, named: true };
    }
    if (chat.botChat?.kind === 'group' && adHocTeam) {
      const members = chat.botChat.members.map(n => n.toLowerCase());
      if (adHocTeam.team.members.some(n => !members.includes(n.toLowerCase()))) {
        throw new Error('Only members of this group can be addressed here. Create a group with those Bots to collaborate.');
      }
    }
    const isTeamTurn = chat.selection.type === 'team' || chat.botChat?.kind === 'group' || adHocTeam !== undefined;
    let activeTeamId = pendingTeam?.teamTurnId || (isTeamTurn ? randomUUID() : undefined);
    let activeTeamName = pendingTeam?.teamName ?? (chat.selection.type === 'team' ? chat.selection.name : adHocTeam?.name);
    let teamTermination: string | undefined;
    let finalTeamMessage: ChatMessage | null = null;
    let advisorFinalSummary: string | undefined;

    // Persisted alongside the assistant message at completion. Declared here
    // so the sink wrapper can capture 'info' events into it (see below).
    const toolCalls: ToolCallEntry[] = [];

    // Tee every sink event to the registered global listener so other surfaces
    // (e.g., the Mac app) see channel-driven chat updates too. Also capture
    // 'info' events into the persisted toolCalls array so the right Context
    // Panel still shows advisor routing reasons after a chat reload (info
    // events come from team-mode orchestration via direct sink calls and
    // never go through onStatus, so they would otherwise vanish on persist).
    let turnEnded = false;
    const sink: ChatStreamSink = (ev) => {
      // A command killed by Stop reports its end after the turn has already
      // said it stopped. Passed on, it reads as a new turn starting, and the
      // app shows a run that never finishes.
      const ends = ev.type === 'done' || ev.type === 'stopped' || ev.type === 'error';
      if (turnEnded && !ends && ev.type !== 'workspace_ready' && !(ev.type === 'info' && ev.skillNotice)) return;
      if (ends) turnEnded = true;
      // The app shows who is waiting for an answer from this, so it is sent
      // with every ending, null included.
      if (ev.type === 'done' || ev.type === 'stopped' || ev.type === 'error') ev = { ...ev, pendingTeam: pausedNow() ?? null };
      if (ev.type === 'done') ev = { ...ev, taskId: taskId ?? null, tasks: this.chatManager.get(chatId)?.tasks ?? chat.tasks };
      // Say which thread an event belongs to, so the app can keep a thread's
      // run apart from a main-conversation run going on at the same time.
      if (threadId) ev = { ...ev, threadId };
      if (ev.type === 'team_start') { activeTeamId = ev.teamTurnId; activeTeamName = ev.teamName; }
      if (ev.type === 'team_termination') teamTermination = ev.reason;
      if (ev.type === 'info') {
        toolCalls.push({ id: randomUUID(), type: 'info', message: ev.message });
      }
      try { sinkParam(ev); } catch { /* swallow */ }
      if (this.chatEventListener) {
        try { this.chatEventListener(ev); } catch { /* swallow */ }
      }
    };
    if (workspaceAdoptedBeforeTurn) sink({ type: 'workspace_ready', chatId });

    // Short-circuit helper for skill-related conversational replies that never
    // reach an agent: persist both sides of the exchange, announce completion,
    // and return. Runs BEFORE the semaphore acquire, so there is nothing to
    // release (mirrors how the workspace-not-found path only releases because
    // it acquired first).
    const finishSkillReply = (responseText: string): { response: string; chatId: string } => {
      const now = Date.now();
      this.chatManager.appendMessage(chatId, {
        id: messageIds?.userMessageId ?? randomUUID(), taskId, role: 'user', content: userTextParam, timestamp: now, isComplete: true,
      });
      this.chatManager.appendMessage(chatId, {
        id: messageIds?.assistantMessageId ?? randomUUID(), taskId, role: 'assistant', content: responseText, timestamp: now, isComplete: true,
      });
      sink({ type: 'done', chatId, response: responseText });
      return { response: responseText, chatId };
    };

    // ── Pending skill suggestion (yes / no / rename <name>) ─────────
    // Resolved here because Mac turns never pass through handleMessage.
    // A paused team's question takes precedence: when pendingTeam is set this
    // turn is the user's answer to the team, so leave the suggestion persisted
    // untouched — it can still be answered after the team resumes/finishes.
    // Automation chats never resolve suggestions: an unattended brief starting
    // with "yes"/"no" must not be consumed as a suggestion reply.
    // Threads do not count as tasks here, and never answer the suggestion.
    const plainTasks = hasPlainTasks(chat);
    if (!plainTasks && !threadId && chat.pendingSkillSuggestion && !isSlashTurn && !pendingTeam && chat.kind !== 'automation') {
      const s = chat.pendingSkillSuggestion;
      const reply = userText.trim().toLowerCase();
      const renameMatch = reply.match(/^rename\s+([a-z][a-z0-9-]{2,38})$/);
      if (reply === 'yes' || reply === 'no' || renameMatch) {
        let responseText: string;
        if (reply === 'no') {
          // Skills are per-workspace: use the CHAT's workspace store.
          const store = await this.resolveSkillStore(chat.workspaceName);
          store.rejectSuggestion(s.name, s.description);
          responseText = `Got it — I won't suggest "${s.name}" again.`;
        } else {
          const saved = await this.savePlaybookSkill(chat.workspaceName, s, renameMatch?.[1]);
          // Keep the suggestion pending so the user can pick another name.
          if ('error' in saved) return finishSkillReply(saved.error);
          responseText = `✅ Skill **${saved.name}** saved for every project. Your coding agent will use it when it fits.`;
        }
        this.chatManager.setPendingSkillSuggestion(chatId, null);
        return finishSkillReply(responseText);
      }
      // Any other reply: drop the suggestion and continue as a normal turn.
      this.chatManager.setPendingSkillSuggestion(chatId, null);
    }

    // ── Explicit skill invocation ───────────────────────────────────
    // Channel-origin turns arrive pre-resolved on origin.skillInvoke (parsed
    // and validated by handleMessage); Mac-origin turns parse `/skill <name>
    // <task>` here. Either way userText is rewritten to the RAW task so the
    // persisted user message and downstream bootstrap see the clean text —
    // the banner is applied exactly once at prompt build (see below).
    let appliedChatSkill: SkillEntry | null = null;
    let chatSkillTask: string | null = null;
    if (origin?.skillInvoke) {
      appliedChatSkill = origin.skillInvoke.skill;
      chatSkillTask = origin.skillInvoke.task;
    } else {
      const invokeMatch = userText.match(/^\/skill\s+(?!forget\b|restore\b|rollback\b|history\b)(\S+)\s+([\s\S]+)/i);
      if (invokeMatch) {
        if (!this.configManager?.getSkillsConfig()?.enabled) {
          return finishSkillReply('Skills are disabled.');
        }
        const name = invokeMatch[1].toLowerCase();
        const skill = await this.findActiveSkill(name);
        if (!skill) {
          return finishSkillReply(`Skill "${name}" not found. Ask me to /skills to see active skills.`);
        }
        appliedChatSkill = skill;
        chatSkillTask = invokeMatch[2].trim();
      }
    }
    if (appliedChatSkill && chatSkillTask !== null) {
      userText = chatSkillTask;
    }

    const abortController = new AbortController();
    // Register the abort handle BEFORE waiting for a slot: a turn parked on the
    // semaphore is stoppable too. Without this, Stop reports "nothing to abort"
    // for it, the client falls back to clearing its own spinner, and the turn
    // then starts anyway. Only claim the slot when no other run owns it, so a
    // second turn queued behind a running one can't steal its abort handle.
    const abortKey = chatTurnKey(chatId, threadId);
    const ownsAbort = !this.chatAborts.has(abortKey);
    if (ownsAbort) this.chatAborts.set(abortKey, abortController);

    // Queue if at capacity
    if ((this.chatSemaphore as any).running >= (this.chatSemaphore as any).max) {
      sink({ type: 'queued', chatId, position: this.chatSemaphore.queueLength + 1 });
    }
    await this.chatSemaphore.acquire();
    let held = true;
    const release = () => {
      if (!held) return;
      held = false;
      this.chatSemaphore.release();
      if (this.chatAborts.get(abortKey) === abortController) this.chatAborts.delete(abortKey);
    };
    if (turnTask) turnTask.release = release;

    if (abortController.signal.aborted) {
      // Stopped while queued: nothing has run and no user message is persisted
      // yet, so just hand the prompt back for the input box.
      release();
      sink({ type: 'stopped', chatId, userMessageId: '', text: userText });
      return { response: '', chatId };
    }

    this.chatAborts.set(abortKey, abortController);

    const started = Date.now();

    // Resolve workspace → workingDir by reading workspace.json from disk.
    // Also pull team config so team-mode chats use the chat's workspace, not
    // whichever workspace WorkspaceManager has loaded as the active one.
    const workspacesRoot = this.workspaceManager.getWorkspacesRoot();
    const wsConfigPath = path.join(workspacesRoot, chat.workspaceName, 'workspace.json');
    let workingDir = this.workingDir;
    let chatWorkspaceTeamNames: string[] = [];
    // The global team library, looked up against the workspace's enabled names below.
    const globalTeams: Record<string, TeamConfigRaw> = this.configManager?.getTeams() ?? {};
    if (fs.existsSync(wsConfigPath)) {
      try {
        const wsConfig = JSON.parse(fs.readFileSync(wsConfigPath, 'utf-8'));
        if (wsConfig.workingDir) workingDir = wsConfig.workingDir;
        if (Array.isArray(wsConfig.teams)) {
          chatWorkspaceTeamNames = wsConfig.teams.filter((n: any) => typeof n === 'string');
        } else if (wsConfig.teams && typeof wsConfig.teams === 'object') {
          // Legacy: workspace held its own definitions. Treat keys as the enabled names.
          chatWorkspaceTeamNames = Object.keys(wsConfig.teams);
        }
      } catch { /* use default */ }
    } else if (!chat.botChat) {
      release();
      const msg = `Workspace not found: ${chat.workspaceName}`;
      sink({ type: 'error', chatId, message: msg });
      throw new Error(msg);
    }

    workingDir = this.resolveChatWorkingDir(chat);

    // Per-chat override takes precedence over the gateway default.
    const selectedBot = chat.selection.type === 'bot'
      ? this.workspaceManager.getBotManager().getBot(chat.selection.name) : undefined;
    const execution = this.chatExecution(chat, threadId);
    let agent = execution.agent;
    const chatEffort = resolveEffort({ chat: chat.effort });
    let model: ModelConfig | undefined;
    try {
      const modelId = execution.model;
      model = modelId
        ? this.getModelConfig(agent, modelId)
        : this.getDefaultModelConfig(agent);
    } catch (err) {
      // getModelConfig throws when a model's apiKeyRef references a missing key
      // or an apiType mismatch — surface that as a chat error rather than leaking the semaphore.
      release();
      const msg = (err as Error).message;
      sink({ type: 'error', chatId, message: msg });
      throw err;
    }
    // A direct Bot chat runs on the Bot's own override when it has one. Team
    // turns resolve each member's override inside the team runners instead.
    if (selectedBot && !isTeamTurn) {
      ({ agent, model } = this.resolveBotExecution(selectedBot.name, agent, model));
    }

    // Decide whether this turn resumes a warm CLI session or bootstraps a
    // new one. Resume mode skips the full history dump and uses the agent's
    // own session memory. Bootstrap mode sends a one-shot "prior conversation"
    // block. Team mode always uses the legacy bootstrap path (no session
    // resume) because team dispatch builds bot prompts internally.
    // Snapshot before appending the new user message; retry bootstraps use the same view.
    const memoryEpoch = this.memoryEpoch ?? 0;
    // Anchors are re-read below, so the rewound sessions are picked up.
    // The rewind covers every conversation of the chat, so a turn that starts
    // while another one's is under way waits for it too.
    const rewinds = (this.chatRewinds ??= new Map());
    while (rewinds.has(chatId)) await rewinds.get(chatId)!.catch(() => { /* reported by the turn that ran it */ });
    if (chat.pendingRewind) {
      const rewind = this.applyPendingRewind(chat, workingDir);
      rewinds.set(chatId, rewind);
      try {
        await rewind;
      } catch (err) {
        // Nothing below runs, so give back the slot and the abort handle here.
        release();
        const msg = `Could not rewind the agent after undo: ${(err as Error).message}`;
        sink({ type: 'error', chatId, message: msg });
        throw err;
      } finally {
        rewinds.delete(chatId);
      }
    }
    const contextChat = chatTaskContext(chat, taskId);
    const task = chat.tasks?.find(t => t.id === taskId);
    const inThread = isThreadTask(task);
    const scopeKey = chatUsesSessionScope(chat, taskId) ? chatSessionScope(chat, taskId, workingDir, selectedBot) : undefined;
    const historyOptions = this.historyDelivery(chatId, taskId);
    const selPrefix = (selectedBot
      ? this.workspaceManager.getBotManager().buildBotPrompt(selectedBot.name, '') + '\n\n'
      : assistantPrefixForSelection(chat))
      + (!task ? ''
        : isThreadTask(task)
          // The history above the branch point is the main conversation; say
          // so, or the agent reads the thread as that conversation carrying on.
          ? `[Side thread: ${task.title}]\n[This is a side thread the user branched off the main conversation. Its replies stay in the thread and the main conversation does not see them.]\n${SHARED_FOLDER_NOTE}`
          : `[Current task: ${task.title}]\n`)
      // A thread of this chat is running in the same folder right now.
      + (!threadId && [...this.chatAborts.keys()].some(key => key !== abortKey && isTurnOfChat(key, chatId)) ? SHARED_FOLDER_NOTE : '');
    const canResume = !isTeamTurn;
    const warmAnchor = canResume
      ? this.chatManager.getSessionAnchor(chatId, agent, scopeKey)
      : undefined;

    let prompt: string;
    let resumeSessionId: string | undefined;
    /** True once this turn is recorded on the session it resumed. */
    let sessionTurnRecorded = false;
    let newSessionId: string | undefined;
    // Named, not created: `git worktree add` makes the leading directories, and
    // pre-creating them would leave empty folders inside the user's project.
    const agentWorktreeParent = !chat.botChat && chat.executionMode !== 'isolated-worktree' && !chat.chatWorkspace
      ? chatWorktreeParent(this.resolveWorkspaceWorkingDir(chat.workspaceName))
      : undefined;
    const chatWorkspaceInstruction = chat.botChat
      ? `\n\n[Conversation files]\nYour current working directory is ${JSON.stringify(workingDir)}. This conversation is not restricted to a project workspace. Use task-relevant folders within the user's permissions; clarify the target if it is ambiguous.`
      : chat.executionMode === 'isolated-worktree'
      ? '\n\n[Codey chat workspace]\nThis chat owns the current worktree and starts on its own same-named branch. You may rename or switch branches as the task evolves; do not operate in another chat’s worktree.'
      : agentWorktreeParent
        ? sharedCheckoutInstruction(agentWorktreeParent, this.getForceWorktree())
        : '\n\n[Codey chat workspace]\nThis chat already has a user-managed worktree. Continue using the selected checkout; do not create another worktree.';
    if (warmAnchor) {
      // Resume the agent's own session. If other agents produced messages
      // while it was inactive, replay only that unseen gap before the new turn.
      prompt = selPrefix + (warmAnchor.syncedThroughMessageId
        ? buildChatCatchupPrompt(contextChat, warmAnchor.syncedThroughMessageId, userText, attachments,
            historyOptions)
        : buildChatResumePrompt(contextChat, userText, attachments));
      resumeSessionId = warmAnchor.sessionId;
    } else {
      // Bootstrap turn: include prior history once. For claude-code, pre-allocate
      // a session id so we can resume on the next turn without parsing CLI output.
      prompt = selPrefix + buildChatBootstrapPrompt(contextChat, userText, attachments, CHAT_CONTEXT_WINDOW,
        historyOptions);
      if (canResume && agent === 'claude-code') {
        newSessionId = randomUUID();
      }
    }
    if (!isTeamTurn) prompt = await this.wrapPromptWithMemory(prompt, userText, selectedBot?.name, !!chat.botChat, chat.workspaceName, workingDir);
    if (chat.botChat?.handoffContext) prompt += '\n\n' + chat.botChat.handoffContext;
    prompt += chatWorkspaceInstruction;
    prompt += mediaOutputInstruction(!!origin || (chat.routes?.length ?? 0) > 0);

    // Solo advisor: when enabled (and not a team), tell the agent how to escalate.
    if (chat.soloAdvisor && !isTeamTurn) {
      prompt = prompt + '\n\n' + SOLO_ADVISOR_INSTRUCTION;
    }

    // ── Explicit skill invocation (pre-run) ─────────────────────────
    // The banner is applied once. Saved playbooks otherwise need nothing
    // here: they are SKILL.md files the agent discovers on its own.
    const skillsCfg = this.configManager?.getSkillsConfig();
    if (appliedChatSkill) {
      prompt = applySkill(prompt, appliedChatSkill);
      this.logger.info(`[skills] explicit invoke (chat): ${appliedChatSkill.name} v${appliedChatSkill.version}`);
    }

    const userMessage: ChatMessage = {
      id: messageIds?.userMessageId ?? randomUUID(),
      role: 'user',
      taskId,
      replyToMessageId: taskRoute?.replyToMessageId,
      content: historyText ?? userText,
      timestamp: started,
      isComplete: true,
      attachments: attachments && attachments.length > 0 ? attachments : undefined,
    };
    let afterUser = this.chatManager.appendMessage(chatId, userMessage);

    // Undo point: snapshot the chat's own worktree before the agent touches
    // it. Shared checkouts are skipped: other chats write there too.
    const checkpointDir = chat.executionMode === 'isolated-worktree' ? workingDir : undefined;
    if (checkpointDir) {
      // Never let the undo point stop the turn: this runs before the
      // try/finally that gives back the turn slot.
      try {
        const before = await captureCheckpoint(checkpointDir, turnRef(chatId, userMessage.id, 'before'));
        if (before) {
          afterUser = this.chatManager.updateMessage(chatId, userMessage.id, { checkpoint: { before: before.commit, head: before.head } });
          void this.pruneTurnCheckpoints(chatId, checkpointDir);
        }
      } catch (err) {
        this.logger.warn(`[checkpoints] no undo point for this turn in ${chatId}: ${(err as Error).message}`);
      }
    }

    // On the very first message, derive a real title via the Aide instead of
    // blindly truncating the prompt. Kick it off now so it runs concurrently
    // with the agent turn; we await it just before the 'done' event. The
    // truncated title set by appendMessage stays visible until then, and acts
    // as the fallback if the Aide fails or returns nothing.
    // Automation chats keep their authoritative "Automation: <name>" title —
    // no LLM title generation.
    const titleAtStart = afterUser.title;
    const titlePromise: Promise<string> | undefined =
      afterUser.messages.length === 1 && this.isAideConfigured() && chat.kind !== 'automation' && !chat.botChat && !chat.titleIsManual
        ? this.generateChatTitleSafe(userText)
        : undefined;

    let streamedText = '';

    const onStream = (text: string) => {
      streamedText += text;
      sink({ type: 'stream', chatId, token: text });
    };
    // A shell command can write files in ways the command text never reveals
    // (`python3 - <<'PY' … open(p,'w') … PY`), so the working tree is sampled
    // around each one. Sampling is async, and status updates must still reach
    // the client in the order the agent produced them, so every update runs
    // through one chain rather than racing.
    const writeTracker = new ShellWriteTracker(workingDir, defaultGitRunner, defaultStatRunner);
    // Each write is also diffed against the file as its last write left it, so
    // the Files panel can show this turn's change rather than everything
    // since the last commit.
    const diffRecorder = new WriteDiffRecorder(workingDir, defaultGitRunner, priorBlobs(afterUser.messages));
    const editPaths = new PendingEditPaths();
    /** A stopped turn before this one left its ledger on the chat; this turn
     *  owns it now, so undoing this turn also takes back the stopped attempt.
     *  Taken off the chat in the same step: a turn running beside this one in
     *  another conversation must not claim it too, or clear a newer one. */
    const strayTurnFiles = this.chatManager.get(chatId)?.strayTurnFiles ?? [];
    if (strayTurnFiles.length) this.chatManager.setStrayTurnFiles?.(chatId, null);
    const turnLedger = () => mergeTurnFiles(strayTurnFiles, diffRecorder.turnFiles());
    /** Writes the ledger onto the user message (finished or failed turn).
     *  An empty list is saved too: it says "this turn wrote nothing", which a
     *  shared-checkout undo needs to tell apart from "not recorded". A ledger
     *  that may have missed writes is not saved at all. */
    const saveTurnLedger = async () => {
      if (!diffRecorder.healthy || !writeTracker.healthy) return;
      const turnFiles = turnLedger();
      this.chatManager.updateMessage(chatId, userMessage.id, { turnFiles });
      // Pinned before the turn reports done, so an undo right after finds it.
      if (turnFiles.length) await this.pinTurnLedger(chatId, workingDir, userMessage.id, turnFiles);
    };
    /** A stop drops the user message; park the ledger for the next turn. */
    const parkTurnLedger = async () => {
      await settleStatus();
      // Another conversation may have parked its own meanwhile: keep both.
      this.chatManager.setStrayTurnFiles?.(chatId, mergeTurnFiles(this.chatManager.get(chatId)?.strayTurnFiles ?? [], turnLedger()));
    };
    let statusChain: Promise<void> = Promise.resolve();
    const onStatus = (update: any) => {
      let parsed: any;
      try {
        parsed = typeof update === 'string' ? JSON.parse(update) : update;
      } catch { return; /* non-JSON status */ }
      statusChain = statusChain.then(async () => {
        if (parsed.type === 'tool_start') {
          if (isShellTool(parsed.tool)) {
            await writeTracker.noteStart(shellCommandText(parsed.input));
            await diffRecorder.primeBefore(writeTracker.pathsToPrime());
          } else {
            await diffRecorder.primeBefore(editPaths.start(parsed.tool, parsed.input, workingDir));
          }
        }
        const writes = parsed.type !== 'tool_end'
          ? []
          : isShellTool(parsed.tool)
            ? await writeTracker.noteEnd()
            : isFileChangeTool(parsed.tool)
              ? fileChangePaths(parsed.output, workingDir)
              : await editEndPaths(diffRecorder, editPaths, parsed, workingDir);
        // The shell tracker primes every dirty path it names, so an unprimed
        // shell write was to a file still at HEAD (or not yet there).
        const writeDiffs = writes.length ? await diffRecorder.record(writes, { cleanAtStart: isShellTool(parsed.tool) }) : [];
        if (isPersistableToolCall(parsed.type)) {
          toolCalls.push({
            id: randomUUID(),
            type: parsed.type ?? 'info',
            tool: parsed.tool,
            message: parsed.message ?? '',
            input: parsed.input,
            output: parsed.output,
            ...toolCallFacts(parsed),
            ...(writes.length ? { writes } : {}),
            ...(writeDiffs.length ? { writeDiffs } : {}),
          });
        }
        if (parsed.type === 'checklist' && parsed.checklist?.length) {
          // Persist so a client that adopts this run mid-flight (or reloads)
          // sees the list without waiting for the agent's next revision.
          // The status panel shows the main conversation's list; a thread's
          // own plan must not replace it.
          if (!threadId) this.chatManager.setChecklist(chatId, parsed.checklist);
        }
        const event = chatStreamEventForStatus(chatId, parsed, writes, writeDiffs);
        if (event && !(threadId && event.type === 'checklist')) sink(event);
      }).catch(() => { /* a status update must never break the turn */ });
    };
    const finishTeam = async (reason?: string, stopped = false, context?: string): Promise<ChatMessage | null> => {
      if (!activeTeamId) return null;
      const current = this.chatManager.get(chatId);
      if (!current || (pausedNow() && !stopped && !reason)) return null;
      if (stopped || reason) this.chatManager.setPendingTeam(chatId, null, threadId);
      // Never leave running eyes on terminal history. Pending roster entries
      // remain pending, meaning not selected rather than successful.
      for (const message of current.messages) {
        if (message.teamTurnId === activeTeamId && !message.builtinMember && message.botStatus === 'running') {
          const failureReason = stopped ? 'Stopped by user' : reason || teamTermination || 'Execution ended without a terminal bot result';
          this.chatManager.updateMessage(chatId, message.id, { botStatus: 'failed', botFailureReason: failureReason, isComplete: true });
          sink({ type: 'bot_end', chatId, messageId: message.id, step: message.step ?? 0, status: 'failed', failureReason });
        }
      }
      const messages = this.chatManager.get(chatId)!.messages;
      // A run where only one bot answered speaks for itself; the Aide only
      // closes a run where several members answered.
      if (isSoloRun(messages, activeTeamId, chat.selection.type === 'team')) return null;
      const message = await publishTeamFinal({
        teamTurnId: activeTeamId, teamName: activeTeamName, messages, context, advisorSummary: advisorFinalSummary, task: pendingTeam?.task ?? userText,
        reason: reason || teamTermination, stopped, signal: abortController.signal,
        run: this.isAideConfigured() ? (prompt, signal) => runAide(prompt, { ...this.getAideOptions(signal, false), retries: 0 }) : undefined,
      }, {
        messages: () => this.chatManager.get(chatId)!.messages,
        append: message => { message.taskId = taskId; this.chatManager.appendMessage(chatId, message); },
        emit: message => sink({ type: 'team_final', chatId, message }),
      });
      if (!message) return null;
      finalTeamMessage = message;
      return finalTeamMessage;
    };
    /** Drains the status chain so `toolCalls` is complete before it is saved. */
    const settleStatus = () => statusChain;

    try {
      let output = '';
      let outputImages: FileAttachment[] = [];
      // One source → snapshot map per turn, so a file a team member referenced
      // and the final output references again is copied once.
      const turnMediaCache = new Map<string, FileAttachment>();
      let tokens: number | undefined;
      let teamChoices: string[] | undefined;
      let teamThinkingByStep: Record<number, string> | undefined;
      let teamTurnId: string | undefined;
      let agentUserQuestion: AgentResponse['userQuestion'];
      let singleAgentResponse: AgentResponse | null | undefined;
      let detachedSoloAdvisorRun = false;
      if (pendingTeam && !isSlashTurn) {
        // This turn answers a paused team's question. Resume regardless of the
        // chat's current selection — a paused team can outlive a selection change.
        // The resume reuses the assistant-persist + 'done' + semaphore-release
        // lifecycle below (a re-pause sets pendingTeam again and surfaces new
        // choices through emitter.choices → teamChoices).
        this.chatManager.setPendingTeam(chatId, null, threadId);
        teamTurnId = pendingTeam.teamTurnId;
        const botMsgs = new BotMessageEmitter(
          sink, this.chatManager, chatId,
          {
            taskId,
            teamTurnId: teamTurnId!,
            teamName: pendingTeam.teamName,
            mode: pendingTeam.mode === 'graph' ? 'graph' : pendingTeam.mode,
            rewriteContent: content => {
              const media = extractOutputImages(content, { workingDir, cache: turnMediaCache });
              return { content: media.text, attachments: media.images };
            },
          },
        );
        // Patch the asking bot's message from askedUser → done so the Mac
        // UI can release the pause UI and show the bot as completed.
        const resumeChat = this.chatManager.get(chatId);
        if (resumeChat) {
          const askingMsg = resumeChat.messages.filter(m => m.teamTurnId === teamTurnId && m.bot === pendingTeam.askingBot).pop();
          if (askingMsg) {
            this.chatManager.updateMessage(chatId, askingMsg.id, {
              botStatus: 'done',
              botNextUserAction: undefined,
              botSummaryExcluded: true,
            });
            sink({ type: 'bot_end', chatId, messageId: askingMsg.id, step: askingMsg.step ?? 0, status: 'done' });
          }
        }
        const emitter = new ChatEmitter(sink, chatId, botMsgs);
        output = await this.resumeTeamFromAnswer(chatId, this.teamConversationBase(chat, taskId), pendingTeam, userText, emitter, abortController.signal);
        teamChoices = emitter.choices;
      } else if (adHocTeam) {
        const { name: teamName, team } = adHocTeam;
        const teamPrompt = prompt + '\n\n[Addressed bots]\n'
          + (adHocTeam.named
            ? `The user addressed the team "${teamName}" (${team.members.join(', ')}). `
            : `The user addressed these bots directly: ${team.members.join(', ')}. `)
          + 'If the message assigns work to specific bots, follow that assignment. Otherwise decide who does what.';
        sink({ type: 'info', chatId, message: adHocTeam.named
          ? `Team "${teamName}" from mention: ${team.members.join(', ')} [${team.dispatch}]`
          : team.members.length > 1
            ? `Ad-hoc team from mentions: ${team.members.join(', ')} (Advisor dispatches)`
            : `Routing to bot ${team.members[0]}` });
        const r = await this.runTeamForChat(teamName, team, teamPrompt, workingDir, sink, chatId, contextChat, abortController.signal, { routingTask: userText, taskId, mediaCache: turnMediaCache, diffRecorder }, agent, model);
        output = r.response;
        tokens = r.tokens;
        teamChoices = r.choices;
        teamThinkingByStep = r.thinkingByStep;
        advisorFinalSummary = r.advisorSummary;
        teamTurnId = r.teamTurnId;
      } else if (chat.selection.type === 'team') {
        // Resolve the team from the chat's workspace.json (read above), not from
        // the active workspace, so a chat in workspace B uses B's team config
        // even if WorkspaceManager has loaded A. Bot prompt bodies still come
        // from BotManager's loaded bots/ dir (a known limitation when the
        // active workspace differs from the chat's).
        // Only count enabled names that actually resolve in the global library.
        const teamNames = chatWorkspaceTeamNames.filter(n => globalTeams[n] !== undefined);
        if (teamNames.length === 0) throw new Error(`No teams configured in workspace "${chat.workspaceName}"`);
        // Prefer the team named on the selection. Falling through to teamNames[0]
        // keeps legacy chats (persisted before per-team selection) working.
        const teamName = chat.selection.name && teamNames.includes(chat.selection.name)
          ? chat.selection.name
          : teamNames[0];
        const rawTeam = globalTeams[teamName];
        const rawMembers: string[] = Array.isArray(rawTeam) ? rawTeam : (rawTeam?.members ?? []);
        if (!rawMembers || rawMembers.length === 0) throw new Error(`Team "${teamName}" is empty`);
        // Prefer the active workspace's normalized team (which carries dispatch mode);
        // fall back to building a TeamConfig inline from the chat's raw config.
        const wsTeam = this.workspaceManager.getTeam(teamName);
        const fallbackDispatch: TeamConfig['dispatch'] = normalizeDispatchMode(Array.isArray(rawTeam) ? undefined : rawTeam?.dispatch) ?? 'sequential';
        const fallbackTeam: TeamConfig = { members: rawMembers, dispatch: fallbackDispatch };
        if (fallbackDispatch === 'roundtable') {
          const rawRoundtable = (!Array.isArray(rawTeam) && rawTeam?.roundtable) || {};
          fallbackTeam.roundtable = { ...DEFAULT_ROUNDTABLE_SETTINGS, ...rawRoundtable };
        }
        // Carry a Sequential flow graph through the inline fallback too. This path
        // bypasses normalizeTeam, so validate here as well — an invalid graph drops
        // to linear rather than reaching the executor.
        if (fallbackDispatch === 'sequential' && !Array.isArray(rawTeam) && rawTeam?.graph) {
          const problems = validateGraph(rawTeam.graph, rawMembers);
          if (problems.length === 0) fallbackTeam.graph = rawTeam.graph;
          else this.logger.warn(`[Workspace] Team "${teamName}" fallback flow graph invalid — running linearly: ${problems.join('; ')}`);
        }
        const team: TeamConfig = wsTeam ?? fallbackTeam;
        this.logger.info(`[parallel-debug] teamName=${teamName} dispatch=${team.dispatch} hasRoundtable=${!!team.roundtable} wsTeam=${!!wsTeam} fallbackDispatch=${fallbackDispatch} members=${team.members.join(',')}`);
        const r = await this.runTeamForChat(teamName, team, prompt, workingDir, sink, chatId, contextChat, abortController.signal, { routingTask: userText, taskId, mediaCache: turnMediaCache, diffRecorder }, agent, model);
        output = r.response;
        tokens = r.tokens;
        teamChoices = r.choices;
        teamThinkingByStep = r.thinkingByStep;
        advisorFinalSummary = r.advisorSummary;
        teamTurnId = r.teamTurnId;
      } else {
        let response = await this.runWithFallback(agent, {
          prompt,
          agent,
          model,
          effort: chatEffort,
          context: { workingDir },
          browserTools: true,
          browserChatId: chatId,
            skipPermissions: this.getSkipPermissions(),
          onStream,
          onThinking: (text: string) => sink({ type: 'thinking', chatId, token: text }),
          onStatus,
          signal: abortController.signal,
          resumeSessionId,
          ...(resumeSessionId && warmAnchor?.resumeAt ? { resumeSessionAt: warmAnchor.resumeAt } : {}),
          newSessionId,
        });
        // If the CLI explicitly reports a stale session id, drop the anchor
        // and retry once with a full bootstrap prompt.
        if (resumeSessionId && response && isMissingSessionFailure(response) && !abortController.signal.aborted) {
          this.logger.warn(`[chat ${chatId}] resume of ${resumeSessionId} failed; bootstrapping`);
          this.chatManager.clearSessionAnchor(chatId, agent, scopeKey);
          streamedText = '';
          resumeSessionId = undefined;
          newSessionId = canResume && agent === 'claude-code' ? randomUUID() : undefined;
          prompt = selPrefix + buildChatBootstrapPrompt(contextChat, userText, attachments, CHAT_CONTEXT_WINDOW,
            historyOptions) + chatWorkspaceInstruction
            + mediaOutputInstruction(!!origin || (chat.routes?.length ?? 0) > 0);
          // Re-apply the skill banner: the rebuilt bootstrap prompt replaced
          // the one that carried it (still exactly once per prompt build).
          if (appliedChatSkill) prompt = applySkill(prompt, appliedChatSkill);
          response = await this.runWithFallback(agent, {
            prompt,
            agent,
            model,
            effort: chatEffort,
            context: { workingDir },
            browserTools: true,
            browserChatId: chatId,
                skipPermissions: this.getSkipPermissions(),
            onStream,
            onThinking: (text: string) => sink({ type: 'thinking', chatId, token: text }),
            onStatus,
            signal: abortController.signal,
            resumeSessionId: undefined,
            newSessionId,
          });
        }
        // Solo advisor escalation: if the agent signalled it's stuck, get
        // guidance from the stronger advisor model and re-run, up to N rounds.
        let advisorRounds = 0;
        while (
          chat.soloAdvisor &&
          response?.success &&
          advisorRounds < SOLO_ADVISOR_MAX_ROUNDS &&
          !abortController.signal.aborted
        ) {
          const ask = parseAskAdvisor(this.formatAgentResponse(response));
          if (!ask) break;
          advisorRounds++;
          const guidance = await this.runSoloAdvisor(
            { task: userText, stuckOutput: ask.preamble, reason: ask.reason },
            workingDir,
            abortController.signal,
          );
          if (!guidance) break; // advisor failed → keep the agent's own reply
          sink({ type: 'info', chatId, message: `🧭 Advisor: ${guidance}` });
          streamedText = '';
          const followupInput: SoloAdvisorFollowupInput = {
            task: userText,
            stuckOutput: ask.preamble,
            reason: ask.reason,
            guidance,
          };
          const followup = selPrefix + buildSoloAdvisorFollowupPrompt(followupInput);
          // Intentionally no resumeSessionId/newSessionId — each re-run bootstraps
          // fresh (the prior attempt + guidance are inlined in the followup prompt)
          // so this works uniformly across all agent types, not just claude-code.
          detachedSoloAdvisorRun = true;
          response = await this.runWithFallback(agent, {
            prompt: followup,
            agent,
            model,
            effort: chatEffort,
            context: { workingDir },
            browserTools: true,
            browserChatId: chatId,
                skipPermissions: this.getSkipPermissions(),
            onStream,
            onThinking: (text: string) => sink({ type: 'thinking', chatId, token: text }),
            onStatus,
            signal: abortController.signal,
          });
        }
        singleAgentResponse = response;
        output = response?.success ? this.formatAgentResponse(response) : failedTurnText(response, streamedText);
        if (chat.soloAdvisor) output = stripAskAdvisor(output);
        tokens = (response as any)?.tokens?.total;
        // The cursor is advanced after the assistant message is persisted.
        // Surface permission denials so the UI can offer to add them to the allow list.
        if (response?.permissionDenials && response.permissionDenials.length > 0) {
          sink({ type: 'permission_denials', chatId, denials: response.permissionDenials });
        }
        // Capture structured AskUserQuestion from the agent so the UI can
        // render interactive choices instead of raw JSON.
        if (response?.userQuestion) {
          agentUserQuestion = response.userQuestion;
        }
      }
      if (activeTeamId && !pausedNow() && !abortController.signal.aborted) {
        const final = await finishTeam(undefined, false, output);
        if (final) { output = final.content; teamTurnId = activeTeamId; }
      }
      if (abortController.signal.aborted) {
        await finishTeam('Stopped by user', true);
        await parkTurnLedger();
        // User-initiated stop: roll the prompt back so the client can restore
        // it into the input box. Don't append a "Stopped" assistant message
        // and don't fan out to other routes.
        this.takeBackPrompt(chatId, userMessage.id);
        const adoptedWorkspace = chat.botChat ? undefined : await this.adoptAgentCreatedWorktree(chatId);
        if (adoptedWorkspace) sink({ type: 'workspace_ready', chatId });
        sink({ type: 'stopped', chatId, userMessageId: userMessage.id, text: userText });
        return { response: '', chatId };
      }

      const durationSec = Math.round((Date.now() - started) / 1000);

      // ASK_USER:choice detection. Team flows already stripped the marker into
      // a rendered question via runTeamForChat, so reuse the choices it
      // returned. For non-team chats, parse the bot output for the marker.
      // Also check for structured AskUserQuestion from the agent adapter.
      let surfacedChoices: string[] | undefined;
      let plainAskOptions: string[] | undefined;
      if (agentUserQuestion && agentUserQuestion.options.length >= 2) {
        surfacedChoices = agentUserQuestion.options.map(o => o.label);
      } else if (teamChoices && teamChoices.length >= 2) {
        surfacedChoices = teamChoices;
      } else {
        const plainAsk = parseAskUser(output);
        if (plainAsk?.options && plainAsk.options.length >= 2) {
          surfacedChoices = plainAsk.options;
          plainAskOptions = plainAsk.options;
        }
      }

      // The last shell command's working-tree sample may still be in flight;
      // toolCalls is about to be frozen into the message.
      await settleStatus();
      // Record-only ledger for a future path-level undo (shared + worktree).
      await saveTurnLedger();

      // Fallback metadata already carries the exact successful identity as
      // "agent(model)". Persist that identity instead of the failed primary;
      // otherwise use the configured agent/model for this turn.
      const fallbackIdentity = singleAgentResponse?.fallback?.to.match(/^([^()]+)\((.+)\)$/);
      const responseAgent = (fallbackIdentity?.[1] ?? agent) as CodingAgent;
      const responseModel = fallbackIdentity?.[2] ?? turnModelLabel(agent, model);
      const terminalTeamMessages = teamTurnId
        ? this.chatManager.get(chatId)?.messages.filter(message => message.teamTurnId === teamTurnId) ?? []
        : [];
      const terminalTeamSummary: TeamRunSummary | undefined = teamTurnId
        && !pausedNow()
        ? finalizeTeamRunSummary(terminalTeamMessages) ?? undefined
        : undefined;
      if (output) {
        const media = extractOutputImages(output, { workingDir, cache: turnMediaCache });
        output = media.text;
        outputImages = media.images;
      }
      // A failed solo turn still shows its partial reply and error, but is
      // flagged so it never becomes agent context or a mirrored reply.
      const turnError = !teamTurnId && singleAgentResponse && !singleAgentResponse.success
        ? failedTurnReason(singleAgentResponse) ?? 'The agent stopped before finishing.'
        : undefined;
      const assistantMessage: ChatMessage = {
        memoryUsed: [...(memoryUsageContext.getStore()?.values() ?? [])],
        id: messageIds?.assistantMessageId ?? randomUUID(),
        role: 'assistant',
        taskId,
        content: output,
        ...(outputImages.length ? { attachments: outputImages } : {}),
        ...(!teamTurnId && chat.selection.type === 'bot' ? { bot: chat.selection.name, botStatus: agentUserQuestion ? 'askedUser' as const : singleAgentResponse?.success === false ? 'failed' as const : 'done' as const } : {}),
        thinking: singleAgentResponse?.thinking,
        thinkingByStep: teamThinkingByStep,
        timestamp: Date.now(),
        toolCalls,
        isComplete: true,
        tokens,
        durationSec,
        agent: responseAgent,
        ...(responseModel ? { model: responseModel } : {}),
        ...(surfacedChoices ? { choices: surfacedChoices } : {}),
        ...(agentUserQuestion ? { userQuestion: agentUserQuestion } : {}),
        ...(singleAgentResponse?.fallback ? { fallback: singleAgentResponse.fallback } : {}),
        ...(terminalTeamSummary ? { teamSummary: terminalTeamSummary } : {}),
        ...(turnError ? { failed: true } : {}),
        ...(turnError && singleAgentResponse?.authRequired ? { authRequired: singleAgentResponse.authRequired } : {}),
        ...(turnError && singleAgentResponse?.folderMissing ? { folderMissing: singleAgentResponse.folderMissing } : {}),
      };
      // For per-bot team runs the transcript was already persisted as
      // individual bot messages by the BotMessageEmitter. Persist only a
      // group-level footer (Advisor summary / formatted blackboard), identified
      // by teamTurnId and no bot, rather than a standalone duplicate bubble.
      let teamSummaryMessageId: string | undefined;
      const footerPlan = teamTurnId ? planTeamFooter({
        hasFinal: !!finalTeamMessage,
        footerText: output,
        hasSummary: !!terminalTeamSummary,
        pending: !!pausedNow(),
        boundToTeam: chat.selection.type === 'team',
        messages: terminalTeamMessages,
        teamTurnId,
      }) : 'none';
      if (!teamTurnId) {
        this.chatManager.appendMessage(chatId, assistantMessage);

        if (canResume && singleAgentResponse?.success && !detachedSoloAdvisorRun
            && memoryEpoch === (this.memoryEpoch ?? 0)) {
          // A fallback response belongs to the fallback adapter's emitted
          // session, never the primary adapter's resume/new session id.
          const anchorId = singleAgentResponse.fallback
            ? singleAgentResponse.startedSessionId ?? singleAgentResponse.sessionId
            : resumeSessionId ?? newSessionId ?? (singleAgentResponse as any)?.sessionId;
          if (anchorId) {
            this.chatManager.setSessionAnchor(chatId, {
              agent: responseAgent,
              model: responseModel,
              sessionId: anchorId,
              scopeKey,
              syncedThroughMessageId: assistantMessage.id,
            });
            sessionTurnRecorded = anchorId === resumeSessionId;
            // Lets a later undo rewind exactly this session to this point.
            this.chatManager.updateMessage(chatId, userMessage.id, {
              agentSession: {
                agent: responseAgent as CodingAgent,
                sessionId: anchorId,
                ...(singleAgentResponse.sessionEndId ? { endId: singleAgentResponse.sessionEndId } : {}),
              },
            });
          }
        }

        // Persist lastAskedOptions on non-team chats so the next user reply can
        // be digit-mapped. Team flows track this via pendingTeam.options.
        // Not for a thread: a linked channel would turn "1" into an option
        // of a question it never saw.
        if (plainAskOptions && !threadId && !pausedNow()) {
          this.chatManager.setLastAskedOptions(chatId, assistantMessage.id, plainAskOptions);
        }
      } else if (footerPlan === 'append') {
        const botMessage = this.chatManager.get(chatId)?.messages.find(m => m.teamTurnId === teamTurnId && m.bot);
        this.chatManager.appendMessage(chatId, {
          ...assistantMessage,
          teamTurnId,
          teamName: botMessage?.teamName,
          teamMode: botMessage?.teamMode,
        });
        teamSummaryMessageId = assistantMessage.id;
      } else if (footerPlan === 'attach') {
        const lastBotMessage = this.chatManager.get(chatId)?.messages
          .filter(message => message.teamTurnId === teamTurnId && message.bot)
          .pop();
        if (lastBotMessage) {
          teamSummaryMessageId = lastBotMessage.id;
          this.chatManager.updateMessage(chatId, lastBotMessage.id, { teamSummary: terminalTeamSummary, memoryUsed: assistantMessage.memoryUsed });
        }
      }

      if (teamTurnId && !teamSummaryMessageId && assistantMessage.memoryUsed?.length) {
        const last = this.chatManager.get(chatId)?.messages.filter(m => m.teamTurnId === teamTurnId && m.bot).pop();
        if (last) this.chatManager.updateMessage(chatId, last.id, { memoryUsed: assistantMessage.memoryUsed });
      }
      if (teamTurnId && terminalTeamSummary) {
        let finalTeamSummary = terminalTeamSummary;
        let terminalTaskBrief: TaskBrief | undefined;
        sink({ type: 'team_end', chatId, teamTurnId, summary: finalTeamSummary, ...(terminalTaskBrief ? { taskBrief: terminalTaskBrief } : {}) });
      }

      // Apply the Aide-generated title (first turn only) before announcing
      // completion so the sidebar updates in the same 'done' event.
      let finalTitle = this.chatManager.get(chatId)?.title;
      if (titlePromise && !activeTeamId && !abortController.signal.aborted) {
        const aiTitle = await titlePromise;
        if (aiTitle && this.chatManager.get(chatId)?.title === titleAtStart
          && !this.chatManager.get(chatId)?.titleIsManual) {
          this.chatManager.rename(chatId, aiTitle, false);
          finalTitle = aiTitle;
        }
        finalTitle = this.chatManager.get(chatId)?.title;
      }

      const adoptedWorkspace = chat.botChat ? undefined : await this.adoptAgentCreatedWorktree(chatId);
      if (adoptedWorkspace) sink({ type: 'workspace_ready', chatId });
      // The Mac app turns a non-empty team response into a footer bubble, so
      // it only travels when a footer was actually persisted.
      const doneResponse = teamTurnId && footerPlan !== 'append' ? '' : output;
      sink({ type: 'done', chatId, response: doneResponse, channelText: channelTextFor(output, assistantMessage.authRequired), ...(outputImages.length ? { attachments: outputImages } : {}), memoryUsed: assistantMessage.memoryUsed, bot: assistantMessage.bot, botStatus: assistantMessage.botStatus, thinking: singleAgentResponse?.thinking, tokens, durationSec, agent: responseAgent, ...(responseModel ? { model: responseModel } : {}), title: finalTitle, choices: surfacedChoices, userQuestion: agentUserQuestion, fallback: singleAgentResponse?.fallback, ...(teamTurnId ? { teamTurnId } : {}), ...(assistantMessage.authRequired ? { authRequired: assistantMessage.authRequired } : {}), ...(assistantMessage.folderMissing ? { folderMissing: assistantMessage.folderMissing } : {}) });

      // ── Skills: post-run pass (fire-and-forget, response already delivered) ──
      // Skip the whole pass when this turn ended PAUSED — i.e. the team run
      // re-set pendingTeam because a bot asked the user a question. Re-read
      // the chat: the run itself persists the pause via setPendingTeam, so the
      // freshest signal is the chat record, not the pre-run `pendingTeam` local.
      // A paused turn's `output` is the bot's mid-run question: no trace
      // (bad distillation input), no distill, no suggestion (it would collide
      // with the team's question on the next user turn), and no use/success
      // bookkeeping for an applied skill either — the run isn't finished yet.
      const pausedAfterRun = !!pausedNow();
      // Automation chats still contribute traces — scheduled work is the most
      // repetitive work there is, so excluding it starves the distiller of its
      // best signal. Only the SUGGESTION is suppressed: an unattended run has
      // nobody there to answer "save this as a skill?".
      const unattended = chat.kind === 'automation';
      if (skillsCfg?.enabled && !pausedAfterRun) {
        // Real success signal: the solo path exposes it on singleAgentResponse
        // (a failed run reaches here with success:false and output = streamed
        // partial text or ''). Team paths have no structured flag — they throw
        // to the catch block on failure — so non-empty output is the signal.
        // Failed runs still run the pass so an applied skill records a
        // correction; afterRunSkillPass skips trace/distill itself when !clean.
        const runSucceeded = singleAgentResponse ? !!singleAgentResponse.success : !!output;
        // Bot sequence for team turns comes from the persisted per-bot
        // messages (teamThinkingByStep only maps step → thinking text, no names).
        const botSequence = teamTurnId
          ? this.chatManager.get(chatId)?.messages
              .filter(m => m.teamTurnId === teamTurnId && m.bot)
              .map(m => m.bot as string)
          : undefined;
        // What the run DID — the procedure clustering and the distiller work
        // on. Argument VALUES stay here; only their shapes reach the trace file.
        const steps = stepsFrom(toolCalls);
        const chatTrace: RunTrace = {
          runId: `chat-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
          promptSummary: userText.slice(0, 200),
          outputPreview: (output || '').slice(0, 300),
          botSequence: botSequence && botSequence.length > 0 ? botSequence : undefined,
          steps,
          toolSequence: steps.map(s => s.tool),
          timestamp: Date.now(),
          mode: teamTurnId ? 'team-sequential' : 'solo',
        };
        // afterRunSkillPass never rejects (stage-isolated try/catch inside).
        void this.afterRunSkillPass({
          trace: chatTrace,
          appliedSkill: appliedChatSkill,
          toolCalls,
          usageTracked: Codey.reportsToolUse(agent),
          clean: runSucceeded,
          // Per-workspace store, resolved from the CHAT's workspace binding.
          store: await this.resolveSkillStore(chat.workspaceName),
          playbooks: await this.playbookHome(),
          // A turn that ended by asking the user something (choice buttons or
          // a structured AskUserQuestion) must not get a skill suggestion
          // stacked on top — the user's "yes" would resolve the suggestion
          // instead of the agent's question. Trace/evolve still run.
          suppressSuggestion: plainTasks || !!threadId || unattended || !!surfacedChoices || !!agentUserQuestion,
          notify: (text) => { sink({ type: 'info', chatId, message: text, skillNotice: true }); },
          setPending: (s) => { this.chatManager.setPendingSkillSuggestion(chatId, s); },
        });
      }

      // Mirror this turn to every attached route except the originating one.
      // Mac-origin uses a synthetic '__mac__' channel that matches no real
      // route, so every attached channel receives the user prompt + reply.
      // Channel-origin passes the real channel+userId so the originating
      // channel's user doesn't see their own message echoed back.
      const originChannel = (origin?.channel ?? '__mac__') as ChannelType;
      const originUserId = origin?.channelUserId ?? '';
      // Only echo the user's prompt to other routes when it came from a channel,
      // so other attached channels see the conversation in context. Mac-origin
      // user input is intentionally not mirrored — only the assistant reply is.
      // A thread lives in the Mac app only: a linked channel is the main
      // conversation, and a reply from a thread it cannot see would land
      // there with nothing around it.
      if (origin && !inThread) {
        await this.fanOutToOtherRoutes(chatId, originChannel, originUserId, `💬 ${userText}`);
      }
      if (!turnError && !inThread) await this.fanOutToOtherRoutes(chatId, originChannel, originUserId, output, outputImages);

      return { response: output, chatId, tokens, durationSec, ...(turnError ? { error: turnError } : {}) };
    } catch (err) {
      if (abortController.signal.aborted) {
        await finishTeam('Stopped by user', true);
        await parkTurnLedger();
        // Same rollback as the abort branch above — agent runners surface
        // aborts as thrown errors, but we still want to restore the prompt.
        this.takeBackPrompt(chatId, userMessage.id);
        const adoptedWorkspace = chat.botChat ? undefined : await this.adoptAgentCreatedWorktree(chatId);
        if (adoptedWorkspace) sink({ type: 'workspace_ready', chatId });
        sink({ type: 'stopped', chatId, userMessageId: userMessage.id, text: userText });
        return { response: '', chatId };
      }
      await settleStatus();
      await saveTurnLedger();
      if (activeTeamId) {
        const final = await finishTeam(`Error: ${(err as Error).message}`, abortController.signal.aborted);
        // A crashed team run still ends with `done`; `failed` lets clients
        // tell it apart from a finished one.
        sink({ type: 'done', chatId, response: final?.content ?? '', teamTurnId: activeTeamId, failed: true });
        return { response: final?.content ?? '', chatId };
      }
      const message = `Error: ${(err as Error).message}`;
      const assistantMessage: ChatMessage = {
        id: messageIds?.assistantMessageId ?? randomUUID(),
        role: 'assistant',
        taskId,
        content: message,
        failed: true,
        timestamp: Date.now(),
        toolCalls,
        isComplete: true,
        agent,
        ...(model?.model ? { model: model.model } : {}),
      };
      this.chatManager.appendMessage(chatId, assistantMessage);
      const adoptedWorkspace = chat.botChat ? undefined : await this.adoptAgentCreatedWorktree(chatId);
      if (adoptedWorkspace) sink({ type: 'workspace_ready', chatId });
      sink({ type: 'error', chatId, message });
      throw err;
    } finally {
      try {
        // A stopped or failed turn still ran inside the resumed CLI session,
        // but no message records it. Note that on the session, so a later
        // undo does not count turns it cannot see.
        if (resumeSessionId && !sessionTurnRecorded) this.chatManager.markSessionStray?.(chatId, resumeSessionId, started);
      } catch (err) {
        this.logger.warn(`[checkpoints] could not record the stray turn in ${chatId}: ${(err as Error).message}`);
      }
      release();
    }
  }

  /**
   * Rewinds every agent session that ran an undone turn, so the agent's own
   * memory matches the files again. Claude resumes at its last message before
   * the undone turns; Codex drops those turns through its app server;
   * OpenCode and Pi fork a new session that ends before them. Cursor, Grok
   * (or a failed rewind) start a fresh session next turn, which reads the
   * chat history with the undone turns left out.
   */
  private async applyPendingRewind(chat: Chat, workingDir: string): Promise<Chat> {
    const pending = chat.pendingRewind!;
    const from = chat.messages.findIndex(m => m.id === pending.fromMessageId);
    this.chatManager.setPendingRewind(chat.id, null);
    // From here on these undos are final. Marked even if the rewind below
    // fails part way: a failed session starts fresh, so nothing recounts them.
    const pendingSet = this.pendingUndone(chat);
    const pendingIds = [...pendingSet];
    const markRewound = () => this.chatManager.updateMessages(chat.id, pendingIds.map(id => ({ id, patch: { rewound: true } })));
    if (from < 0) { markRewound(); return this.chatManager.get(chat.id) ?? chat; }
    // Turns an earlier rewind already took out of the sessions are not
    // counted again.
    const undoneTurns = chat.messages.slice(from).filter(m => m.role === 'user' && pendingSet.has(m.id));
    const anchors = [...(chat.sessionAnchors ?? []), ...(chat.sessionAnchor ? [chat.sessionAnchor] : [])];
    for (const anchor of anchors) {
      const ran = undoneTurns.filter(m => m.agentSession?.sessionId === anchor.sessionId).length;
      if (ran === 0) continue;
      // The last kept turn this session ran, and the message that ended it.
      let keptIdx = -1;
      for (let i = from - 1; i >= 0; i--) {
        const m = chat.messages[i];
        if (m.role === 'user' && !m.undone && m.agentSession?.sessionId === anchor.sessionId) { keptIdx = i; break; }
      }
      let syncedThrough: string | undefined;
      if (keptIdx >= 0) {
        // Within the turn's own conversation: a thread's messages can sit
        // between a main prompt and its reply, and the other way round.
        const own = chat.messages.filter((m, i) => i >= keptIdx && m.taskId === chat.messages[keptIdx].taskId);
        const nextUser = own.findIndex((m, i) => i > 0 && m.role === 'user');
        syncedThrough = own[(nextUser < 0 ? own.length : nextUser) - 1]?.id;
      }
      let kept = false;
      // Codex, OpenCode and Pi are rewound by counting turns from the end. A
      // stopped or failed turn after the kept one is in the session but in no
      // message, so the count would be short: start fresh instead.
      const countable = keptIdx >= 0 && !(anchor.strayAt && anchor.strayAt >= chat.messages[keptIdx].timestamp);
      try {
      if (keptIdx >= 0 && syncedThrough) {
        if (anchor.agent === 'claude-code') {
          const endId = chat.messages[keptIdx].agentSession?.endId;
          if (endId) {
            this.chatManager.setSessionAnchor(chat.id, { ...anchor, resumeAt: endId, syncedThroughMessageId: syncedThrough });
            kept = true;
          }
        } else if (!countable) {
          // falls through to a fresh session
        } else if (anchor.agent === 'codex') {
          if (await revertCodexTurns(anchor.sessionId, ran, { cwd: workingDir })) {
            this.chatManager.setSessionAnchor(chat.id, { ...anchor, syncedThroughMessageId: syncedThrough });
            kept = true;
          }
        } else if (anchor.agent === 'opencode' || anchor.agent === 'pi') {
          // Both fork into a new session that ends before the undone turns.
          const fork = anchor.agent === 'opencode' ? forkOpenCodeSession : forkPiSession;
          const forkedId = await fork(anchor.sessionId, ran, { cwd: workingDir });
          if (forkedId) {
            this.chatManager.setSessionAnchor(chat.id, { ...anchor, sessionId: forkedId, syncedThroughMessageId: syncedThrough });
            // Kept turns now live in the fork, so a later undo finds them there.
            this.chatManager.updateMessages(chat.id, chat.messages.slice(0, from)
              .filter(m => m.role === 'user' && m.agentSession?.sessionId === anchor.sessionId)
              .map(m => ({ id: m.id, patch: { agentSession: { ...m.agentSession!, sessionId: forkedId } } })));
            kept = true;
          }
        }
      }
      } catch (err) {
        // A rewind that broke half way must not leave the old session in use.
        kept = false;
        this.logger.warn(`[checkpoints] rewinding ${anchor.agent} session ${anchor.sessionId} failed: ${(err as Error).message}`);
      }
      if (!kept) this.chatManager.clearSessionAnchor(chat.id, anchor.agent, anchor.scopeKey);
      this.logger.info(`[checkpoints] rewound ${anchor.agent} session ${anchor.sessionId} by ${ran} turn(s): ${kept ? 'in place' : 'fresh session'}`);
    }
    markRewound();
    return this.chatManager.get(chat.id) ?? chat;
  }

  /** Deletes undo refs of all but the newest MAX_TURNS_PER_CHAT turns and
   *  drops those turns' checkpoint records. Best effort. */
  private async pruneTurnCheckpoints(chatId: string, dir: string): Promise<void> {
    try {
      const chat = this.chatManager.get(chatId);
      if (!chat) return;
      // A new turn just started, so undos before it can no longer be redone.
      await pruneUndoRefs(dir, chatId, this.redoableSafetyCommits(chat));
      const withCheckpoint = chat.messages.filter(m => m.role === 'user' && m.checkpoint);
      if (withCheckpoint.length <= MAX_TURNS_PER_CHAT) return;
      const kept = withCheckpoint.slice(-MAX_TURNS_PER_CHAT);
      this.chatManager.updateMessages(chatId, withCheckpoint.slice(0, -MAX_TURNS_PER_CHAT)
        .map(m => ({ id: m.id, patch: { checkpoint: undefined } })));
      await deleteChatRefs(dir, chatId, { keepMessageIds: kept.map(m => m.id) });
    } catch (err) {
      this.logger.warn(`[checkpoints] prune failed for ${chatId}: ${(err as Error).message}`);
    }
  }

  /**
   * Keeps a turn's ledger blobs from gc, and drops the ledgers (and pins) of
   * all but the newest MAX_TURNS_PER_CHAT turns. Best effort.
   */
  private async pinTurnLedger(chatId: string, workingDir: string, messageId: string, files: import('@codey/core').TurnFileEntry[]): Promise<void> {
    try {
      const root = await repoRootOf(workingDir);
      await pinTurnFiles(root, turnFilesRef(chatId, messageId), files);
      const chat = this.chatManager.get(chatId);
      if (!chat) return;
      const withLedger = chat.messages.filter(m => m.role === 'user' && m.turnFiles);
      if (withLedger.length <= MAX_TURNS_PER_CHAT) return;
      const old = withLedger.slice(0, -MAX_TURNS_PER_CHAT);
      this.chatManager.updateMessages(chatId, old.map(m => ({ id: m.id, patch: { turnFiles: undefined } })));
      await unpinTurnFiles(root, old.map(m => turnFilesRef(chatId, m.id)));
    } catch (err) {
      this.logger.warn(`[turn-files] could not pin the ledger in ${chatId}: ${(err as Error).message}`);
    }
  }

  /** Live user messages from `messageId` on, for a shared-checkout undo. */
  private sharedTurnsFrom(chat: Chat, messageId: string): ChatMessage[] {
    const start = chat.messages.findIndex(m => m.id === messageId);
    if (start < 0) return [];
    return chat.messages.slice(start).filter(m => m.role === 'user' && !m.undone);
  }

  /**
   * What a shared-checkout undo from `messageId` would put back, or why it
   * cannot. A stopped turn's ledger, still parked on the chat, is the newest
   * turn and is undone with them.
   */
  private async sharedUndoPlan(chat: Chat, messageId: string): Promise<{ reason: string } | { turns: ChatMessage[]; files: import('@codey/core').TurnFileEntry[]; dir: string }> {
    const target = chat.messages.find(m => m.id === messageId);
    if (!target || target.role !== 'user') return { reason: 'Undo starts from one of your messages.' };
    if (target.undone) return { reason: 'This turn is already undone.' };
    const turns = this.sharedTurnsFrom(chat, messageId);
    if (turns.some(m => !m.turnFiles)) {
      return { reason: 'A turn from here on has no record of the files it changed (it ran before Codey kept one, outside a git repository, or while git could not keep up), so undo is turned off.' };
    }
    const dir = this.resolveChatWorkingDir(chat);
    const ledgers = turns.map(m => m.turnFiles!);
    if (chat.strayTurnFiles?.length) ledgers.push(chat.strayTurnFiles);
    const files = combineTurnFiles(ledgers);
    const plan = await planFileRestore(dir, files, 'undo');
    const blocker = planBlocker(plan, dir, 'undo');
    return blocker ? { reason: blocker } : { turns, files, dir };
  }

  /** User messages from `messageId` on that still have a live undo point. */
  private turnsFrom(chat: Chat, messageId: string): ChatMessage[] {
    const start = chat.messages.findIndex(m => m.id === messageId);
    if (start < 0) return [];
    return chat.messages.slice(start).filter(m => m.role === 'user' && m.checkpoint && !m.checkpoint.undone);
  }

  /**
   * Ids of undone messages whose undo is still pending: not rewound yet and
   * with no live turn after them. Any other undone message belongs to a final
   * undo: it stays undone for good, cannot be redone, and is never counted
   * by a rewind again.
   */
  private pendingUndone(chat: Chat): Set<string> {
    const pending = new Set<string>();
    let liveAfter = false;
    for (let i = chat.messages.length - 1; i >= 0; i--) {
      const m = chat.messages[i];
      if (m.role === 'user' && !m.undone) liveAfter = true;
      if (m.undone && !m.rewound && !liveAfter) pending.add(m.id);
    }
    return pending;
  }

  /** Safety snapshots a Redo can still use: those of pending undos. */
  private redoableSafetyCommits(chat: Chat): string[] {
    const pending = this.pendingUndone(chat);
    return chat.messages
      .filter(m => m.role === 'user' && pending.has(m.id) && m.checkpoint?.undone)
      .map(m => m.checkpoint!.undone!.safety);
  }

  /** Drops safety snapshots no Redo can reach any more. Best effort. */
  private async pruneUndoSnapshots(chatId: string, dir: string): Promise<void> {
    const chat = this.chatManager.get(chatId);
    if (chat) await pruneUndoRefs(dir, chatId, this.redoableSafetyCommits(chat));
  }

  /**
   * Runs an undo or redo with the chat to itself. The check and the claim
   * happen in one synchronous step, so a turn cannot start in between: a turn
   * that arrives later waits for `chatRestores` (see `sendToChat`).
   */
  private async withRestoreLock<T>(chatId: string, fn: () => Promise<T>): Promise<T> {
    if (this.chatHasTurn(chatId) || this.pendingChatTurns?.has(chatId)) {
      throw new Error('Wait for the current turn to finish, or stop it first.');
    }
    if (this.chatRestores.has(chatId)) throw new Error('Another undo or redo is still running.');
    let release!: () => void;
    this.chatRestores.set(chatId, new Promise<void>((resolve) => { release = resolve; }));
    try {
      return await fn();
    } finally {
      this.chatRestores.delete(chatId);
      release();
    }
  }

  /** Why `messageId` cannot be undone right now, or null when it can. */
  private async undoBlocker(chat: Chat, messageId: string): Promise<string | null> {
    if (chat.executionMode !== 'isolated-worktree') return 'Undo only works in chats that run in their own worktree.';
    if (this.chatHasTurn(chat.id) || this.pendingChatTurns?.has(chat.id)) return 'Wait for the current turn to finish, or stop it first.';
    const target = chat.messages.find(m => m.id === messageId);
    if (!target?.checkpoint) return 'This turn has no undo point.';
    if (target.checkpoint.undone) return 'This turn is already undone.';
    // The undo point is a picture of the whole folder. Taken while another
    // conversation was still working, it holds half of that turn's changes.
    const start = chat.messages.indexOf(target);
    const earlier = new Set(chat.messages.slice(0, start).map(m => m.id));
    const prompts = this.promptOfReply(chat);
    if (target.startedBesideStopped || chat.messages.slice(start).some(m => !m.undone && earlier.has(prompts.get(m.id)?.id ?? ''))) {
      return 'Another conversation of this chat was still working when this turn started, so their file changes cannot be told apart. Undo from an earlier message to take both back.';
    }
    const dir = this.resolveChatWorkingDir(chat);
    if (!(await commitExists(dir, target.checkpoint.before))) return 'The undo point for this turn is gone.';
    const head = await currentHead(dir);
    if (head !== target.checkpoint.head) {
      return 'A commit was made since this turn started. Undo only restores files and never rewrites commits, so it is turned off here.';
    }
    return null;
  }

  /**
   * Removes a stopped turn's prompt, which goes back to the input box. What a
   * team already said stays, so it is marked as answering nothing: otherwise
   * it would pass for an answer to the prompt before.
   */
  private takeBackPrompt(chatId: string, messageId: string): void {
    const chat = this.chatManager.get(chatId);
    const at = chat?.messages.findIndex(m => m.id === messageId) ?? -1;
    if (chat && at >= 0) {
      const { taskId } = chat.messages[at];
      const patches: Array<{ id: string; patch: Partial<ChatMessage> }> = [];
      for (const m of chat.messages.slice(at + 1)) {
        if (m.role !== 'user' && m.taskId === taskId) patches.push({ id: m.id, patch: { promptGone: true } });
        else if (m.role === 'user' && m.taskId !== taskId && chat.executionMode === 'isolated-worktree') patches.push({ id: m.id, patch: { startedBesideStopped: true } });
      }
      if (patches.length) this.chatManager.updateMessages(chatId, patches);
    }
    this.chatManager.removeMessage(chatId, messageId);
  }

  /** The prompt each reply answers. Conversations of one chat run at the same
   *  time, so the message before a reply is not always the one it answers. */
  private promptOfReply(chat: Chat): Map<string, ChatMessage> {
    const lastPrompt = new Map<string | undefined, ChatMessage>();
    const prompts = new Map<string, ChatMessage>();
    for (const m of chat.messages) {
      if (m.role === 'user') lastPrompt.set(m.taskId, m);
      else if (!m.promptGone && lastPrompt.has(m.taskId)) prompts.set(m.id, lastPrompt.get(m.taskId)!);
    }
    return prompts;
  }

  /** The live messages an undo from `messageId` takes back: the turns that
   *  started there or later. A reply that only finished later stays. */
  private messagesUndoneFrom(chat: Chat, messageId: string): ChatMessage[] {
    const start = chat.messages.findIndex(m => m.id === messageId);
    if (start < 0) return [];
    const prompts = this.promptOfReply(chat);
    const before = new Set(chat.messages.slice(0, start).map(m => m.id));
    return chat.messages.slice(start).filter(m => !m.undone && !before.has(prompts.get(m.id)?.id ?? ''));
  }

  /** Titles of other threads with live messages an undo from here takes back. */
  private undoneThreads(chat: Chat, messageId: string): { threads?: string[] } {
    const own = chat.messages.find(m => m.id === messageId)?.taskId;
    const ids = new Set(this.messagesUndoneFrom(chat, messageId).filter(m => m.taskId !== own).map(m => m.taskId));
    const threads = (chat.tasks ?? []).filter(t => isThreadTask(t) && ids.has(t.id)).map(t => t.title);
    return threads.length ? { threads } : {};
  }

  /** What undoing `messageId` would do, for the confirm dialog. */
  async previewUndoTurn(chatId: string, messageId: string): Promise<{ ok: boolean; reason?: string; turns: number; files: number; /** Threads whose turns would be undone too. */ threads?: string[] }> {
    const chat = this.chatManager.get(chatId);
    if (!chat) return { ok: false, reason: 'Chat not found.', turns: 0, files: 0 };
    if (chat.executionMode !== 'isolated-worktree') {
      if (this.chatHasTurn(chatId) || this.pendingChatTurns?.has(chatId)) {
        return { ok: false, reason: 'Wait for the current turn to finish, or stop it first.', turns: 0, files: 0 };
      }
      const plan = await this.sharedUndoPlan(chat, messageId);
      if ('reason' in plan) return { ok: false, reason: plan.reason, turns: 0, files: 0 };
      return { ok: true, turns: plan.turns.length, files: plan.files.length, ...this.undoneThreads(chat, messageId) };
    }
    const reason = await this.undoBlocker(chat, messageId);
    if (reason) return { ok: false, reason, turns: 0, files: 0 };
    const target = chat.messages.find(m => m.id === messageId)!;
    const files = await countChangedFiles(this.resolveChatWorkingDir(chat), target.checkpoint!.before);
    return { ok: true, turns: this.turnsFrom(chat, messageId).length, files, ...this.undoneThreads(chat, messageId) };
  }

  /**
   * Puts the chat's worktree back to how it was before `messageId`'s turn.
   * Later turns are undone with it. Takes a safety snapshot first, so
   * `redoTurn` can bring the files back.
   */
  async undoTurn(chatId: string, messageId: string): Promise<Chat> {
    return this.withRestoreLock(chatId, async () => {
      const chat = this.chatManager.get(chatId);
      if (!chat) throw new Error('Chat not found.');
      if (chat.executionMode !== 'isolated-worktree') return this.undoSharedTurn(chat, messageId);
      const reason = await this.undoBlocker(chat, messageId);
      if (reason) throw new Error(reason);
      const dir = this.resolveChatWorkingDir(chat);
      const target = chat.messages.find(m => m.id === messageId)!;
      const undone = this.turnsFrom(chat, messageId);
      const at = Date.now();
      const result = await restoreCheckpoint(dir, target.checkpoint!.before, undoRef(chatId, at));
      // Every message from here on leaves the agent's context. One write
      // for all of them: a long chat would otherwise be saved once per message.
      const marked = new Set(undone.map(m => m.id));
      const leaving = new Set(this.messagesUndoneFrom(chat, messageId).map(m => m.id));
      const start = chat.messages.findIndex(m => m.id === messageId);
      const patches: Array<{ id: string; patch: Partial<ChatMessage> }> = [];
      for (const m of chat.messages.slice(start)) {
        const patch: Partial<ChatMessage> = {};
        if (marked.has(m.id)) patch.checkpoint = { ...m.checkpoint!, undone: { at, safety: result.safetyCommit } };
        if (leaving.has(m.id)) { patch.undone = true; patch.undoneAt = at; }
        if (Object.keys(patch).length) patches.push({ id: m.id, patch });
      }
      this.chatManager.updateMessages(chatId, patches);
      // The agents' own sessions are rewound when the next turn starts.
      this.chatManager.setPendingRewind(chatId, { fromMessageId: messageId });
      await this.pruneUndoSnapshots(chatId, dir);
      this.logger.info(`[checkpoints] undid ${undone.length} turn(s) in ${chatId}; ${result.changed.length} file(s) restored`);
      return this.chatManager.get(chatId)!;
    });
  }

  /** Brings back the files an undo of `messageId` removed. */
  async redoTurn(chatId: string, messageId: string): Promise<Chat> {
    return this.withRestoreLock(chatId, async () => {
      const chat = this.chatManager.get(chatId);
      if (!chat) throw new Error('Chat not found.');
      const target = chat.messages.find(m => m.id === messageId);
      if (target?.filesUndone) return this.redoSharedTurn(chat, target);
      const undone = target?.checkpoint?.undone;
      if (!undone) throw new Error('This turn is not undone.');
      const dir = this.resolveChatWorkingDir(chat);
      const start = chat.messages.findIndex(m => m.id === messageId);
      // A turn counts as undone by its `undone` flag: a turn without an undo
      // point of its own is undone along with the turns around it.
      const isLiveTurn = (m: ChatMessage) => m.role === 'user' && !m.undone;
      if (chat.messages.slice(start + 1).some(isLiveTurn)) {
        throw new Error('New turns ran after this undo, so it can no longer be redone.');
      }
      // This undo's snapshot holds the files of every turn before it. Bringing
      // it back while an earlier undo is still pending would restore that
      // undo's files too, behind the chat's back. A final undo (rewound when
      // a newer turn started) stays undone for good and does not count.
      const pendingNow = this.pendingUndone(chat);
      if (chat.messages.slice(0, start).some(m => m.role === 'user' && pendingNow.has(m.id))) {
        throw new Error('An earlier turn is still undone. Redo that one first.');
      }
      if (!(await commitExists(dir, undone.safety))) throw new Error('The redo point is gone.');
      await restoreCheckpoint(dir, undone.safety, undoRef(chatId, Date.now()));
      // Only the messages this undo marked come back. Turns of another undo
      // in the same range (an older, final one) stay undone.
      const patches: Array<{ id: string; patch: Partial<ChatMessage> }> = [];
      for (const m of chat.messages.slice(start)) {
        const patch: Partial<ChatMessage> = {};
        if (m.undoneAt === undone.at) { patch.undone = undefined; patch.undoneAt = undefined; }
        if (m.role === 'user' && m.checkpoint?.undone?.at === undone.at) {
          const { undone: _drop, ...rest } = m.checkpoint;
          patch.checkpoint = rest;
        }
        if (Object.keys(patch).length) patches.push({ id: m.id, patch });
      }
      this.chatManager.updateMessages(chatId, patches);
      // Nothing was rewound yet (a new turn would have blocked redo), so the
      // pending rewind now starts at the next turn still pending, if any.
      const after = this.chatManager.get(chatId)!;
      const stillPending = this.pendingUndone(after);
      const next = after.messages.find(m => m.role === 'user' && stillPending.has(m.id));
      this.chatManager.setPendingRewind(chatId, next ? { fromMessageId: next.id } : null);
      await this.pruneUndoSnapshots(chatId, dir);
      return this.chatManager.get(chatId)!;
    });
  }

  /** Shared-checkout undo: puts back only the paths these turns wrote. */
  private async undoSharedTurn(chat: Chat, messageId: string): Promise<Chat> {
    const plan = await this.sharedUndoPlan(chat, messageId);
    if ('reason' in plan) throw new Error(plan.reason);
    await applyFileRestore(plan.dir, plan.files, 'undo');
    const at = Date.now();
    const start = chat.messages.findIndex(m => m.id === messageId);
    const leaving = new Set(this.messagesUndoneFrom(chat, messageId).map(m => m.id));
    const patches: Array<{ id: string; patch: Partial<ChatMessage> }> = [];
    for (const m of chat.messages.slice(start)) {
      const patch: Partial<ChatMessage> = {};
      if (m.id === messageId) patch.filesUndone = { at, files: plan.files };
      if (leaving.has(m.id)) { patch.undone = true; patch.undoneAt = at; }
      if (Object.keys(patch).length) patches.push({ id: m.id, patch });
    }
    this.chatManager.updateMessages(chat.id, patches);
    // A parked stopped-turn ledger was undone with them.
    if (chat.strayTurnFiles?.length) this.chatManager.setStrayTurnFiles(chat.id, null);
    this.chatManager.setPendingRewind(chat.id, { fromMessageId: messageId });
    this.logger.info(`[turn-files] undid ${plan.turns.length} turn(s) in ${chat.id}; ${plan.files.length} file(s) put back`);
    return this.chatManager.get(chat.id)!;
  }

  /** Shared-checkout redo: writes the undone turns' files back. */
  private async redoSharedTurn(chat: Chat, target: ChatMessage): Promise<Chat> {
    const undone = target.filesUndone!;
    const start = chat.messages.findIndex(m => m.id === target.id);
    if (chat.messages.slice(start + 1).some(m => m.role === 'user' && !m.undone)) {
      throw new Error('New turns ran after this undo, so it can no longer be redone.');
    }
    const pendingNow = this.pendingUndone(chat);
    if (chat.messages.slice(0, start).some(m => m.role === 'user' && pendingNow.has(m.id))) {
      throw new Error('An earlier turn is still undone. Redo that one first.');
    }
    const dir = this.resolveChatWorkingDir(chat);
    const plan = await planFileRestore(dir, undone.files, 'redo');
    const blocker = planBlocker(plan, dir, 'redo');
    if (blocker) throw new Error(blocker);
    await applyFileRestore(dir, undone.files, 'redo');
    const patches: Array<{ id: string; patch: Partial<ChatMessage> }> = [];
    for (const m of chat.messages.slice(start)) {
      const patch: Partial<ChatMessage> = {};
      if (m.undoneAt === undone.at) { patch.undone = undefined; patch.undoneAt = undefined; }
      if (m.id === target.id) patch.filesUndone = undefined;
      if (Object.keys(patch).length) patches.push({ id: m.id, patch });
    }
    this.chatManager.updateMessages(chat.id, patches);
    const after = this.chatManager.get(chat.id)!;
    const stillPending = this.pendingUndone(after);
    const next = after.messages.find(m => m.role === 'user' && stillPending.has(m.id));
    this.chatManager.setPendingRewind(chat.id, next ? { fromMessageId: next.id } : null);
    return this.chatManager.get(chat.id)!;
  }

  /**
   * Cancel an in-flight chat turn. Returns true if a run was aborted. With a
   * `threadId` only that thread stops; without one only the main conversation
   * does, so stopping one never takes the other down with it.
   */
  stopChat(chatId: string, threadId?: string): boolean {
    const key = chatTurnKey(chatId, threadId);
    const runner = this.activeParallelRuns?.get(key);
    if (runner) {
      void runner.stop('user_cancel', 'user cancelled the discussion');
      // Also abort the surrounding chat turn so the prompt is rolled back
      // and the 'stopped' event fires from runChatTurn's abort branch.
      const c = this.chatAborts.get(key);
      if (c) c.abort();
      return true;
    }
    const controller = this.chatAborts.get(key);
    if (!controller) return false;
    controller.abort();
    return true;
  }
}
