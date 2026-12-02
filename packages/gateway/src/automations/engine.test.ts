// packages/gateway/src/automations/engine.test.ts
import { describe, it, expect, beforeEach, vi } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { AutomationEngine, LATE_GRACE_MS, OUTPUT_CAP, PARKED_TTL_MS, type EngineDeps } from './engine';
import { AutomationStore } from './store';
import { AgentCronScheduler, DAEMON_STALE_MS } from './scheduler';
import type { Automation, AutomationEvent } from '@codey/core';

// 2026-07-02T09:00:00 Asia/Shanghai
const SH_9AM = Date.UTC(2026, 6, 2, 1, 0, 0);

let dir: string;
let store: AutomationStore;
let events: AutomationEvent[];
let deps: EngineDeps;
let now: number;

const logs: string[] = [];
const scheduler = (role: 'daemon' | 'embedded' = 'daemon') =>
  new AgentCronScheduler(path.join(dir, 'agent-cron'), role, msg => logs.push(msg));

const makeEngine = (over: Partial<EngineDeps> = {}) =>
  new AutomationEngine({ ...deps, ...over });

/** tick() starts scheduled runs without awaiting them. */
const settle = () => new Promise(r => setTimeout(r, 0));

const seed = (over: Partial<Automation> = {}) =>
  store.create({
    name: 'a', enabled: true,
    target: { kind: 'prompt', workspaceName: 'w' },
    brief: 'do it', params: {}, report: { notify: 'none' as const },
    schedule: { slots: [{ hour: 9, minute: 0 }], tz: 'Asia/Shanghai' },
    ...over,
  }, 1);

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'engine-'));
  store = new AutomationStore(dir);
  events = [];
  logs.length = 0;
  now = SH_9AM;
  deps = {
    store,
    scheduler: scheduler(),
    runTarget: vi.fn(async () => ({ output: 'ok' })),
    resumeTarget: vi.fn(async () => ({ output: 'resumed ok' })),
    report: vi.fn(async () => undefined),
    onEvent: ev => events.push(ev),
    now: () => now,
    log: msg => logs.push(msg),
  };
});

describe('tick', () => {
  it('fires a due schedule once, records lastFiredAt and a success run', async () => {
    const a = seed();
    const engine = makeEngine();
    await engine.tick();
    now += 30_000;
    await engine.tick(); // same slot — must not double-fire
    expect(deps.runTarget).toHaveBeenCalledTimes(1);
    expect(store.get(a.id)!.lastFiredAt).toBe(SH_9AM);
    const runs = store.listRuns(a.id);
    expect(runs).toHaveLength(1);
    expect(runs[0]).toMatchObject({ status: 'success', trigger: 'schedule', output: 'ok' });
  });

  it('skips disabled and unscheduled automations', async () => {
    seed({ enabled: false });
    seed({ schedule: undefined });
    await makeEngine().tick();
    expect(deps.runTarget).not.toHaveBeenCalled();
  });

  it('one automation with an invalid tz does not starve the others', async () => {
    seed({ name: 'broken', schedule: { slots: [{ hour: 9, minute: 0 }], tz: 'Beijing' } }); // not a time zone name
    const good = seed({ name: 'good' });
    await makeEngine().tick();
    await settle();
    expect(deps.runTarget).toHaveBeenCalledTimes(1);
    expect(store.listRuns(good.id)).toHaveLength(1);
    expect(logs.some(l => l.includes('schedule eval failed for broken'))).toBe(true);
  });

  it('fires again at the next slot, in the schedule time zone', async () => {
    seed();
    const engine = makeEngine();
    await engine.tick();
    await settle();
    now += 23 * 3600_000; // 08:00 the next day in Shanghai
    await engine.tick();
    await settle();
    expect(deps.runTarget).toHaveBeenCalledTimes(1);
    now += 3600_000 + 20_000; // 09:00:20
    await engine.tick();
    await settle();
    expect(deps.runTarget).toHaveBeenCalledTimes(2);
  });

  it('honours days of the week and several slots', async () => {
    // SH_9AM is a Thursday (4) in Shanghai.
    seed({ name: 'not today', schedule: { slots: [{ hour: 9, minute: 0, daysOfWeek: [1, 5] }], tz: 'Asia/Shanghai' } });
    const two = seed({ name: 'two', schedule: { slots: [{ hour: 9, minute: 0, daysOfWeek: [4] }, { hour: 9, minute: 30 }], tz: 'Asia/Shanghai' } });
    const engine = makeEngine();
    await engine.tick();
    await settle();
    expect(deps.runTarget).toHaveBeenCalledTimes(1);
    now += 30 * 60_000;
    await engine.tick();
    await settle();
    expect(deps.runTarget).toHaveBeenCalledTimes(2);
    expect(store.listRuns(two.id)).toHaveLength(2);
  });

  it('drops a slot that came due while Codey was not running', async () => {
    const a = seed();
    await makeEngine({ scheduler: scheduler() }).tick(); // 09:00 fires; next slot is tomorrow 09:00
    await settle();
    now += 24 * 3600_000 + LATE_GRACE_MS + 60_000; // back up well after the next slot
    await makeEngine({ scheduler: scheduler() }).tick();
    await settle();
    expect(deps.runTarget).toHaveBeenCalledTimes(1);
    expect(logs.some(l => l.includes('missed its slot'))).toBe(true);
    now = SH_9AM + 48 * 3600_000 + 10_000; // the slot after that is on time
    await makeEngine({ scheduler: scheduler() }).tick();
    await settle();
    expect(deps.runTarget).toHaveBeenCalledTimes(2);
    expect(store.listRuns(a.id)).toHaveLength(2);
  });

  it('a late start does not mistake a second slot for a repeat of the first', async () => {
    const a = seed({ schedule: { slots: [{ hour: 9, minute: 0 }, { hour: 9, minute: 2 }], tz: 'Asia/Shanghai' } });
    const engine = makeEngine();
    now = SH_9AM - 3600_000;
    await engine.tick();
    now = SH_9AM + 3 * 60_000; // both slots came due while nothing ticked
    await engine.tick();
    await settle();
    // One run for the pair (runs never overlap), and the skip is said out loud.
    expect(deps.runTarget).toHaveBeenCalledTimes(1);
    expect(logs.some(l => l.includes('previous run still active'))).toBe(true);
    expect(store.get(a.id)!.lastFiredAt).toBe(SH_9AM + 2 * 60_000);
  });

  it('stop() while a tick waits on the scheduler ends quietly and takes nothing', async () => {
    seed();
    const real = scheduler();
    let release!: () => void;
    const gate = new Promise<void>(r => { release = r; });
    const engine = makeEngine({
      scheduler: {
        sync: (...args) => real.sync(...args),
        due: async (t) => { await gate; return real.due(t); },
        close: () => real.close(),
      },
    });
    const ticking = engine.tick();
    engine.stop();
    release();
    await expect(ticking).resolves.toBeUndefined();
    expect(deps.runTarget).not.toHaveBeenCalled();
    // The slot is still there for the next Codey process.
    const next = makeEngine({ scheduler: scheduler() });
    now += 20_000;
    await next.tick();
    await settle();
    expect(deps.runTarget).toHaveBeenCalledTimes(1);
  });

  it('does nothing after stop()', async () => {
    seed();
    const engine = makeEngine();
    engine.stop();
    await engine.tick();
    expect(deps.runTarget).not.toHaveBeenCalled();
  });

  it('does not fire a slot twice when the schedule is switched off and on inside its minute', async () => {
    const a = seed();
    const engine = makeEngine();
    await engine.tick();
    await settle();
    store.setEnabled(a.id, false, now);
    now += 10_000;
    await engine.tick();
    store.setEnabled(a.id, true, now);
    now += 10_000;
    await engine.tick();
    await settle();
    expect(deps.runTarget).toHaveBeenCalledTimes(1);
  });

  it('stops firing once the schedule is removed or the automation is deleted', async () => {
    const a = seed();
    const b = seed({ name: 'b' });
    const engine = makeEngine();
    now -= 60 * 60_000; // 08:00: nothing due yet, timers get set
    await engine.tick();
    store.update(a.id, { schedule: undefined }, now);
    store.delete(b.id);
    now += 60 * 60_000;
    await engine.tick();
    await settle();
    expect(deps.runTarget).not.toHaveBeenCalled();
  });

  it('a changed time fires at the new time only', async () => {
    const a = seed();
    const engine = makeEngine();
    now -= 60 * 60_000;
    await engine.tick();
    store.update(a.id, { schedule: { slots: [{ hour: 10, minute: 0 }], tz: 'Asia/Shanghai' } }, now);
    now += 60 * 60_000; // 09:00, the old time
    await engine.tick();
    await settle();
    expect(deps.runTarget).not.toHaveBeenCalled();
    now += 60 * 60_000; // 10:00
    await engine.tick();
    await settle();
    expect(deps.runTarget).toHaveBeenCalledTimes(1);
  });

  it('two gateways on one Codey home fire a slot once', async () => {
    seed();
    const other = makeEngine({ scheduler: scheduler() });
    await Promise.all([makeEngine().tick(), other.tick()]);
    await settle();
    expect(deps.runTarget).toHaveBeenCalledTimes(1);
  });

  it('an embedded gateway leaves due work to a live daemon, and takes over when it is gone', async () => {
    seed();
    const daemon = makeEngine();
    const embedded = makeEngine({ scheduler: scheduler('embedded') });
    now -= 60_000; // 08:59: the daemon is seen alive, nothing due
    await daemon.tick();
    now += 60_000;
    await embedded.tick(); // the slot is due, but the daemon ticked a minute ago
    await settle();
    expect(deps.runTarget).not.toHaveBeenCalled();
    now += DAEMON_STALE_MS; // no daemon tick since: it looks gone
    await embedded.tick();
    await settle();
    expect(deps.runTarget).not.toHaveBeenCalled(); // one more tick, in case it only slept
    now += 30_000;
    await embedded.tick();
    await settle();
    expect(deps.runTarget).toHaveBeenCalledTimes(1);
  });

  it('after the Mac wakes, the embedded gateway does not grab the work of a daemon that also just woke', async () => {
    seed();
    const daemon = makeEngine();
    const embedded = makeEngine({ scheduler: scheduler('embedded') });
    now = SH_9AM - 3600_000;
    await daemon.tick();
    await embedded.tick();
    now = SH_9AM + 60_000; // asleep for an hour; the app's timer happens to go first
    await embedded.tick();
    await settle();
    expect(deps.runTarget).not.toHaveBeenCalled();
    await daemon.tick(); // the daemon's own first tick after waking
    await settle();
    expect(deps.runTarget).toHaveBeenCalledTimes(1);
    now += 30_000;
    await embedded.tick();
    await settle();
    expect(deps.runTarget).toHaveBeenCalledTimes(1);
  });

  it('says a lasting tick failure once, and says when it is over', async () => {
    vi.useFakeTimers();
    try {
      let broken = true;
      const real = scheduler();
      const engine = makeEngine({
        scheduler: {
          sync: (...args) => { if (broken) throw new Error('store will not open'); real.sync(...args); },
          due: (t) => real.due(t),
          close: () => real.close(),
        },
      });
      engine.start(1000);
      await vi.advanceTimersByTimeAsync(3500); // the first tick and three more
      expect(logs.filter(l => l.includes('tick failed'))).toHaveLength(1);
      broken = false;
      await vi.advanceTimersByTimeAsync(2000);
      expect(logs.filter(l => l.includes('tick works again'))).toHaveLength(1);
      broken = true;
      await vi.advanceTimersByTimeAsync(1000);
      expect(logs.filter(l => l.includes('tick failed'))).toHaveLength(2);
      engine.stop();
    } finally {
      vi.useRealTimers();
    }
  });

  it('a daemon that stops hands over at once', async () => {
    seed();
    const daemon = makeEngine();
    const embedded = makeEngine({ scheduler: scheduler('embedded') });
    now -= 60_000;
    await daemon.tick();
    daemon.stop();
    now += 60_000;
    await embedded.tick();
    await settle();
    expect(deps.runTarget).toHaveBeenCalledTimes(1);
  });
});

describe('runNow / execution', () => {
  it('records failed runs with the error', async () => {
    const a = seed();
    const engine = makeEngine({ runTarget: vi.fn(async () => ({ output: '', error: 'boom' })) });
    await engine.runNow(a.id, 'manual');
    expect(store.listRuns(a.id)[0]).toMatchObject({ status: 'failed', error: 'boom' });
  });

  it('caps output and marks truncation', async () => {
    const a = seed();
    const engine = makeEngine({ runTarget: vi.fn(async () => ({ output: 'x'.repeat(OUTPUT_CAP + 100) })) });
    await engine.runNow(a.id, 'manual');
    const out = store.listRuns(a.id)[0].output!;
    expect(out.length).toBeLessThanOrEqual(OUTPUT_CAP + 50);
    expect(out).toContain('[output truncated]');
  });

  it('records parked runs with the question and emits run-parked', async () => {
    const a = seed();
    const engine = makeEngine({
      runTarget: vi.fn(async () => ({ output: 'partial', parked: { question: 'which?', options: ['a', 'b'] } })),
    });
    await engine.runNow(a.id, 'manual');
    expect(store.listRuns(a.id)[0]).toMatchObject({ status: 'parked', question: 'which?', options: ['a', 'b'] });
    expect(events.map(e => e.type)).toEqual(['run-started', 'run-parked']);
  });

  it('skips overlapping fires (active run) without a run record', async () => {
    const a = seed();
    let release!: () => void;
    const gate = new Promise<void>(r => { release = r; });
    const engine = makeEngine({ runTarget: vi.fn(async () => { await gate; return { output: 'ok' }; }) });
    const first = engine.runNow(a.id, 'manual');
    await engine.runNow(a.id, 'manual'); // overlaps — skipped
    release!();
    await first;
    expect(store.listRuns(a.id)).toHaveLength(1);
  });

  it('skips firing while the latest run is parked', async () => {
    const a = seed();
    store.appendRun(a.id, { runId: 'r0', startedAt: now, status: 'parked', trigger: 'manual', question: 'q' });
    await makeEngine().runNow(a.id, 'manual');
    expect(deps.runTarget).not.toHaveBeenCalled();
  });

  it('records report delivery failures on the run', async () => {
    const a = seed();
    const engine = makeEngine({ report: vi.fn(async () => 'channel telegram not connected') });
    await engine.runNow(a.id, 'manual');
    expect(store.listRuns(a.id)[0].reportFailure).toBe('channel telegram not connected');
  });

  it('records reportFailure when report() throws', async () => {
    const a = seed();
    const engine = makeEngine({ report: vi.fn(async () => { throw new Error('notify daemon down'); }) });
    await engine.runNow(a.id, 'manual');
    expect(store.listRuns(a.id)[0]).toMatchObject({ status: 'success', reportFailure: 'notify daemon down' });
  });
});

describe('resume', () => {
  it('resumes the latest parked run and appends a linked resumed record', async () => {
    const a = seed();
    store.appendRun(a.id, { runId: 'r0', startedAt: now, status: 'parked', trigger: 'schedule', question: 'q' });
    await makeEngine().resume(a.id, 'r0', 'use option a');
    expect(deps.resumeTarget).toHaveBeenCalledWith(expect.objectContaining({ id: a.id }), 'use option a', expect.any(String));
    const [latest] = store.listRuns(a.id);
    expect(latest).toMatchObject({ status: 'resumed', resumedFrom: 'r0', output: 'resumed ok' });
  });

  it('consumes the parked continuation: a second resume of the same run rejects', async () => {
    const a = seed();
    store.appendRun(a.id, { runId: 'r0', startedAt: now, status: 'parked', trigger: 'schedule', question: 'q' });
    const engine = makeEngine();
    await engine.resume(a.id, 'r0', 'first answer');
    await expect(engine.resume(a.id, 'r0', 'second answer')).rejects.toThrow(/not parked/i);
    expect(deps.resumeTarget).toHaveBeenCalledTimes(1);
  });

  it('rejects resuming a non-parked run', async () => {
    const a = seed();
    store.appendRun(a.id, { runId: 'r0', startedAt: now, status: 'success', trigger: 'manual' });
    await expect(makeEngine().resume(a.id, 'r0', 'x')).rejects.toThrow(/not parked/i);
  });
});

describe('parked expiry', () => {
  it('expires parked runs older than the TTL to failed', async () => {
    const a = seed({ schedule: undefined });
    store.appendRun(a.id, { runId: 'r0', startedAt: now - PARKED_TTL_MS - 1, status: 'parked', trigger: 'schedule', question: 'q' });
    await makeEngine().tick();
    expect(store.listRuns(a.id)[0]).toMatchObject({ status: 'failed', error: expect.stringContaining('expired') });
  });

  it('emits run-finished for the expired run', async () => {
    const a = seed({ schedule: undefined });
    store.appendRun(a.id, { runId: 'r0', startedAt: now - PARKED_TTL_MS - 1, status: 'parked', trigger: 'schedule', question: 'q' });
    await makeEngine().tick();
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      type: 'run-finished', automationId: a.id, runId: 'r0',
      run: { status: 'failed', error: expect.stringContaining('expired') },
    });
  });

  it('is idempotent: a second tick after expiry does not patch or emit again', async () => {
    const a = seed({ schedule: undefined });
    store.appendRun(a.id, { runId: 'r0', startedAt: now - PARKED_TTL_MS - 1, status: 'parked', trigger: 'schedule', question: 'q' });
    const engine = makeEngine();
    await engine.tick();
    const afterFirst = events.length;
    now += 30_000;
    await engine.tick();
    expect(events).toHaveLength(afterFirst);
    expect(store.listRuns(a.id)).toHaveLength(1);
  });
});
