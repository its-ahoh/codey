// packages/gateway/src/automations/scheduler.test.ts
import { describe, it, expect, beforeEach, vi } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import type { Automation } from '@codey/core';
import { AgentCronScheduler, DAEMON_STALE_MS, slotCron } from './scheduler';

// 2026-07-02T09:00:00 Asia/Shanghai
const SH_9AM = Date.UTC(2026, 6, 2, 1, 0, 0);

let dir: string;

const automation = (id: string, over: Partial<Automation> = {}): Automation => ({
  id, name: id, enabled: true,
  target: { kind: 'prompt', workspaceName: 'w' },
  brief: 'do it', params: {}, report: { notify: 'none' },
  schedule: { slots: [{ hour: 9, minute: 0 }], tz: 'Asia/Shanghai' },
  createdAt: 1, updatedAt: 1,
  ...over,
});

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'scheduler-'));
});

describe('slotCron', () => {
  it('turns a slot into a cron expression', () => {
    expect(slotCron({ hour: 9, minute: 5 })).toBe('5 9 * * *');
    expect(slotCron({ hour: 0, minute: 0, daysOfWeek: [] })).toBe('0 0 * * *');
    expect(slotCron({ hour: 18, minute: 30, daysOfWeek: [5, 1, 5] })).toBe('30 18 * * 1,5');
  });
});

describe('AgentCronScheduler', () => {
  it('returns a due slot once, with the time it was due', async () => {
    const s = new AgentCronScheduler(dir, 'daemon');
    s.sync([automation('a')], [], SH_9AM - 60_000);
    expect(await s.due(SH_9AM - 60_000)).toEqual([]);
    expect(await s.due(SH_9AM + 20_000)).toEqual([{ kind: 'run', automationId: 'a', dueAt: SH_9AM }]);
    expect(await s.due(SH_9AM + 50_000)).toEqual([]);
    s.close();
  });

  it('keeps its timers across a restart without adding them twice', async () => {
    const first = new AgentCronScheduler(dir, 'daemon');
    first.sync([automation('a')], [], SH_9AM - 3600_000);
    first.close();
    const second = new AgentCronScheduler(dir, 'daemon');
    second.sync([automation('a')], [], SH_9AM - 1800_000);
    expect(await second.due(SH_9AM)).toEqual([{ kind: 'run', automationId: 'a', dueAt: SH_9AM }]);
    second.close();
  });

  it('takes the write lock only when the timers have to change', () => {
    const s = new AgentCronScheduler(dir, 'daemon');
    s.sync([automation('a')], [], SH_9AM - 3600_000);
    const tx = vi.spyOn((s as any).store, 'tx');
    s.sync([automation('a')], [], SH_9AM - 3000_000);
    s.sync([automation('a')], [], SH_9AM - 2000_000);
    expect(tx).not.toHaveBeenCalled();
    s.sync([automation('a'), automation('b')], [], SH_9AM - 1000_000);
    expect(tx).toHaveBeenCalledTimes(1);
    s.sync([automation('b')], [], SH_9AM - 500_000);
    expect(tx).toHaveBeenCalledTimes(2);
    s.close();
  });

  it('returns a parked run when its answer window closes, and not if it was answered first', async () => {
    const s = new AgentCronScheduler(dir, 'daemon');
    const parked = [
      { automationId: 'a', runId: 'r1', expiresAt: SH_9AM },
      { automationId: 'b', runId: 'r2', expiresAt: SH_9AM },
    ];
    s.sync([], parked, SH_9AM - 3600_000);
    s.sync([], parked.slice(0, 1), SH_9AM - 1800_000); // b was answered
    expect(await s.due(SH_9AM)).toEqual([{ kind: 'expire', automationId: 'a', runId: 'r1' }]);
    s.close();
  });

  it('skips an automation with a bad schedule and keeps the rest', async () => {
    const logs: string[] = [];
    const s = new AgentCronScheduler(dir, 'daemon', msg => logs.push(msg));
    s.sync([
      automation('bad-zone', { schedule: { slots: [{ hour: 9, minute: 0 }], tz: 'Beijing' } }),
      automation('bad-hour', { schedule: { slots: [{ hour: 99, minute: 0 }], tz: 'Asia/Shanghai' } }),
      automation('good'),
    ], [], SH_9AM);
    expect(await s.due(SH_9AM)).toEqual([{ kind: 'run', automationId: 'good', dueAt: SH_9AM }]);
    expect(logs).toHaveLength(2);
    s.close();
  });
});

describe('AgentCronScheduler store opening', () => {
  it('does not throw at construction when the store cannot be opened, and opens it on a later try', async () => {
    // A plain file where the store directory should be: opening fails.
    const blocked = path.join(dir, 'blocked');
    fs.writeFileSync(blocked, '');
    const s = new AgentCronScheduler(blocked, 'daemon');
    expect(() => s.sync([automation('a')], [], SH_9AM - 60_000)).toThrow();

    // The blocker goes away (say, the other gateway finished upgrading it).
    fs.rmSync(blocked);
    s.sync([automation('a')], [], SH_9AM - 60_000);
    expect(await s.due(SH_9AM)).toEqual([{ kind: 'run', automationId: 'a', dueAt: SH_9AM }]);
    s.close();
  });

  it('refuses to reopen after close, so a late tick cannot bring back the daemon heartbeat', async () => {
    const daemon = new AgentCronScheduler(dir, 'daemon');
    await daemon.due(SH_9AM - 60_000); // heartbeat
    daemon.close();
    // Without the guard this would reopen the store and beat again at 9:00.
    await expect(daemon.due(SH_9AM)).rejects.toThrow(/closed/);

    // So the embedded gateway takes the 9:00 slot at once, not 90s later.
    const embedded = new AgentCronScheduler(dir, 'embedded');
    embedded.sync([automation('a')], [], SH_9AM - 60_000);
    expect(await embedded.due(SH_9AM + 20_000)).toEqual([{ kind: 'run', automationId: 'a', dueAt: SH_9AM }]);
    embedded.close();
  });

  it('closes cleanly when it was never opened', () => {
    expect(() => new AgentCronScheduler(path.join(dir, 'never'), 'daemon').close()).not.toThrow();
    expect(fs.existsSync(path.join(dir, 'never'))).toBe(false);
  });

  it('yields to a daemon whose heartbeat is close to now, not to one far in the future', async () => {
    const daemon = new AgentCronScheduler(dir, 'daemon');
    // The daemon beat with a clock that was later set back by an hour, then died.
    expect(await daemon.due(SH_9AM + 3600_000)).toEqual([]);
    const app = new AgentCronScheduler(dir, 'embedded');
    app.sync([automation('a')], [], SH_9AM - 60_000);
    expect(await app.due(SH_9AM + 20_000)).toEqual([]); // one more tick for a heartbeat that looks dead
    expect(await app.due(SH_9AM + 50_000)).toEqual([{ kind: 'run', automationId: 'a', dueAt: SH_9AM }]);
    app.close();
  });

  it('takes over at once when there never was a daemon', async () => {
    const app = new AgentCronScheduler(dir, 'embedded');
    app.sync([automation('a')], [], SH_9AM - 60_000);
    expect(await app.due(SH_9AM + 20_000)).toEqual([{ kind: 'run', automationId: 'a', dueAt: SH_9AM }]);
    app.close();
  });
});

describe('a daemon and a Mac app of different Codey versions', () => {
  const lockOf = () => path.join(dir, 'automation-scheduler.lock');
  const writeLock = (role: string, heartbeatAt: number) =>
    fs.writeFileSync(lockOf(), JSON.stringify({ pid: 1, role, heartbeatAt }));

  it('the app leaves due work to an older daemon that only keeps the lock file', async () => {
    const app = new AgentCronScheduler(path.join(dir, 'agent-cron'), 'embedded', undefined, lockOf());
    const FIVE_PAST = SH_9AM + 5 * 60_000;
    app.sync([
      automation('a'),
      automation('b', { schedule: { slots: [{ hour: 9, minute: 5 }], tz: 'Asia/Shanghai' } }),
    ], [], SH_9AM - 60_000);
    writeLock('daemon', SH_9AM);
    expect(await app.due(SH_9AM + 20_000)).toEqual([]); // the old daemon runs 09:00 itself
    // The old daemon is gone: its lock went stale. One more tick, then the app
    // takes over. The 09:00 slot the old daemon handled does not come back.
    expect(await app.due(FIVE_PAST + 10_000)).toEqual([]);
    expect(await app.due(FIVE_PAST + 40_000)).toEqual([{ kind: 'run', automationId: 'b', dueAt: FIVE_PAST }]);
    app.close();
  });

  it('the app does not yield to a lock held by an app, or to a damaged lock', async () => {
    const app = new AgentCronScheduler(path.join(dir, 'agent-cron'), 'embedded', undefined, lockOf());
    app.sync([automation('a'), automation('b', { schedule: { slots: [{ hour: 9, minute: 1 }], tz: 'Asia/Shanghai' } })], [], SH_9AM - 60_000);
    writeLock('embedded', SH_9AM);
    expect(await app.due(SH_9AM + 20_000)).toEqual([{ kind: 'run', automationId: 'a', dueAt: SH_9AM }]);
    fs.writeFileSync(lockOf(), '{not json');
    expect(await app.due(SH_9AM + 80_000)).toEqual([{ kind: 'run', automationId: 'b', dueAt: SH_9AM + 60_000 }]);
    app.close();
  });

  it('the daemon keeps the lock file so an older app stands down, and removes it on close', async () => {
    writeLock('embedded', SH_9AM - 1000); // an older app holds it
    const daemon = new AgentCronScheduler(path.join(dir, 'agent-cron'), 'daemon', undefined, lockOf());
    await daemon.due(SH_9AM);
    expect(JSON.parse(fs.readFileSync(lockOf(), 'utf8'))).toEqual({ pid: process.pid, role: 'daemon', heartbeatAt: SH_9AM });
    daemon.close();
    expect(fs.existsSync(lockOf())).toBe(false);
  });
});
