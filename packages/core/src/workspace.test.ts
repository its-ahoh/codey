import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { WorkspaceManager, normalizeDispatchMode } from './workspace';
import { BotManager } from './bots';

function seedBots(botsDir: string, names: string[]) {
  for (const n of names) {
    fs.mkdirSync(path.join(botsDir, n), { recursive: true });
    fs.writeFileSync(
      path.join(botsDir, n, 'personality.md'),
      `# ${n}\n## Role\n${n}\n## Soul\n.\n## Instructions\n.\n`,
    );
    fs.writeFileSync(
      path.join(botsDir, n, 'config.json'),
      JSON.stringify({ codingAgent: 'claude-code', model: 'm', tools: [] }),
    );
  }
}

describe('normalizeDispatchMode', () => {
  it('passes current names through', () => {
    expect(normalizeDispatchMode('sequential')).toBe('sequential');
    expect(normalizeDispatchMode('auto')).toBe('auto');
    expect(normalizeDispatchMode('roundtable')).toBe('roundtable');
  });

  it('rejects anything else, including the pre-rename names', () => {
    expect(normalizeDispatchMode('nope')).toBeUndefined();
    expect(normalizeDispatchMode('all')).toBeUndefined();
    expect(normalizeDispatchMode('parallel')).toBeUndefined();
    expect(normalizeDispatchMode(undefined)).toBeUndefined();
  });
});

describe('WorkspaceManager parallel team config', () => {
  it('normalizes dispatch: "roundtable" with default parallel settings', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ws-parallel-'));
    const wsDir = path.join(root, 'workspaces');
    const botsDir = path.join(root, 'bots');
    fs.mkdirSync(path.join(wsDir, 'demo'), { recursive: true });
    seedBots(botsDir, ['a', 'b']);
    fs.writeFileSync(
      path.join(wsDir, 'demo', 'workspace.json'),
      JSON.stringify({ workingDir: root, teams: ['rt'] }),
    );

    const bots = new BotManager(botsDir);
    await bots.loadBots();
    const ws = new WorkspaceManager(bots, wsDir, undefined, () => ({
      rt: { members: ['a', 'b'], dispatch: 'roundtable' },
    }));
    await ws.switchWorkspace('demo');

    const team = ws.getTeam('rt');
    expect(team).toBeTruthy();
    expect(team!.dispatch).toBe('roundtable');
    expect(team!.roundtable).toEqual({
      maxDurationMs: 600_000,
      idleTimeoutMs: 60_000,
      advisorPollMs: 30_000,
    });
  });

  it('reads a team from the library as it is now, not as it was at load', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ws-live-team-'));
    const botsDir = path.join(root, 'bots');
    seedBots(botsDir, ['a', 'b']);
    const bots = new BotManager(botsDir);
    await bots.loadBots();
    let dispatch: 'roundtable' | 'auto' = 'roundtable';
    const ws = new WorkspaceManager(bots, path.join(root, 'workspaces'), undefined, () => ({ Duo: { members: ['a', 'b'], dispatch } }));
    expect(ws.getTeam('duo')!.dispatch).toBe('roundtable');
    dispatch = 'auto';
    expect(ws.getTeam('duo')!.dispatch).toBe('auto');
    expect(ws.getTeamNames()).toEqual(['Duo']);
    expect(ws.getTeam('gone')).toBeUndefined();
  });

  it('preserves explicit parallel settings', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ws-parallel-'));
    const wsDir = path.join(root, 'workspaces');
    const botsDir = path.join(root, 'bots');
    fs.mkdirSync(path.join(wsDir, 'demo'), { recursive: true });
    seedBots(botsDir, ['a']);
    fs.writeFileSync(
      path.join(wsDir, 'demo', 'workspace.json'),
      JSON.stringify({ workingDir: root, teams: ['rt'] }),
    );

    const bots = new BotManager(botsDir);
    await bots.loadBots();
    const ws = new WorkspaceManager(bots, wsDir, undefined, () => ({
      rt: {
        members: ['a'],
        dispatch: 'roundtable',
        roundtable: { maxDurationMs: 1000, idleTimeoutMs: 200, advisorPollMs: 100 },
      },
    }));
    await ws.switchWorkspace('demo');

    expect(ws.getTeam('rt')!.roundtable).toEqual({
      maxDurationMs: 1000,
      idleTimeoutMs: 200,
      advisorPollMs: 100,
    });
  });

  it('falls back to "sequential" for unknown dispatch values', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ws-parallel-'));
    const wsDir = path.join(root, 'workspaces');
    const botsDir = path.join(root, 'bots');
    fs.mkdirSync(path.join(wsDir, 'demo'), { recursive: true });
    seedBots(botsDir, ['a']);
    fs.writeFileSync(
      path.join(wsDir, 'demo', 'workspace.json'),
      JSON.stringify({ workingDir: root, teams: ['rt'] }),
    );

    const bots = new BotManager(botsDir);
    await bots.loadBots();
    const ws = new WorkspaceManager(bots, wsDir, undefined, () => ({
      rt: { members: ['a'], dispatch: 'nope' as unknown as 'sequential' },
    }));
    await ws.switchWorkspace('demo');

    expect(ws.getTeam('rt')!.dispatch).toBe('sequential');
    expect(ws.getTeam('rt')!.roundtable).toBeUndefined();
  });
});

// Access the private normalizeTeam via a tiny subclass for unit testing.
class TestWM extends WorkspaceManager {
  norm(name: string, raw: any) { return (this as any).normalizeTeam(name, raw); }
}

function makeWM(): TestWM {
  const bots = new BotManager('/tmp/nonexistent-bots');
  // Pretend "coder" exists.
  (bots as any).bots = new Map([['coder', { name: 'coder', personality: {}, config: {} }]]);
  return new TestWM(bots, '/tmp/ws');
}

describe('WorkspaceManager workspace ordering', () => {
  it('lists workspaces by date added, newest first', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ws-order-'));
    const wsDir = path.join(root, 'workspaces');
    fs.mkdirSync(path.join(wsDir, 'older'), { recursive: true });
    fs.mkdirSync(path.join(wsDir, 'newer'), { recursive: true });
    fs.writeFileSync(
      path.join(wsDir, 'older', 'workspace.json'),
      JSON.stringify({ workingDir: root, createdAt: '2026-01-01T00:00:00.000Z' }),
    );
    fs.writeFileSync(
      path.join(wsDir, 'newer', 'workspace.json'),
      JSON.stringify({ workingDir: root, createdAt: '2026-02-01T00:00:00.000Z' }),
    );

    const manager = new WorkspaceManager(new BotManager(path.join(root, 'bots')), wsDir);
    expect(manager.listWorkspaces()).toEqual(['newer', 'older']);
    fs.rmSync(root, { recursive: true, force: true });
  });
});

describe('WorkspaceManager.setWorkspaceWorkingDir', () => {
  let root: string;
  let wsDir: string;
  let manager: WorkspaceManager;
  const write = (name: string, workingDir: string) => {
    fs.mkdirSync(path.join(wsDir, name), { recursive: true });
    fs.writeFileSync(path.join(wsDir, name, 'workspace.json'), JSON.stringify({ workingDir, createdAt: '2026-01-01T00:00:00.000Z' }));
  };
  const read = (name: string) => JSON.parse(fs.readFileSync(path.join(wsDir, name, 'workspace.json'), 'utf-8'));

  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'ws-folder-'));
    wsDir = path.join(root, 'workspaces');
    manager = new WorkspaceManager(new BotManager(path.join(root, 'bots')), wsDir);
  });
  afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

  it('repoints a workspace whose folder was renamed and keeps its other fields', async () => {
    const renamed = path.join(root, 'cronAgent');
    fs.mkdirSync(renamed);
    write('proj', path.join(root, 'agent-cron'));
    await manager.setWorkspaceWorkingDir('proj', renamed);
    expect(read('proj')).toEqual({ workingDir: renamed, createdAt: '2026-01-01T00:00:00.000Z' });
  });

  it('updates the active workspace in memory too', async () => {
    const renamed = path.join(root, 'new');
    fs.mkdirSync(renamed);
    write('proj', path.join(root, 'old'));
    await manager.switchWorkspace('proj');
    await manager.setWorkspaceWorkingDir('proj', renamed);
    expect(manager.getWorkingDir()).toBe(renamed);
  });

  it('refuses a folder that does not exist', async () => {
    write('proj', root);
    await expect(manager.setWorkspaceWorkingDir('proj', path.join(root, 'nope'))).rejects.toThrow(/Not a directory/);
    expect(read('proj').workingDir).toBe(root);
  });

  it('refuses a folder another workspace already uses', async () => {
    const shared = path.join(root, 'shared');
    fs.mkdirSync(shared);
    write('proj', path.join(root, 'gone'));
    write('other', shared);
    await expect(manager.setWorkspaceWorkingDir('proj', shared)).rejects.toThrow(/already used by workspace "other"/);
  });

  it('refuses an unknown workspace', async () => {
    await expect(manager.setWorkspaceWorkingDir('ghost', root)).rejects.toThrow(/does not exist/);
  });
});

const validGraph = {
  entry: 'start',
  maxHops: 5,
  nodes: [
    { id: 'start', type: 'start', x: 0, y: 0 },
    { id: 'n_coder', type: 'bot', bot: 'coder', x: 1, y: 0 },
    { id: 'end', type: 'end', x: 2, y: 0 },
  ],
  edges: [
    { id: 'e1', from: 'start', to: 'n_coder' },
    { id: 'e2', from: 'n_coder', to: 'end', isDefault: true },
  ],
};

describe('WorkspaceManager SkillStore', () => {
  let root: string;
  let wsDir: string;
  let manager: WorkspaceManager;

  const seededSkill = {
    name: 'weekly-digest',
    description: 'Generate weekly summary',
    whenToUse: 'user asks for weekly report',
    steps: '1. gather\n2. format',
    version: 1,
    history: [],
    useCount: 0,
    lastUsedAt: Date.now(),
    successSignals: { cleanRuns: 0, corrections: 0 },
    sourceRunIds: [],
    createdAt: Date.now(),
    archived: false,
  };

  function seedWorkspace(name: string, withSkill: boolean) {
    const dir = path.join(wsDir, name);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'workspace.json'), JSON.stringify({ workingDir: root }));
    if (withSkill) {
      const skillsDir = path.join(dir, 'skills');
      fs.mkdirSync(skillsDir, { recursive: true });
      fs.writeFileSync(
        path.join(skillsDir, 'index.json'),
        JSON.stringify({ version: 1, entries: [seededSkill], rejected: [] }),
      );
    }
  }

  beforeEach(async () => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'ws-skill-'));
    wsDir = path.join(root, 'workspaces');
    seedWorkspace('proj', true);
    seedWorkspace('other', false);
    const bots = new BotManager(path.join(root, 'bots'));
    manager = new WorkspaceManager(bots, wsDir);
    await manager.switchWorkspace('proj');
  });

  afterEach(() => {
    fs.rmSync(root, { recursive: true, force: true });
  });

  it('hydrates skills from disk on workspace load', () => {
    const active = manager.getSkillStore().getActive();
    expect(active.length).toBe(1);
    expect(active[0].name).toBe('weekly-digest');
  });

  it('keeps hydrated skills after renaming the active workspace', async () => {
    await manager.renameWorkspace('proj', 'proj-renamed');
    expect(manager.getCurrentWorkspace()).toBe('proj-renamed');
    const active = manager.getSkillStore().getActive();
    expect(active.length).toBe(1);
    expect(active[0].name).toBe('weekly-digest');
    // Regression: with an unloaded post-rename store, the first flush would
    // clobber the renamed workspace's skills/index.json with an empty index.
    await manager.getSkillStore().flush();
    const raw = JSON.parse(fs.readFileSync(
      path.join(wsDir, 'proj-renamed', 'skills', 'index.json'), 'utf-8'));
    expect(raw.entries.length).toBe(1);
  });

  it('returns a different SkillStore after switching workspaces', async () => {
    const before = manager.getSkillStore();
    await manager.switchWorkspace('other');
    const after = manager.getSkillStore();
    expect(after).not.toBe(before);
    expect(after.getActive()).toEqual([]);
  });

  it('getSkillStoreFor resolves the named workspace, not the active one', async () => {
    // Active workspace is 'proj' (has the seeded skill); ask for 'other'.
    const other = await manager.getSkillStoreFor('other');
    expect(other).not.toBe(manager.getSkillStore());
    expect(other.getActive()).toEqual([]);
    // Repeat calls share one instance (no write races over the same files).
    expect(await manager.getSkillStoreFor('other')).toBe(other);
    // The active workspace's name resolves to the live store.
    expect(await manager.getSkillStoreFor('proj')).toBe(manager.getSkillStore());
    expect((await manager.getSkillStoreFor('proj')).getActive()[0].name).toBe('weekly-digest');
  });

  it('getSkillStoreFor throws for a nonexistent workspace (no ghost dirs)', async () => {
    await expect(manager.getSkillStoreFor('nope')).rejects.toThrow('does not exist');
    expect(fs.existsSync(path.join(wsDir, 'nope'))).toBe(false);
  });

  it('switching to a workspace already loaded via getSkillStoreFor adopts the same store', async () => {
    const other = await manager.getSkillStoreFor('other');
    other.add({ name: 'made-before-switch', description: 'd', whenToUse: 'w', steps: 's' });
    await manager.switchWorkspace('other');
    expect(manager.getSkillStore()).toBe(other);
    expect(manager.getSkillStore().get('made-before-switch')).toBeDefined();
    // And the old active workspace's store is still reachable by name.
    const proj = await manager.getSkillStoreFor('proj');
    expect(proj.getActive()[0].name).toBe('weekly-digest');
  });

  it('getAllSkillStores covers every workspace, sharing the live active store', async () => {
    const all = await manager.getAllSkillStores();
    expect(all.map(e => e.workspace).sort()).toEqual(['other', 'proj']);
    const proj = all.find(e => e.workspace === 'proj')!;
    expect(proj.store).toBe(manager.getSkillStore());
    expect(proj.store.getActive()[0].name).toBe('weekly-digest');
    expect(all.find(e => e.workspace === 'other')!.store.getActive()).toEqual([]);
  });

  it('getWorkingDirFor reads the named workspace, falling back for unknown ones', () => {
    const otherDir = path.join(root, 'elsewhere');
    fs.writeFileSync(
      path.join(wsDir, 'other', 'workspace.json'),
      JSON.stringify({ workingDir: otherDir }),
    );
    expect(manager.getWorkingDirFor('other')).toBe(otherDir);
    expect(manager.getWorkingDirFor('proj')).toBe(root);
    // Unknown / empty names fall back to the active workspace rather than throw.
    expect(manager.getWorkingDirFor('nope')).toBe(manager.getWorkingDir());
    expect(manager.getWorkingDirFor('')).toBe(manager.getWorkingDir());
  });
});

describe('normalizeTeam graph', () => {
  it('keeps a valid graph on a sequential team', () => {
    const t = makeWM().norm('t', { members: ['coder'], dispatch: 'sequential', graph: validGraph });
    expect(t.graph).toBeDefined();
    expect(t.graph.entry).toBe('start');
  });

  it('drops an invalid graph and stays linear sequential', () => {
    const bad = { ...validGraph, entry: 'ghost' };
    const t = makeWM().norm('t', { members: ['coder'], dispatch: 'sequential', graph: bad });
    expect(t.graph).toBeUndefined();
    expect(t.dispatch).toBe('sequential');
  });

  it('ignores a graph on non-sequential dispatch', () => {
    const t = makeWM().norm('t', { members: ['coder'], dispatch: 'auto', graph: validGraph });
    expect(t.graph).toBeUndefined();
  });
});

it('does not create or migrate legacy memory during workspace lifecycle operations', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ws-no-memory-'));
  try {
    const workspaces = path.join(root, 'workspaces');
    for (const name of ['a', 'b']) {
      fs.mkdirSync(path.join(workspaces, name), { recursive: true });
      fs.writeFileSync(path.join(workspaces, name, 'workspace.json'), JSON.stringify({ workingDir: root }));
    }
    const manager = new WorkspaceManager(new BotManager(path.join(root, 'bots')), workspaces);
    await manager.switchWorkspace('a');
    expect(fs.existsSync(path.join(workspaces, 'a', 'memory.md'))).toBe(false);
    expect(fs.existsSync(path.join(workspaces, 'a', 'memory'))).toBe(false);
    fs.writeFileSync(path.join(workspaces, 'a', 'memory.md'), '# Existing\nLeave this unchanged');
    await manager.switchWorkspace('b');
    await manager.switchWorkspace('a');
    await manager.renameWorkspace('a', 'renamed');
    expect(fs.readFileSync(path.join(workspaces, 'renamed', 'memory.md'), 'utf8')).toBe('# Existing\nLeave this unchanged');
    expect(fs.existsSync(path.join(workspaces, 'renamed', 'memory'))).toBe(false);
    expect(fs.existsSync(path.join(workspaces, 'b', 'memory.md'))).toBe(false);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});
