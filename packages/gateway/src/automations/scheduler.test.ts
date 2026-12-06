// packages/gateway/src/automations/scheduler.test.ts
import { describe, it, expect, beforeEach, vi } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import type { Automation } from '@codey/core';
import { AgentCronScheduler, slotCron } from './scheduler';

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
    const s = new AgentCronScheduler(dir);
    s.sync([automation('a')], [], SH_9AM - 60_000);
    expect(await s.due(SH_9AM - 60_000)).toEqual([]);
    expect(await s.due(SH_9AM + 20_000)).toEqual([{ kind: 'run', automationId: 'a', dueAt: SH_9AM }]);
    expect(await s.due(SH_9AM + 50_000)).toEqual([]);
    s.close();
  });

  it('keeps its timers across a restart without adding them twice', async () => {
    const first = new AgentCronScheduler(dir);
    first.sync([automation('a')], [], SH_9AM - 3600_000);
    first.close();
    const second = new AgentCronScheduler(dir);
    second.sync([automation('a')], [], SH_9AM - 1800_000);
    expect(await second.due(SH_9AM)).toEqual([{ kind: 'run', automationId: 'a', dueAt: SH_9AM }]);
    second.close();
  });

  it('takes the write lock only when the timers have to change', () => {
    const s = new AgentCronScheduler(dir);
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
    const s = new AgentCronScheduler(dir);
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
    const s = new AgentCronScheduler(dir, msg => logs.push(msg));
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
    const s = new AgentCronScheduler(blocked);
    expect(() => s.sync([automation('a')], [], SH_9AM - 60_000)).toThrow();

    // The blocker goes away.
    fs.rmSync(blocked);
    s.sync([automation('a')], [], SH_9AM - 60_000);
    expect(await s.due(SH_9AM)).toEqual([{ kind: 'run', automationId: 'a', dueAt: SH_9AM }]);
    s.close();
  });

  it('refuses to reopen after close, so a tick still in flight at shutdown fails', async () => {
    const s = new AgentCronScheduler(dir);
    await s.due(SH_9AM - 60_000);
    s.close();
    await expect(s.due(SH_9AM)).rejects.toThrow(/closed/);
  });

  it('closes cleanly when it was never opened', () => {
    expect(() => new AgentCronScheduler(path.join(dir, 'never')).close()).not.toThrow();
    expect(fs.existsSync(path.join(dir, 'never'))).toBe(false);
  });
});
