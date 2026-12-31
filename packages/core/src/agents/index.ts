import { CodingAgent, AgentRequest, AgentResponse, McpServerSpec, isCliDefaultModelConfig } from '../types';
import { CodingAgentAdapter } from './base';
import { ClaudeCodeAdapter } from './claude-code';
import { OpenCodeAdapter } from './opencode';
import { CodexAdapter } from './codex';
import { PiAdapter } from './pi';
import { CursorAdapter } from './cursor';
import { GrokAdapter } from './grok';
import { syncCodeyGlobalSkills, syncCodeyProjectSkills } from './codey-skills';
import { isBrowserSkillActive } from './browser-skill';
import { isChromeCompanionSkillActive } from './chrome-companion-skill';
import { isTerminalSkillActive } from './terminal-skill';

export type { CodingAgentAdapter } from './base';
export { ClaudeCodeAdapter } from './claude-code';
export { OpenCodeAdapter } from './opencode';
export { CodexAdapter } from './codex';
export { revertCodexTurns, type CodexRevertOptions } from './codex-revert';
export { forkOpenCodeSession, forkPiSession, type SessionForkOptions } from './session-fork';
export { PiAdapter } from './pi';
export { CursorAdapter } from './cursor';
export { GrokAdapter } from './grok';
export { applyModelEnv, unwiredAllProtocols } from './env';
export { AGENT_AUTH, authRequiredHint, buildAuthEnv, checkAgentAuth } from './agent-auth';
export type { AgentAuthSpec, AgentAuthState } from './agent-auth';
import { checkAgentAuth, type AgentAuthState } from './agent-auth';
export * from './codey-skills';
export * from './browser-skill';
export * from './chrome-companion-skill';
export * from './bundled-skill';
export * from './terminal-skill';
export * from './computer-skill';
export * from './skill-pack';
export * from './tool-policy';

/**
 * Hand the shared local browser bridge credentials to a task-performing agent
 * turn. Requires the installed and enabled `browser` and/or `chrome-companion`
 * skill plus a live bridge (the Mac app exports CODEY_BROWSER_*). Separate env
 * flags tell the CLI which command family this turn may use. Advisor,
 * housekeeping, and tool-restricted turns are excluded via the same
 * browserTools / allowedTools gating the earlier MCP server used.
 *
 * Each skill teaches only its own commands. Both reach the shared CLI through
 * the agent's shell tool, while the command-family flags remain the real gate.
 */
export function addCodeyBrowserTools(
  request: AgentRequest,
  browserSkillActive: boolean,
  env: NodeJS.ProcessEnv = process.env,
  chromeSkillActive = false,
): AgentRequest {
  const socket = env.CODEY_BROWSER_SOCKET;
  const browserToken = env.CODEY_BROWSER_TOKEN;
  const chromeToken = env.CODEY_CHROME_COMPANION_TOKEN;
  const runtime = env.CODEY_BROWSER_RUNTIME;
  const cli = env.CODEY_BROWSER_CLI;
  // Every installed browser skill is offered on every tool-capable turn, and
  // the skills' own precedence rules decide which one a request means. The
  // gate here is installation, not the surface the turn came from. A skill is
  // useless without its bridge credential, so both must be present.
  const browserReady = browserSkillActive && !!browserToken;
  const chromeReady = chromeSkillActive && !!chromeToken;
  if ((!browserReady && !chromeReady) || !socket || !runtime || !cli) return request;
  if (request.browserTools !== true || !request.context?.workingDir || request.allowedTools) {
    return request;
  }

  return {
    ...request,
    extraEnv: {
      ...(request.extraEnv ?? {}),
      CODEY_BROWSER_SOCKET: socket,
      ...(browserReady ? { CODEY_BROWSER_TOKEN: browserToken } : {}),
      ...(chromeReady ? { CODEY_CHROME_COMPANION_TOKEN: chromeToken } : {}),
      CODEY_BROWSER_CLI: cli,
      CODEY_BROWSER_RUNTIME: runtime,
      ...(browserReady ? { CODEY_BROWSER_PLUGIN_ENABLED: '1' } : {}),
      ...(chromeReady ? { CODEY_CHROME_COMPANION_PLUGIN_ENABLED: '1' } : {}),
      ...(request.browserChatId ? { CODEY_BROWSER_CHAT_ID: request.browserChatId } : {}),
      ...(request.browserChatId && request.browserThreadId ? { CODEY_BROWSER_THREAD_ID: request.browserThreadId } : {}),
    },
  };
}

/**
 * Hand the Terminal bridge credentials to a task-performing turn of a Codey
 * desktop chat. The Terminal panel belongs to a chat, so a turn with no chat
 * (a channel message, an automation) gets nothing. Same turn gate as the
 * browser: advisor, housekeeping and tool-restricted turns are excluded.
 */
export function addCodeyTerminalTools(
  request: AgentRequest,
  terminalSkillActive: boolean,
  env: NodeJS.ProcessEnv = process.env,
): AgentRequest {
  const socket = env.CODEY_TERMINAL_SOCKET;
  const token = env.CODEY_TERMINAL_TOKEN;
  const runtime = env.CODEY_TERMINAL_RUNTIME;
  const cli = env.CODEY_TERMINAL_CLI;
  if (!terminalSkillActive || !socket || !token || !runtime || !cli) return request;
  if (request.browserTools !== true || request.allowedTools) return request;
  const workingDir = request.context?.workingDir;
  const chatId = request.browserChatId;
  if (!workingDir || !chatId) return request;

  return {
    ...request,
    extraEnv: {
      ...(request.extraEnv ?? {}),
      CODEY_TERMINAL_SOCKET: socket,
      CODEY_TERMINAL_TOKEN: token,
      CODEY_TERMINAL_CLI: cli,
      CODEY_TERMINAL_RUNTIME: runtime,
      CODEY_TERMINAL_CHAT_ID: chatId,
      CODEY_TERMINAL_CWD: workingDir,
    },
  };
}

/**
 * Merge user-configured external MCP servers into a task-performing agent
 * turn. Uses the same turn gate as the browser plugin — `browserTools` doubles
 * as the "tools-capable turn" marker, so advisor/housekeeping/tool-restricted
 * turns get nothing. Servers already on the request win name conflicts.
 */
export function addExternalMcpServers(
  request: AgentRequest,
  servers: Record<string, McpServerSpec> | undefined,
): AgentRequest {
  if (!servers) return request;
  if (request.browserTools !== true || !request.context?.workingDir || request.allowedTools) {
    return request;
  }
  if (Object.keys(servers).length === 0) return request;
  return {
    ...request,
    mcpServers: { ...servers, ...(request.mcpServers ?? {}) },
  };
}

/** Optional desktop-owned capabilities live exactly as long as one adapter run. */
export interface AgentRunLease {
  request: AgentRequest;
  dispose(): Promise<void>;
}
export type AgentRunLeaseProvider = (agent: CodingAgent, request: AgentRequest) => Promise<AgentRunLease | undefined>;

// Agent factory
export class AgentFactory {
  private agents: Map<CodingAgent, CodingAgentAdapter> = new Map();
  private envProvider?: (agent: CodingAgent) => Record<string, string> | undefined;
  private runLeaseProvider?: AgentRunLeaseProvider;
  private externalMcpProvider?: () => Record<string, McpServerSpec> | undefined;
  private runObserver?: (agent: CodingAgent, request: AgentRequest, response: AgentResponse) => void;

  constructor() {
    this.register('claude-code', new ClaudeCodeAdapter());
    this.register('opencode', new OpenCodeAdapter());
    this.register('codex', new CodexAdapter());
    this.register('pi', new PiAdapter());
    this.register('cursor', new CursorAdapter());
    this.register('grok', new GrokAdapter());
  }

  register(agent: CodingAgent, adapter: CodingAgentAdapter): void {
    this.agents.set(agent, adapter);
  }

  get(agent: CodingAgent): CodingAgentAdapter | undefined {
    return this.agents.get(agent);
  }

  /**
   * Inject a callback that returns per-agent extra env vars from the live
   * config. Pulled once per `run()` so edits in the renderer take effect on
   * the next request without restarting the gateway.
   */
  setAgentEnvProvider(provider: (agent: CodingAgent) => Record<string, string> | undefined): void {
    this.envProvider = provider;
  }

  /**
   * Inject a callback that returns the user's enabled external MCP servers
   * from the live config, so edits in the renderer apply on the next request.
   */
  setExternalMcpProvider(provider: () => Record<string, McpServerSpec> | undefined): void {
    this.externalMcpProvider = provider;
  }

  setRunLeaseProvider(provider: AgentRunLeaseProvider): void {
    this.runLeaseProvider = provider;
  }

  /**
   * Called after every adapter run with the request and its response — the
   * one place every agent turn passes through, so usage accounting sees
   * Advisor, Aide and bot turns alike. Observer errors are swallowed.
   */
  setRunObserver(observer: (agent: CodingAgent, request: AgentRequest, response: AgentResponse) => void): void {
    this.runObserver = observer;
  }

  resetSessions(): void {
    for (const adapter of this.agents.values()) {
      adapter.resetSession?.();
    }
  }

  dispose(): void {
    for (const adapter of this.agents.values()) {
      adapter.dispose?.();
    }
  }

  /**
   * After a failed run: is the agent signed out? Applies the same per-agent
   * env `run` applies, so the status command sees what the CLI saw.
   */
  async checkAuth(agent: CodingAgent, request: AgentRequest, response: AgentResponse): Promise<AgentAuthState> {
    if (isCliDefaultModelConfig(request.model)) request = { ...request, model: undefined };
    if (this.envProvider && !request.extraEnv) {
      const fromCfg = this.envProvider(agent);
      if (fromCfg && Object.keys(fromCfg).length > 0) request = { ...request, extraEnv: fromCfg };
    }
    return checkAgentAuth(agent, request, response);
  }

  async run(agent: CodingAgent, request: AgentRequest): Promise<AgentResponse> {
    const adapter = this.agents.get(agent);
    if (!adapter) {
      return {
        success: false,
        output: '',
        error: `Unknown agent: ${agent}`,
      };
    }

    // The "default" choice: pass no model, so the CLI uses its own.
    if (isCliDefaultModelConfig(request.model)) {
      request = { ...request, model: undefined };
    }

    // Only auto-populate when the caller hasn't already provided extraEnv
    // (e.g. tests can stub it). Merge so the caller's keys win over config.
    if (this.envProvider && !request.extraEnv) {
      const fromCfg = this.envProvider(agent);
      if (fromCfg && Object.keys(fromCfg).length > 0) {
        request = { ...request, extraEnv: fromCfg };
      }
    }

    // Read the skill's state from disk on every run: installing from the
    // Plugins tab, disabling from the Skills tab and deleting the directory by
    // hand are the same fact, and the agent must see whichever the user did
    // last without a restart.
    let browserSkillActive = false;
    let chromeSkillActive = false;
    let terminalSkillActive = false;
    try {
      browserSkillActive = isBrowserSkillActive();
      chromeSkillActive = isChromeCompanionSkillActive();
      terminalSkillActive = isTerminalSkillActive();
    } catch {
      // Unreadable home: no skill, so no capability.
    }
    request = addCodeyBrowserTools(request, browserSkillActive, process.env, chromeSkillActive);
    request = addCodeyTerminalTools(request, terminalSkillActive, process.env);
    request = addExternalMcpServers(request, this.externalMcpProvider?.());

    // `~/.codey/skills` and `<project>/.codey/skills` are Codey's global and
    // project sources of truth. Refresh the lightweight compatibility links
    // immediately before every CLI launch so skills added by hand are
    // available without restarting Codey.
    try {
      await syncCodeyGlobalSkills();
    } catch {
      // See below: linking is best-effort.
    }
    if (request.context?.workingDir) {
      try {
        await syncCodeyProjectSkills(request.context.workingDir);
      } catch {
        // Skill-link setup must never prevent the user's actual task from
        // running (read-only projects and restricted filesystems are valid).
      }
    }

    // An optional capability that cannot start must not take the task down
    // with it: run without it. The owner reports why through its own state.
    let lease: AgentRunLease | undefined;
    try {
      lease = await this.runLeaseProvider?.(agent, request);
    } catch {
      lease = undefined;
    }
    let response: AgentResponse;
    try {
      // Adapter exceptions keep propagating exactly as they did before leases
      // existed; callers own that error handling.
      response = await adapter.run(lease?.request ?? request);
    } finally {
      try {
        await lease?.dispose();
      } catch {
        // The lease owner reports teardown failures through its own state and
        // disables unsafe reuse. Cleanup must not replace the agent response.
      }
    }
    try { this.runObserver?.(agent, request, response); } catch { /* accounting must not fail the run */ }
    return response;
  }
}
