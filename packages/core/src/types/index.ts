// Minimal logger interface so core modules can accept a logger without
// depending on the gateway Logger class.
export interface CoreLogger {
  info(message: string): void;
  warn(message: string): void;
  error(message: string): void;
}

// Channel type
export type ChannelType = 'telegram' | 'discord' | 'imessage' | 'voice';

// Message from a user
export interface UserMessage {
  id: string;
  channel: ChannelType;
  userId: string;
  username: string;
  chatId: string;
  text: string;
  timestamp: number;
  conversationId?: string;
}

// Response to send back to user
export interface GatewayResponse {
  chatId: string;
  channel: ChannelType;
  text: string;
  replyTo?: string;
  /** When present, the response is asking the user to pick from these options. */
  choices?: string[];
  /** Image snapshots referenced from `text`; channels send them after the text. */
  attachments?: import('./chat').FileAttachment[];
}

// Coding agent types
export const CODING_AGENTS = ['claude-code', 'opencode', 'codex', 'pi', 'cursor', 'grok'] as const;
export type CodingAgent = typeof CODING_AGENTS[number];

/** Runtime guard for agent ids arriving from JSON config or chat commands. */
export function isCodingAgent(v: unknown): v is CodingAgent {
  return typeof v === 'string' && (CODING_AGENTS as readonly string[]).includes(v);
}

// Model configuration for agents.
//
// This names a *wire protocol*, not a vendor: 'anthropic' and 'openai' select
// which environment-variable style the spawned CLI is given. 'all' is for
// third-party providers and proxies that expose both protocol variants behind
// one token — such a model is usable by every agent, so it doesn't have to be
// duplicated once per protocol.
//
// 'cursor' and 'grok' are the exceptions to "protocol, not vendor": those CLIs
// sign in with their own vendor key (CURSOR_API_KEY / XAI_API_KEY) and only
// know their own model names, so such a model and its agent belong only to
// each other. See DEDICATED_API_TYPES.
export type ApiType = 'anthropic' | 'openai' | 'all' | 'cursor' | 'grok';

/** API types tied to exactly one agent of the same name. */
export const DEDICATED_API_TYPES: ReadonlySet<ApiType> = new Set<ApiType>(['cursor', 'grok']);

/** Model choice meaning "pass no model": the agent's CLI uses its own default
 *  (Cursor's account default, Grok's grok-4.7, ...). Valid wherever a model
 *  name is (chat override, fallback.order), never a catalog entry. */
export const CLI_DEFAULT_MODEL = 'default';

/** Provider tag on the ModelConfig that stands for the "default" choice. A
 *  real config, not undefined, so code that reads undefined as "nothing
 *  chosen, inherit the pinned model" keeps the choice. AgentFactory.run
 *  strips it to undefined right before the CLI starts. */
export const CLI_DEFAULT_PROVIDER = 'cli-default';

export function cliDefaultModelConfig(): ModelConfig {
  return { provider: CLI_DEFAULT_PROVIDER, model: CLI_DEFAULT_MODEL };
}

export function isCliDefaultModelConfig(model?: Pick<ModelConfig, 'provider'>): boolean {
  return model?.provider === CLI_DEFAULT_PROVIDER;
}

/** The protocol each agent's CLI authenticates against. Mirrored by
 *  AGENT_API_TYPE in codey-mac's modelApiType.ts — change both. */
export const AGENT_API_TYPE: Record<CodingAgent, ApiType> = {
  'claude-code': 'anthropic',
  'opencode': 'all',
  'codex': 'openai',
  'pi': 'all',
  'cursor': 'cursor',
  'grok': 'grok',
};

/** Runtime guard for values arriving from JSON config or IPC. */
export function isApiType(v: unknown): v is ApiType {
  return v === 'anthropic' || v === 'openai' || v === 'all' || v === 'cursor' || v === 'grok';
}

/**
 * True when a model of `modelApiType` can drive an agent that speaks
 * `agentApiType`. 'all' fits everything on either side — an 'all' model
 * serves any agent, and an 'all' agent (provider-agnostic CLI) accepts any
 * model; an undefined want (agent with no declared protocol) accepts anything.
 *
 * Dedicated types ('cursor', 'grok') sit outside all of that: such a model
 * fits only its own agent, and that agent takes only its own models. That
 * holds even against 'all' and an undefined want, because neither side can
 * use the other.
 */
export function modelFitsApiType(modelApiType: ApiType, agentApiType?: ApiType): boolean {
  if (DEDICATED_API_TYPES.has(modelApiType) || (agentApiType && DEDICATED_API_TYPES.has(agentApiType))) {
    return modelApiType === agentApiType;
  }
  if (!agentApiType || agentApiType === 'all') return true;
  return modelApiType === 'all' || modelApiType === agentApiType;
}

/**
 * A reusable API key entry — credentials + endpoints stored once and
 * referenced from any number of ModelEntry rows by name. Lets a single
 * key power multiple models without duplication.
 *
 * A single entry can hold both an Anthropic-style and an OpenAI-style
 * endpoint with the same bearer token (useful for proxy services and
 * hybrid setups that expose both protocol variants). The resolver picks
 * `anthropicBaseUrl` or `openaiBaseUrl` based on the *model's* apiType,
 * so one key can service any model regardless of its protocol.
 */
export interface ApiKeyEntry {
  name: string;                  // unique id, surfaced in the model dropdown
  apiKey: string;                // required — shared bearer token
  anthropicBaseUrl?: string;     // optional override for anthropic-typed models
  openaiBaseUrl?: string;        // optional override for openai-typed models
  /** Voice entries are shown in the dedicated Voice keys section. */
  purpose?: 'general' | 'voice';
  /** Provider preset id (see providers.ts) the entry was created from, if any. */
  provider?: string;
}

/**
 * Reasoning-effort level, forwarded verbatim to every agent CLI.
 *
 * These five values are claude-code's `--effort` enum and are a strict subset
 * of codex's `model_reasoning_effort` enum, so no per-agent translation is
 * needed — only the flag syntax differs. `undefined` means "pass no flag" and
 * lets each CLI use its own default; there is deliberately no 'default'
 * literal, so there is exactly one representation of "unset".
 */
export type ThinkingEffort = 'low' | 'medium' | 'high' | 'xhigh' | 'max';

/**
 * Hard tool boundary for one agent turn, enforced by the adapter with CLI
 * flags rather than prompt text. `none`: a text-in/text-out call (Advisor,
 * Judge, distiller) with no usable tools. `read-only`: the agent can look but
 * cannot write files or run write-capable commands. See agents/tool-policy.ts.
 */
export type ToolPolicy = 'none' | 'read-only';

/** Balanced baseline used when no chat, bot, or agent effort is configured. */
export const DEFAULT_THINKING_EFFORT: ThinkingEffort = 'medium';

/** Runtime guard for values arriving from JSON config or chat commands. */
export function isThinkingEffort(v: unknown): v is ThinkingEffort {
  return v === 'low' || v === 'medium' || v === 'high' || v === 'xhigh' || v === 'max';
}

export interface ModelConfig {
  provider: string;
  model: string;
  apiKey?: string;
  /** Endpoint for the model's primary protocol (see apiType). */
  baseUrl?: string;
  /**
   * Both endpoints, populated only when apiType is 'all' — a dual-protocol
   * provider needs each protocol's URL kept apart, since an Anthropic-style
   * CLI and an OpenAI-style CLI may be pointed at different paths on the
   * same host.
   */
  anthropicBaseUrl?: string;
  openaiBaseUrl?: string;
  /**
   * Which environment-variable style the spawned CLI expects.
   * anthropic → ANTHROPIC_BASE_URL + ANTHROPIC_AUTH_TOKEN
   * openai   → OPENAI_BASE_URL   + OPENAI_API_KEY
   * all      → both pairs, each with its own base URL
   * cursor   → CURSOR_API_KEY, no base URL (cursor agent only)
   * grok     → XAI_API_KEY, no base URL (grok agent only)
   * Inferred from the referenced ModelEntry in gateway.json.
   */
  apiType?: ApiType;
}

/**
 * A reusable model definition the user manages in Settings.
 * The `model` field is both the identifier agent.defaultModel points
 * at and the string passed to the CLI as --model. `apiKeyRef` names an
 * ApiKeyEntry that supplies the credentials at run time. When unset, the
 * adapter falls back to its default environment variables.
 */
export interface ModelEntry {
  apiType: ApiType;
  model: string;
  apiKeyRef?: string;   // name of an ApiKeyEntry in the gateway's apiKeys catalog
  provider?: string;    // optional human label (anthropic, minimax, openai, …)
}

export interface FallbackEntry {
  agent: CodingAgent;
  /**
   * Optional model id from the global ModelEntry catalog. When omitted, the
   * gateway resolves the agent's defaultModel at run time. Two entries with
   * the same agent but different models are valid (e.g. claude-code with
   * sonnet → claude-code with haiku).
   */
  model?: string;
}

export interface FallbackConfig {
  enabled: boolean;
  order: FallbackEntry[];
}

/** Definition of one MCP server an adapter should expose to the spawned CLI. */
export interface McpServerSpec {
  command: string;
  args: string[];
  env: Record<string, string>;
  /**
   * Remote server URL. When set, adapters that support remote MCP serialize
   * the url and ignore command/args/env (which are empty for remote entries);
   * adapters without remote support (codex) skip the server entirely.
   */
  url?: string;
}

export interface AgentRequest {
  prompt: string;
  agent: CodingAgent;
  model?: ModelConfig;
  /**
   * Reasoning-effort level for this single invocation. Deliberately NOT part of
   * ModelConfig: effort is per-call intent, not a property of a model
   * definition, and storing it there would pollute the gateway.json catalog.
   */
  effort?: ThinkingEffort;
  timeout?: number;
  interactive?: boolean;
  skipPermissions?: boolean;
  onStream?: (text: string) => void;
  /** Streamed extended-thinking text (model reasoning), separate from the answer. */
  onThinking?: (text: string) => void;
  onStatus?: (update: StatusUpdate) => void;
  context?: {
    files?: string[];
    workingDir?: string;
  };
  /**
   * Resume an existing CLI session by id. When set, the gateway has decided
   * conversation history lives in the CLI session, so `prompt` should carry
   * only the current user turn. Mutually exclusive with `newSessionId`.
   */
  resumeSessionId?: string;
  /**
   * With `resumeSessionId`: continue the session from this message id
   * instead of its latest one, dropping everything after it. Used to rewind
   * the conversation after the user undid turns. Only claude-code honours it.
   */
  resumeSessionAt?: string;
  /**
   * Pre-allocated UUID for a fresh CLI session. The adapter passes this to
   * the CLI's session-id flag so the gateway can resume on later turns
   * without waiting for the CLI to emit one. Mutually exclusive with
   * `resumeSessionId`.
   */
  newSessionId?: string;
  /**
   * Optional abort signal. When triggered, the adapter kills the spawned CLI
   * process and resolves with a non-success response so callers can surface
   * the cancellation to the user.
   */
  signal?: AbortSignal;
  /**
   * Extra environment variables to pass through to the spawned CLI. Populated
   * by AgentFactory from per-agent settings; adapters merge these on top of
   * applyModelEnv so users can override credentials or inject CLI-specific
   * vars (e.g. CLAUDE_CONFIG_DIR, OPENAI_ORG) without touching the agent code.
   */
  extraEnv?: Record<string, string>;
  /**
   * Restrict the agent to this exact set of tool names. When set, the adapter
   * passes it to the CLI's allow-list flag so the agent cannot use any other
   * tool. Only honoured by the claude-code adapter, and only as pre-approval;
   * use `toolPolicy` for a boundary every adapter enforces.
   */
  allowedTools?: string[];
  /** Hard tool boundary; overrides `skipPermissions`. See ToolPolicy. */
  toolPolicy?: ToolPolicy;
  /**
   * Advertise Codey's user-visible browser command to this agent turn when
   * the Mac app has supplied a private bridge. Set only for task-performing
   * agents/bots, not advisors or housekeeping calls.
   */
  browserTools?: boolean;
  /**
   * Originating Codey chat for deferred browser work such as waiting for the
   * user to finish a login. Never inferred from whichever chat is selected in
   * the UI, because the user may switch chats while the watcher is active.
   */
  browserChatId?: string;
  /** The thread of that chat this turn runs in, when it runs in one, so the
   *  deferred work continues there and not in the main conversation. */
  browserThreadId?: string;
  /**
   * MCP servers to expose to this agent turn. Populated by AgentFactory from
   * enabled plugins; each adapter serializes the record into its CLI's native
   * MCP configuration mechanism. Absent when no plugin applies.
   */
  mcpServers?: Record<string, McpServerSpec>;
}

import { ChecklistItem } from './chat';

export interface StatusUpdate {
  /** 'checklist' carries the agent's whole task list, restated. It is not a
   *  tool event: codex reports its list as a `todo_list` item rather than a
   *  tool call, so routing it through tool_start would invent tool rows that
   *  never happened. Consumers replace their stored list wholesale. */
  type: 'tool_start' | 'tool_end' | 'info' | 'checklist';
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
  /** Set on 'checklist' updates only. */
  checklist?: ChecklistItem[];
  /** tool_end of a file edit, when the agent reports what the file held
   *  before the call: the path it edited and that content (null = the call
   *  created the file). Used for the undo ledger; never persisted. */
  editedFile?: { path: string; originalContent: string | null };
}

export interface AgentStateEntry {
  source: string;
  status?: string;
  input?: Record<string, unknown>;
  output?: unknown;
}

export interface AgentResponse {
  success: boolean;
  output: string;
  /** Full extended-thinking text captured this run, if the model emitted any. */
  thinking?: string;
  error?: string;
  tokens?: {
    total: number;
    input: number;
    output: number;
    reasoning?: number;
    cache?: {
      read: number;
      write: number;
    };
  };
  duration?: number; // in seconds
  statusUpdates?: string[];
  states?: AgentStateEntry[];
  /**
   * Session id captured from the CLI on this run when the CLI generates
   * its own id (codex `thread_id`, opencode `sessionID`, pi `session.id`, cursor `session_id`).
   * Adapters that
   * accept a pre-allocated `newSessionId` (claude-code) leave this unset —
   * the gateway already knows the id it sent.
   */
  sessionId?: string;
  /**
   * Session id that the adapter observed the CLI open during this invocation.
   * Unlike `sessionId`, this is also populated on failed or timed-out runs so
   * the gateway can safely resume work without reusing `--session-id`.
   */
  startedSessionId?: string;
  /** Id of the session's last message after this run (claude-code only).
   *  A later rewind resumes the session at this point. */
  sessionEndId?: string;
  /** Tools that were denied due to permission settings (only when skipPermissions is false). */
  permissionDenials?: Array<{ toolName: string; toolInput?: Record<string, unknown> }>;
  /**
   * Set when the primary agent failed and a configured fallback produced this
   * response. Carries the labels (e.g. "claude-code(opus)") so the UI can show
   * a badge. Kept as structured metadata — never injected into `output` — so
   * machine-consumed Aide calls (titles, summaries, JSON) stay clean.
   */
  fallback?: {
    from: string;
    to: string;
    /** Why the primary failed, taken from its error/output. Truncated for
     *  display; the full text stays in the gateway log. */
    reason?: string;
    /** The primary failed because it is signed out. The fallback answered, so
     *  nothing is re-run; the badge only offers Sign in. */
    authRequired?: { agent: CodingAgent };
  };
  /**
   * Set when the primary and every fallback failed: why each fallback failed,
   * so a failed turn can say which agent would need fixing.
   */
  fallbackFailures?: Array<{ agent: string; reason?: string }>;
  /**
   * The run failed because this agent's own login is missing or expired.
   * Never set for an agent running on an API key.
   */
  authRequired?: { agent: CodingAgent };
  /**
   * The run never started because its working folder is gone (renamed, moved
   * or deleted outside Codey). No agent or fallback was spawned.
   */
  folderMissing?: { workingDir: string };
  /** Structured question extracted from an AskUserQuestion tool call. */
  userQuestion?: {
    question: string;
    options: Array<{ label: string; description?: string }>;
    /** When true, the question allows selecting multiple options at once. */
    multiSelect?: boolean;
  };
}

// Channel configuration
export interface ChannelConfig {
  telegram?: {
    botToken: string;
  };
  discord?: {
    botToken: string;
    guildId?: string;
  };
  imessage?: {
    enabled: boolean;
  };
}

// Per-agent model configuration
export interface AgentModelConfig {
  enabled?: boolean;
  provider?: 'anthropic' | 'openai' | 'google';
  defaultModel?: string;
  models?: string[];  // model names only, provider determined by agent.provider
  /**
   * Per-agent default reasoning effort. Per-agent rather than one global value
   * because codex's valid subset varies by model, and `max` costs a different
   * order of magnitude across agents — a single value would force everyone onto
   * the most conservative agent's ceiling.
   */
  defaultEffort?: ThinkingEffort;
}

// Advisor configuration — routing/orchestration LLM used by /team and
// dispatch:auto. Replaces the old `dispatcher` and `planner` blocks.
export interface AdvisorSettings {
  /** Coding agent to use for advisor decisions. Defaults to gateway default. */
  agent?: CodingAgent;
  /** Model name (must exist in the global model catalog). Defaults to default agent's default model. */
  model?: string;
}

// Aide configuration — lightweight global LLM for housekeeping tasks
// (chat summarization, title generation, classification). Recommend a small
// fast model (e.g. Haiku) here. Falls back to the gateway default agent +
// model when either field is unset.
export interface AideSettings {
  /** Coding agent to use for Aide calls. Defaults to gateway default. */
  agent?: CodingAgent;
  /** Model name (must exist in the global model catalog). Defaults to default agent's default model. */
  model?: string;
}

// Thread configuration — which agent + model run a chat's side threads.
// A thread is a quick side question, so a smaller model is a reasonable pick.
// Unset means a thread runs on whatever its main chat runs on.
export interface ThreadSettings {
  /** Coding agent for threads. Defaults to the main chat's agent. */
  agent?: CodingAgent;
  /** Model name (must exist in the global model catalog). Defaults to the
   *  main chat's model, or to `agent`'s own default when `agent` differs. */
  model?: string;
}

// Context configuration
export interface ContextSettings {
  /** Conversation lifetime in minutes. History is no longer bounded by turn
   *  or token count: the prompt hands the agent a transcript cursor instead. */
  ttlMinutes?: number;
}

// Memory configuration
export interface MemorySettings {
  enabled?: boolean;
  autoExtract?: boolean;
}

// Gateway configuration
export interface GatewayConfig {
  port: number;
  channels: ChannelConfig;
  /** Unset until the user picks an agent; see ConfigManager.hasDefaultAgent. */
  defaultAgent?: CodingAgent;
  agents?: {
    'claude-code'?: AgentModelConfig;
    'opencode'?: AgentModelConfig;
    'codex'?: AgentModelConfig;
    'pi'?: AgentModelConfig;
    'cursor'?: AgentModelConfig;
    'grok'?: AgentModelConfig;
  };
  /** Global model catalog — mirrors GatewayConfigJson.models. */
  models?: ModelEntry[];
  /** Fallback config — mirrors GatewayConfigJson.fallback. */
  fallback?: FallbackConfig;
  rateLimitMs?: number; // Rate limit in ms (default: 3000)
  context?: ContextSettings;
  memory?: MemorySettings;
  /** Advisor (team advisor / auto-dispatcher) settings. */
  advisor?: AdvisorSettings;
  /** Aide (lightweight housekeeping LLM) settings. */
  aide?: AideSettings;
  /** Side-thread agent + model. Unset means "same as the main chat". */
  threads?: ThreadSettings;
}

export * from './chat';
export * from './route';
export * from './pending-team';
export * from './automation';
