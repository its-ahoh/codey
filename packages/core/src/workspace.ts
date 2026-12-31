import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { codeyHome } from './codey-paths';
import { CoreLogger } from './types';
import { BotManager } from './bots';
import { SkillStore } from './skill-crystallizer';
import { TeamGraph, validateGraph } from './team-graph';

const defaultLogger: CoreLogger = {
  info: (msg: string) => console.log(msg),
  warn: (msg: string) => console.warn(msg),
  error: (msg: string) => console.error(msg),
};

export type TeamDispatchMode = 'sequential' | 'auto' | 'roundtable';

/** The dispatch value from a config file, or undefined for anything unrecognised. */
export function normalizeDispatchMode(raw: unknown): TeamDispatchMode | undefined {
  if (raw === 'sequential' || raw === 'auto' || raw === 'roundtable') return raw;
  return undefined;
}

export interface RoundtableSettings {
  maxDurationMs: number;
  idleTimeoutMs: number;
  advisorPollMs: number;
}

export const DEFAULT_ROUNDTABLE_SETTINGS: RoundtableSettings = {
  maxDurationMs: 600_000,
  idleTimeoutMs: 60_000,
  advisorPollMs: 30_000,
};

/** Raw team value as it can appear in workspace.json. */
export type TeamConfigRaw =
  | string[]
  | {
      members: string[];
      dispatch?: TeamDispatchMode;
      roundtable?: Partial<RoundtableSettings>;
      graph?: TeamGraph;
    };

/** Normalized team value used at runtime. */
export interface TeamConfig {
  members: string[];
  dispatch: TeamDispatchMode;
  /** Only populated when dispatch === 'roundtable'. */
  roundtable?: RoundtableSettings;
  /** Only honored when dispatch === 'sequential'. */
  graph?: TeamGraph;
}

export interface WorkspaceJson {
  workingDir: string;
  /** ISO timestamp recorded when the workspace was first added to Codey. */
  createdAt?: string;
  /**
   * Names of global teams enabled for this workspace. Definitions live in the
   * gateway-level team library; this is just the opt-in list.
   *
   * Legacy: an older `Record<string, TeamConfigRaw>` value is still accepted
   * on read — its keys are treated as the enabled-name list, and the values
   * are ignored (the global library is the source of truth).
   */
  teams?: string[] | Record<string, TeamConfigRaw>;
}

/** Returns the global team library. Injected so core stays independent of gateway config storage. */
export type GlobalTeamsProvider = () => Record<string, TeamConfigRaw>;


export class WorkspaceManager {
  private workspacesDir: string;
  private currentWorkspace: string = '';
  private config: WorkspaceJson | null = null;
  private botManager: BotManager;
  private skillStore: SkillStore;
  /** Which workspace `skillStore` belongs to ('' until the first load()). */
  private skillStoreWorkspace: string = '';
  /** Loaded SkillStores for NON-active workspaces (chats bound to a workspace
   *  other than the loaded one). One shared instance per name so two stores
   *  never race writes over the same skills/ files. */
  private extraSkillStores: Map<string, SkillStore> = new Map();
  private teams: Map<string, TeamConfig> = new Map();
  private globalTeamsProvider: GlobalTeamsProvider;
  private logger: CoreLogger;

  constructor(
    botManager: BotManager,
    workspacesDir: string = './workspaces',
    logger?: CoreLogger,
    globalTeamsProvider?: GlobalTeamsProvider,
  ) {
    this.workspacesDir = workspacesDir;
    this.botManager = botManager;
    this.logger = logger || defaultLogger;
    this.skillStore = new SkillStore(this.getWorkspacePath(), this.logger);
    this.globalTeamsProvider = globalTeamsProvider || (() => ({}));
  }

  /** Swap the global teams provider after construction (e.g. once the gateway ConfigManager is wired up). */
  setGlobalTeamsProvider(provider: GlobalTeamsProvider): void {
    this.globalTeamsProvider = provider;
    // Re-resolve so the current workspace immediately sees the live library.
    this.resolveTeamsFromGlobal();
  }

  private getWorkspacePath(): string {
    return path.join(this.workspacesDir, this.currentWorkspace);
  }

  private getConfigPath(): string {
    return path.join(this.getWorkspacePath(), 'workspace.json');
  }


  async load(): Promise<void> {
    if (!this.currentWorkspace) {
      // Auto-select a workspace so callers (logger setup, etc.) get real paths
      // instead of resolving against the workspaces root — which would create
      // phantom "logs"/"memory" entries and trip ENOENT on first write.
      const existing = this.listWorkspaces();
      const pick = existing.includes('default') ? 'default' : existing[0];
      if (pick) {
        this.currentWorkspace = pick;
      } else {
        const fallback = 'default';
        const fallbackPath = path.join(this.workspacesDir, fallback);
        fs.mkdirSync(fallbackPath, { recursive: true });
        fs.writeFileSync(
          path.join(fallbackPath, 'workspace.json'),
          JSON.stringify({ workingDir: process.cwd(), createdAt: new Date().toISOString() }, null, 2),
        );
        this.currentWorkspace = fallback;
      }
    }
    const configPath = this.getConfigPath();
    const workspacePath = this.getWorkspacePath();

    if (fs.existsSync(configPath)) {
      const data = fs.readFileSync(configPath, 'utf-8');
      this.config = JSON.parse(data);
      this.logger.info(`[Workspace] Loaded workspace: ${this.currentWorkspace}`);
    } else {
      this.config = { workingDir: process.cwd() };
      this.logger.info(`[Workspace] No config found for ${this.currentWorkspace}, using defaults`);
    }

    // Teams are global: every workspace sees the full gateway-level library.
    // The workspace.json `teams` field (legacy per-workspace opt-in) is ignored.
    this.resolveTeamsFromGlobal();


    const logsDir = this.getLogsDir();
    if (!fs.existsSync(logsDir)) fs.mkdirSync(logsDir, { recursive: true });

    await this.adoptSkillStore(this.currentWorkspace);
  }

  /** Make `workspaceName`'s SkillStore the active one. The outgoing store is
   *  flushed and stashed in `extraSkillStores` (keyed by its workspace) so a
   *  chat still bound to that workspace keeps using the SAME instance —
   *  creating a second store over the same skills/ files would race writes. */
  private async adoptSkillStore(workspaceName: string): Promise<void> {
    if (this.skillStoreWorkspace === workspaceName) return; // already active & loaded
    const outgoing = this.skillStore;
    try { await outgoing.flush(); } catch { /* best-effort */ }
    if (this.skillStoreWorkspace) {
      this.extraSkillStores.set(this.skillStoreWorkspace, outgoing);
    }
    const cached = this.extraSkillStores.get(workspaceName);
    if (cached) {
      this.extraSkillStores.delete(workspaceName);
      this.skillStore = cached;
    } else {
      this.skillStore = new SkillStore(path.join(this.workspacesDir, workspaceName), this.logger);
      await this.skillStore.load();
    }
    this.skillStoreWorkspace = workspaceName;
  }

  /**
   * Repopulate the in-memory team map from the global library. Teams are global:
   * every workspace can access every team defined in the gateway-level library,
   * so there is no per-workspace opt-in gating.
   */
  private resolveTeamsFromGlobal(): void {
    this.teams.clear();
    const lib = this.globalTeamsProvider() || {};
    for (const [name, raw] of Object.entries(lib)) {
      if (raw === undefined) continue;
      const normalized = this.normalizeTeam(name, raw);
      if (normalized) this.teams.set(name, normalized);
    }
  }

  private normalizeTeam(name: string, raw: TeamConfigRaw): TeamConfig | null {
    let members: string[];
    let dispatch: TeamDispatchMode = 'sequential';
    let roundtable: Partial<RoundtableSettings> | undefined;
    let graph: TeamGraph | undefined;

    if (Array.isArray(raw)) {
      members = raw;
    } else if (raw && typeof raw === 'object' && Array.isArray(raw.members)) {
      members = raw.members;
      const resolved = normalizeDispatchMode(raw.dispatch);
      if (resolved) {
        dispatch = resolved;
      } else if (raw.dispatch !== undefined) {
        this.logger.warn(`[Workspace] Team "${name}" has invalid dispatch="${raw.dispatch}" — defaulting to "sequential"`);
      }
      roundtable = raw.roundtable;
      graph = raw.graph;
    } else {
      this.logger.error(`[Workspace] Team "${name}" has invalid shape — skipping`);
      return null;
    }

    const unknown = members.filter(m => !this.botManager.hasBot(m));
    if (unknown.length > 0) {
      this.logger.error(`[Workspace] Team "${name}" references unknown bots: ${unknown.join(', ')} — skipping`);
      return null;
    }

    const result: TeamConfig = { members, dispatch };
    if (dispatch === 'roundtable') {
      const raw = (roundtable ?? {}) as Partial<RoundtableSettings> & { managerPollMs?: number };
      // Back-compat: old `managerPollMs` key maps onto `advisorPollMs`.
      if (raw.managerPollMs !== undefined && raw.advisorPollMs === undefined) {
        raw.advisorPollMs = raw.managerPollMs;
      }
      delete raw.managerPollMs;
      result.roundtable = { ...DEFAULT_ROUNDTABLE_SETTINGS, ...raw };
    }
    if (dispatch === 'sequential' && graph) {
      const problems = validateGraph(graph, members);
      if (problems.length === 0) {
        result.graph = graph;
      } else {
        this.logger.warn(`[Workspace] Team "${name}" has an invalid flow graph — running linearly. Problems: ${problems.join('; ')}`);
      }
    }
    return result;
  }

  async switchWorkspace(workspaceId: string): Promise<boolean> {
    if (!workspaceId || !workspaceId.trim()) return false;
    const workspacePath = path.join(this.workspacesDir, workspaceId);
    if (!fs.existsSync(workspacePath) || !fs.statSync(workspacePath).isDirectory()) return false;
    this.currentWorkspace = workspaceId;
    await this.load();
    return true;
  }

  async findOrCreateByDir(dir: string): Promise<string> {
    const workspaces = this.listWorkspaces();
    for (const ws of workspaces) {
      const configPath = path.join(this.workspacesDir, ws, 'workspace.json');
      if (fs.existsSync(configPath)) {
        const data = JSON.parse(fs.readFileSync(configPath, 'utf-8'));
        if (data.workingDir === dir) {
          await this.switchWorkspace(ws);
          return ws;
        }
      }
    }

    let name = path.basename(dir).replace(/[^a-zA-Z0-9-_]/g, '-');
    // Case-insensitive collision check: workspace dirs live on a
    // case-insensitive filesystem on macOS.
    const taken = (n: string) => workspaces.some(ws => ws.toLowerCase() === n.toLowerCase());
    if (taken(name)) {
      let i = 2;
      while (taken(`${name}-${i}`)) i++;
      name = `${name}-${i}`;
    }

    const workspacePath = path.join(this.workspacesDir, name);
    fs.mkdirSync(workspacePath, { recursive: true });

    const config: WorkspaceJson = { workingDir: dir, createdAt: new Date().toISOString() };
    fs.writeFileSync(path.join(workspacePath, 'workspace.json'), JSON.stringify(config, null, 2));

    this.logger.info(`[Workspace] Created new workspace: ${name} -> ${dir}`);
    await this.switchWorkspace(name);
    return name;
  }

  getLogsDir(): string { return path.join(this.getWorkspacePath(), 'logs'); }
  getLogPath(): string { return path.join(this.getLogsDir(), 'app.log'); }
  getErrorLogPath(): string { return path.join(this.getLogsDir(), 'error.log'); }

  getWorkingDir(): string { return this.config?.workingDir || process.cwd(); }
  getCurrentWorkspace(): string { return this.currentWorkspace; }
  getWorkspacesRoot(): string { return this.workspacesDir; }
  getBotManager(): BotManager { return this.botManager; }
  getSkillStore(): SkillStore { return this.skillStore; }

  /** SkillStore for a NAMED workspace — skills are per-workspace state, so
   *  callers acting on behalf of a chat must use the chat's workspace, not
   *  whichever workspace happens to be loaded. Returns the live store when the
   *  name matches the active workspace; otherwise lazily loads and caches one
   *  shared instance per name. Throws if the workspace does not exist. */
  async getSkillStoreFor(workspaceName: string): Promise<SkillStore> {
    if (!workspaceName || workspaceName === this.skillStoreWorkspace) return this.skillStore;
    let store = this.extraSkillStores.get(workspaceName);
    if (!store) {
      const dir = path.join(this.workspacesDir, workspaceName);
      if (!fs.existsSync(dir) || !fs.statSync(dir).isDirectory()) {
        throw new Error(`Workspace "${workspaceName}" does not exist`);
      }
      store = new SkillStore(dir, this.logger);
      await store.load();
      this.extraSkillStores.set(workspaceName, store);
    }
    return store;
  }

  private globalSkillStore?: Promise<SkillStore>;

  /** Ledger of global playbooks, which belong to no workspace. Kept under
   *  `~/.codey/skills-ledger`, never inside `~/.codey/skills`, where every
   *  directory is read as a skill. */
  getGlobalSkillStore(): Promise<SkillStore> {
    this.globalSkillStore ??= (async () => {
      const store = new SkillStore(path.join(codeyHome(), 'skills-ledger'), this.logger);
      await store.load();
      return store;
    })();
    return this.globalSkillStore;
  }

  /** The home directory whose `.codey/skills` holds global playbook skills. */
  getGlobalSkillsRoot(): string {
    return os.homedir();
  }

  /** Every workspace's SkillStore, keyed by workspace name. Skills are stored
   *  per-workspace but the Mac app's Playbooks tab is a global view, so it has
   *  to aggregate rather than read whichever store happens to be active. Loads
   *  each store lazily through `getSkillStoreFor`, so repeat calls are cheap. */
  async getAllSkillStores(): Promise<Array<{ workspace: string; store: SkillStore }>> {
    const out: Array<{ workspace: string; store: SkillStore }> = [];
    for (const name of this.listWorkspaces()) {
      try {
        out.push({ workspace: name, store: await this.getSkillStoreFor(name) });
      } catch (error) {
        // A single unreadable workspace must not blank the whole global view.
        this.logger.warn(`[Workspace] Skipping skills for "${name}": ${(error as Error).message}`);
      }
    }
    return out;
  }

  /** Working directory of a NAMED workspace. Falls back to the active one's
   *  when the name is empty or its `workspace.json` is missing/unreadable. */
  getWorkingDirFor(workspaceName: string): string {
    if (!workspaceName || workspaceName === this.currentWorkspace) return this.getWorkingDir();
    try {
      const configPath = path.join(this.workspacesDir, workspaceName, 'workspace.json');
      const data = JSON.parse(fs.readFileSync(configPath, 'utf-8')) as WorkspaceJson;
      if (data.workingDir) return data.workingDir;
    } catch { /* fall through to the active workspace */ }
    return this.getWorkingDir();
  }

  /**
   * Point a workspace at a different project folder, for when the user renamed
   * or moved it outside Codey. Agents are spawned with the folder as their
   * cwd, so a stale path fails every one of them before it starts. Refuses a
   * folder another workspace already owns: two workspaces sharing a checkout
   * would split its chats and project memory between them.
   */
  async setWorkspaceWorkingDir(name: string, dir: string): Promise<string> {
    const configPath = path.join(this.workspacesDir, name, 'workspace.json');
    if (!fs.existsSync(configPath)) throw new Error(`Workspace "${name}" does not exist`);
    const resolved = path.resolve(dir);
    if (!fs.existsSync(resolved) || !fs.statSync(resolved).isDirectory()) {
      throw new Error(`Not a directory: ${resolved}`);
    }
    for (const ws of this.listWorkspaces()) {
      if (ws === name) continue;
      try {
        const other = JSON.parse(fs.readFileSync(path.join(this.workspacesDir, ws, 'workspace.json'), 'utf-8')) as WorkspaceJson;
        if (other.workingDir && path.resolve(other.workingDir) === resolved) {
          throw new Error(`Folder is already used by workspace "${ws}"`);
        }
      } catch (err) {
        if ((err as Error).message.startsWith('Folder is already used')) throw err;
      }
    }
    const data = JSON.parse(fs.readFileSync(configPath, 'utf-8')) as WorkspaceJson;
    data.workingDir = resolved;
    fs.writeFileSync(configPath, JSON.stringify(data, null, 2));
    if (this.currentWorkspace === name && this.config) this.config.workingDir = resolved;
    this.logger.info(`[Workspace] ${name} now points at ${resolved}`);
    return resolved;
  }

  async renameWorkspace(oldName: string, newName: string): Promise<void> {
    if (oldName === 'default') {
      throw new Error('The "default" workspace is protected and cannot be renamed.');
    }
    const trimmed = newName.trim();
    if (!trimmed) throw new Error('New workspace name is required');
    if (!/^[A-Za-z0-9._-]+$/.test(trimmed)) {
      throw new Error('Workspace name may only contain letters, numbers, dot, underscore and hyphen');
    }
    if (trimmed === oldName) return;
    const src = path.join(this.workspacesDir, oldName);
    const dst = path.join(this.workspacesDir, trimmed);
    if (!fs.existsSync(src)) throw new Error(`Workspace "${oldName}" does not exist`);
    if (fs.existsSync(dst)) throw new Error(`Workspace "${trimmed}" already exists`);
    const root = path.resolve(this.workspacesDir);
    if (!path.resolve(src).startsWith(root + path.sep) ||
        !path.resolve(dst).startsWith(root + path.sep)) {
      throw new Error('Refusing to rename outside of workspaces root');
    }
    if (this.currentWorkspace === oldName) {
      // Drain pending debounced writes BEFORE the directory moves — the old
      // stores' paths point at src, so a late flush would recreate a ghost
      // directory there.
      try { await this.skillStore.flush(); } catch { /* best-effort */ }
    }
    // Same for a cached non-active store bound to the old name.
    const extraOld = this.extraSkillStores.get(oldName);
    if (extraOld) {
      try { await extraOld.flush(); } catch { /* best-effort */ }
      this.extraSkillStores.delete(oldName);
    }
    await fs.promises.rename(src, dst);
    this.logger.info(`[Workspace] Renamed workspace: ${oldName} -> ${trimmed}`);
    if (this.currentWorkspace === oldName) {
      this.currentWorkspace = trimmed;
      this.skillStore = new SkillStore(this.getWorkspacePath(), this.logger);
      await this.skillStore.load();
      this.skillStoreWorkspace = trimmed;
    }
  }

  async deleteWorkspace(name: string): Promise<void> {
    if (name === 'default') {
      throw new Error('The "default" workspace is protected and cannot be deleted.');
    }
    const target = path.join(this.workspacesDir, name);
    if (!fs.existsSync(target)) {
      throw new Error(`Workspace "${name}" does not exist`);
    }
    const resolved = path.resolve(target);
    const root = path.resolve(this.workspacesDir);
    if (!resolved.startsWith(root + path.sep)) {
      throw new Error(`Refusing to delete workspace outside of workspaces root`);
    }
    const wasActive = name === this.currentWorkspace;
    await fs.promises.rm(resolved, { recursive: true, force: true });
    this.logger.info(`[Workspace] Deleted workspace: ${name}`);

    // Drop any cached SkillStore for the deleted workspace so a late debounced
    // write can't recreate the directory; forget the active store's binding too.
    this.extraSkillStores.delete(name);
    if (this.skillStoreWorkspace === name) this.skillStoreWorkspace = '';

    if (wasActive) {
      this.currentWorkspace = '';
      this.config = null;
      this.teams.clear();
      const remaining = this.listWorkspaces();
      if (remaining.length > 0) {
        await this.switchWorkspace(remaining[0]);
      }
    }
  }

  listWorkspaces(): string[] {
    if (!fs.existsSync(this.workspacesDir)) return [];
    return fs.readdirSync(this.workspacesDir).filter(d => {
      const dir = path.join(this.workspacesDir, d);
      if (!fs.statSync(dir).isDirectory()) return false;
      // Only directories with a workspace.json count as workspaces; this
      // filters out stray dirs (logs/, memory/) that may have leaked into
      // the workspaces root.
      return fs.existsSync(path.join(dir, 'workspace.json'));
    }).map(name => {
      const dir = path.join(this.workspacesDir, name);
      const configPath = path.join(dir, 'workspace.json');
      let addedAt = 0;
      try {
        const config = JSON.parse(fs.readFileSync(configPath, 'utf-8')) as WorkspaceJson;
        const parsed = config.createdAt ? Date.parse(config.createdAt) : NaN;
        if (Number.isFinite(parsed)) addedAt = parsed;
      } catch { /* keep the filesystem fallback below */ }
      // Existing workspaces predate createdAt. Directory birth time is the
      // closest durable equivalent to the date they were added.
      if (!addedAt) {
        const stat = fs.statSync(dir);
        addedAt = stat.birthtimeMs || stat.ctimeMs;
      }
      return { name, addedAt };
    }).sort((a, b) => b.addedAt - a.addedAt || a.name.localeCompare(b.name))
      .map(({ name }) => name);
  }

  getTeam(name: string): TeamConfig | undefined {
    // Read from the library each time: it can be edited in Settings at any
    // moment, and a cached copy would run a team the old way until a restart.
    const lib = this.globalTeamsProvider() || {};
    const key = Object.keys(lib).find(k => k.toLowerCase() === name.toLowerCase());
    return key ? this.normalizeTeam(key, lib[key]) ?? undefined : undefined;
  }

  getTeamNames(): string[] {
    this.resolveTeamsFromGlobal();
    return Array.from(this.teams.keys());
  }

  listTeams(): string {
    this.resolveTeamsFromGlobal();
    if (this.teams.size === 0) return 'No teams defined yet.';
    return Array.from(this.teams.entries())
      .map(([name, t]) => {
        const mode = t.dispatch === 'auto' ? ' [auto]' : '';
        return `• **${name}**${mode} → ${t.members.join(' → ')}`;
      })
      .join('\n');
  }
}
