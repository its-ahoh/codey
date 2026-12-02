// packages/gateway/src/automations/scheduler.ts
//
// "When does an automation run?" lives in agent-cron, used here as a library:
// every schedule slot is a cron timer in its own SQLite file, and a due timer
// comes back as an event that exactly one Codey process takes. What runs, and
// how, stays in engine.ts.
import * as fs from 'fs';
import * as cron from '@ahoh.tech/agent-cron';
import { isScheduled } from '@codey/core';
import type { Automation, AutomationScheduleSlot } from '@codey/core';

/** The one agent-cron agent that owns every Codey timer. */
const AGENT = 'codey';
const RUN = 'automation:';
const EXPIRE = 'expire:';
/** Heartbeat of the standalone gateway, read by the Mac app's gateway. */
const DAEMON_BEAT = 'codey_daemon_beat';
/** Three 30s ticks without a heartbeat means the daemon is gone. */
export const DAEMON_STALE_MS = 90_000;
const CLEAN_EVERY_MS = 3_600_000;
const KEEP_FINISHED_MS = 7 * 24 * 3_600_000;

/** Something that came due. */
export type DueItem =
  | { kind: 'run'; automationId: string; dueAt: number }
  | { kind: 'expire'; automationId: string; runId: string };

/** A parked run and the moment its question stops being answerable. */
export interface ParkedRun { automationId: string; runId: string; expiresAt: number }

export interface AutomationScheduler {
  /** Make the stored timers match the automations and parked runs. */
  sync(automations: Automation[], parked: ParkedRun[], now: number): void;
  /** Everything that came due and is this process's to handle. Each item is
   *  returned to one process only, and only once. */
  due(now: number): Promise<DueItem[]>;
  close(): void;
}

/** One schedule slot as a 5-field cron expression. */
export function slotCron(slot: AutomationScheduleSlot): string {
  const days = slot.daysOfWeek?.length
    ? [...new Set(slot.daysOfWeek)].sort((a, b) => a - b).join(',')
    : '*';
  return `${slot.minute} ${slot.hour} * * ${days}`;
}

interface Wanted { name: string; kind: 'cron' | 'once'; spec?: string; tz?: string; dueAt?: number }

const keyOf = (t: { name: string | null; spec?: string | null; tz?: string | null }): string =>
  `${t.name ?? ''}|${t.spec ?? ''}|${t.tz ?? ''}`;

/** The lock file Codey used before agent-cron kept the schedule. */
interface LegacyLock { pid: number; role: 'daemon' | 'embedded'; heartbeatAt: number }

function readLegacyLock(file: string): LegacyLock | null {
  try {
    const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (typeof raw?.pid === 'number' && typeof raw?.heartbeatAt === 'number'
      && (raw.role === 'daemon' || raw.role === 'embedded')) return raw;
  } catch { /* absent or corrupt */ }
  return null;
}

/** A heartbeat counts only close to now: one far in the future (the clock was
 *  set back) must not keep a dead daemon alive. */
const fresh = (beat: number, now: number): boolean => Math.abs(now - beat) <= DAEMON_STALE_MS;

export class AgentCronScheduler implements AutomationScheduler {
  private opened?: cron.Store;
  private closed = false;
  private lastClean = 0;
  /** The dead-looking daemon heartbeat this process last gave one more tick. */
  private doubted?: string;

  /**
   * `role` decides who takes due work when two gateways share one Codey home:
   * the standalone daemon always does, and the Mac app's embedded gateway only
   * while no daemon is alive. The daemon is the one with the chat channels, so
   * a run it could have taken must not land in a process that cannot report.
   */
  constructor(
    private readonly dir: string,
    private readonly role: 'daemon' | 'embedded',
    private readonly log: (msg: string) => void = () => {},
    /**
     * The lock file of Codey versions from before agent-cron. A daemon and a
     * Mac app of different versions can share one Codey home for a while, and
     * an old one knows nothing but this file. So the daemon keeps writing it
     * (an old app then stands down), and the app also yields to a live daemon
     * it finds there (an old daemon writes nothing else).
     */
    private readonly legacyLock?: string,
  ) {}

  /** Opened on first use, not in the constructor: a store that cannot be
   *  opened (locked mid-upgrade by the other gateway, a broken file) must not
   *  stop the gateway from starting. The tick that hit it fails and logs, and
   *  the next one tries again. */
  private get store(): cron.Store {
    if (!this.opened) {
      // A tick still in flight at shutdown must not reopen the store (and,
      // on the daemon, write back the heartbeat close() just cleared).
      if (this.closed) throw new Error('scheduler is closed');
      const store = cron.openStore(this.dir);
      try {
        // The command is never run: Codey takes its events itself.
        cron.connectAgent(store, { name: AGENT, command: 'true' });
      } catch (err) {
        try { store.close(); } catch { /* reporting the first error */ }
        throw err;
      }
      this.opened = store;
    }
    return this.opened;
  }

  sync(automations: Automation[], parked: ParkedRun[], now: number): void {
    const wanted = new Map<string, Wanted>();
    for (const a of automations) {
      if (!isScheduled(a)) continue;
      // One automation with garbage data (an unknown time zone, an hour of 99)
      // must not stop every other schedule from being kept.
      try {
        cron.checkZone(a.schedule.tz);
        for (const slot of a.schedule.slots) {
          const spec = slotCron(slot);
          cron.parseCron(spec);
          const w: Wanted = { name: `${RUN}${a.id}`, kind: 'cron', spec, tz: a.schedule.tz };
          wanted.set(keyOf(w), w);
        }
      } catch (err) {
        this.log(`schedule eval failed for ${a.name}: ${(err as Error)?.message}`);
      }
    }
    for (const p of parked) {
      const w: Wanted = { name: `${EXPIRE}${p.automationId}:${p.runId}`, kind: 'once', dueAt: p.expiresAt };
      wanted.set(keyOf(w), w);
    }

    // Nearly every tick finds the timers already right. Look first without
    // the write lock, so two gateways on one home do not queue up for it
    // twice a minute for nothing.
    const keys = cron.listTimers(this.store, { agent: AGENT }).map(keyOf);
    if (keys.length === wanted.size && new Set(keys).size === keys.length && keys.every(k => wanted.has(k))) return;

    // One transaction: two gateways syncing at the same moment must not both
    // add the same timer, or its slot would fire twice.
    this.store.tx(() => {
      const have = new Set<string>();
      for (const t of cron.listTimers(this.store, { agent: AGENT })) {
        const key = keyOf(t);
        if (wanted.has(key) && !have.has(key)) have.add(key);
        else cron.cancelTimer(this.store, t.id);
      }
      for (const [key, w] of wanted) {
        if (have.has(key)) continue;
        cron.addTimer(this.store, {
          agent: AGENT, name: w.name, prompt: w.name, kind: w.kind, spec: w.spec, tz: w.tz,
          // From one minute back, so a slot in the current minute still fires
          // now (nextCron returns the first minute strictly after its start).
          nextDueAt: w.kind === 'cron' ? cron.nextCron(w.spec!, now - 60_000, w.tz) : w.dueAt,
          maxAttempts: 1,
        }, now);
      }
    });
  }

  async due(now: number): Promise<DueItem[]> {
    await cron.fireDueTimers(this.store, now);
    if (now - this.lastClean >= CLEAN_EVERY_MS) {
      this.lastClean = now;
      cron.cleanFinished(this.store, { before: now - KEEP_FINISHED_MS, failed: true });
    }
    if (this.role === 'daemon') {
      this.store.setMeta(DAEMON_BEAT, now);
      this.writeLegacyLock(now);
    } else if (this.daemonHasIt(now)) {
      return [];
    }

    const items: DueItem[] = [];
    for (let batch = cron.takeEvents(this.store, AGENT, now); batch.length; batch = cron.takeEvents(this.store, AGENT, now)) {
      for (const e of batch) {
        const name = e.title ?? '';
        if (name.startsWith(RUN)) {
          items.push({ kind: 'run', automationId: name.slice(RUN.length), dueAt: e.due_at ?? now });
        } else if (name.startsWith(EXPIRE)) {
          const [automationId, runId] = name.slice(EXPIRE.length).split(':');
          if (automationId && runId) items.push({ kind: 'expire', automationId, runId });
        }
      }
    }
    return items;
  }

  close(): void {
    this.closed = true;
    const store = this.opened;
    if (!store) return;
    this.opened = undefined;
    // Let the Mac app's gateway take over at once, not after the stale window.
    if (this.role === 'daemon') {
      try { store.setMeta(DAEMON_BEAT, null); } catch { /* closing anyway */ }
      if (this.legacyLock && readLegacyLock(this.legacyLock)?.pid === process.pid) {
        try { fs.unlinkSync(this.legacyLock); } catch { /* already gone */ }
      }
    }
    try { store.close(); } catch { /* already closed */ }
  }

  /** Embedded only: is the due work a daemon's to take? */
  private daemonHasIt(now: number): boolean {
    const beat = Number(this.store.getMeta(DAEMON_BEAT)) || 0;
    if (beat && fresh(beat, now)) { this.doubted = undefined; return true; }

    const lock = this.legacyLock ? readLegacyLock(this.legacyLock) : null;
    const old = lock?.role === 'daemon' ? lock.heartbeatAt : 0;
    if (old && fresh(old, now)) {
      // An older daemon works from its own clock, not from these events, and
      // will never take them. Drop them, or they pile up until it stops and
      // then all arrive at once as slots that look missed.
      this.doubted = undefined;
      while (cron.takeEvents(this.store, AGENT, now).length) { /* dropped */ }
      return true;
    }

    // A heartbeat that looks dead gets one more tick before this process takes
    // over. After the Mac wakes from sleep every heartbeat is hours old, and
    // whichever gateway ticks first would otherwise take the daemon's work.
    const seen = `${beat}|${old}`;
    if ((beat || old) && this.doubted !== seen) { this.doubted = seen; return true; }
    return false;
  }

  private writeLegacyLock(now: number): void {
    if (!this.legacyLock) return;
    try {
      fs.writeFileSync(this.legacyLock, JSON.stringify({ pid: process.pid, role: 'daemon', heartbeatAt: now }));
    } catch { /* only older Codey versions read it */ }
  }
}
