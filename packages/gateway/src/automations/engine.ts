// packages/gateway/src/automations/engine.ts
import { randomUUID } from 'crypto';
import { isScheduled } from '@codey/core';
import type { Automation, AutomationEvent, AutomationRun } from '@codey/core';
import { AutomationStore } from './store';
import type { AutomationScheduler, DueItem, ParkedRun } from './scheduler';
import type { ParkedInfo } from './parked';

export const OUTPUT_CAP = 32_000;
export const PARKED_TTL_MS = 7 * 24 * 3600_000;
export const TICK_MS = 30_000;
/** A slot that comes due while Codey is not running reaches it late, when it
 *  next starts. Later than this and the slot is dropped: no back-firing. */
export const LATE_GRACE_MS = 5 * 60_000;

export interface TargetResult { output: string; parked?: ParkedInfo; error?: string }

export interface EngineDeps {
  store: AutomationStore;
  /** Decides when things come due (agent-cron in production). */
  scheduler: AutomationScheduler;
  /** Execute the automation's rendered brief headlessly (gateway adapter).
   *  `runId` identifies the run for per-run activity logging. */
  runTarget: (a: Automation, runId: string) => Promise<TargetResult>;
  /** Feed an answer into the parked continuation (gateway adapter).
   *  `runId` is the NEW (resuming) run's id, not the parked one's. */
  resumeTarget: (a: Automation, answer: string, runId: string) => Promise<TargetResult>;
  /** Deliver report.channel / prep notify. Returns a failure description or undefined. */
  report: (a: Automation, run: AutomationRun) => Promise<string | undefined>;
  onEvent?: (ev: AutomationEvent) => void;
  now?: () => number;
  log?: (msg: string) => void;
}

function capOutput(s: string): string {
  if (s.length <= OUTPUT_CAP) return s;
  return `${s.slice(0, OUTPUT_CAP)}\n\n[output truncated]`;
}

export class AutomationEngine {
  private timer?: NodeJS.Timeout;
  /** Per-process overlap guard only; a concurrent embedded-gateway runNow is accepted single-user risk (v1). */
  private active = new Set<string>();
  private stopped = false;
  /** The failure the last tick ended with, so a lasting one is said once. */
  private tickFailure?: string;

  constructor(private deps: EngineDeps) {}

  private now(): number { return this.deps.now ? this.deps.now() : Date.now(); }
  private log(msg: string): void { this.deps.log?.(msg); }
  private emit(ev: AutomationEvent): void { try { this.deps.onEvent?.(ev); } catch { /* listener bug must not kill runs */ } }

  start(tickMs: number = TICK_MS): void {
    if (this.timer) return;
    this.stopped = false;
    this.timer = setInterval(() => this.runTick(), tickMs);
    this.timer.unref?.();
    this.runTick();
  }

  /** One timed tick. A fault that lasts (a schedule store that will not open)
   *  would otherwise fill the log with the same line twice a minute. */
  private runTick(): void {
    void this.tick().then(
      () => {
        if (this.tickFailure === undefined) return;
        this.tickFailure = undefined;
        this.log('tick works again: scheduled automations are running');
      },
      (err) => {
        const failure = String(err?.message ?? err);
        if (failure === this.tickFailure) return;
        this.tickFailure = failure;
        this.log(`tick failed, scheduled automations are not running until it works again: ${failure}`);
      },
    );
  }

  stop(): void {
    if (this.timer) { clearInterval(this.timer); this.timer = undefined; }
    this.stopped = true;
    this.deps.scheduler.close();
  }

  async tick(): Promise<void> {
    if (this.stopped) return;
    const now = this.now();
    const automations = this.deps.store.list();
    this.deps.scheduler.sync(automations, this.parkedRuns(automations), now);
    let items: DueItem[];
    try {
      items = await this.deps.scheduler.due(now);
    } catch (err) {
      // stop() closed the scheduler while this tick was waiting on it. Nothing
      // was taken, so whatever is due stays there for the next Codey process.
      if (this.stopped) return;
      throw err;
    }
    // Taken items are this process's alone: fire them even if stop() came in
    // meanwhile, or nobody ever would.
    for (const item of items) {
      // One bad item must not drop the rest of the batch: each was handed to
      // this process only, so nobody else will pick it up.
      try {
        if (item.kind === 'run') this.fire(item, now);
        else this.expireParked(item);
      } catch (err) {
        this.log(`due item failed (${item.kind} ${item.automationId}): ${(err as Error)?.message}`);
      }
    }
  }

  /** Latest-run-is-parked automations, with when each question expires. */
  private parkedRuns(automations: Automation[]): ParkedRun[] {
    const parked: ParkedRun[] = [];
    for (const a of automations) {
      const latest = this.deps.store.listRuns(a.id, 1)[0];
      if (latest?.status === 'parked') {
        parked.push({ automationId: a.id, runId: latest.runId, expiresAt: latest.startedAt + PARKED_TTL_MS });
      }
    }
    return parked;
  }

  private fire(item: Extract<DueItem, { kind: 'run' }>, now: number): void {
    const a = this.deps.store.get(item.automationId);
    if (!a || !isScheduled(a)) return; // deleted or switched to manual since the slot was set
    if (now - item.dueAt > LATE_GRACE_MS) { this.log(`skip ${a.name}: missed its slot (Codey was not running)`); return; }
    // A timer that was removed and added again inside one minute (disable,
    // then enable) comes due a second time for the slot that already ran.
    if (a.lastFiredAt !== undefined && a.lastFiredAt >= item.dueAt) return;
    // Record the slot BEFORE running so a crash mid-run can't re-fire it. The
    // slot's own time, not the time of this late start: a second slot that
    // came due in between is a different slot, not a repeat of this one.
    this.deps.store.recordLastFired(a.id, item.dueAt);
    void this.runNow(a.id, 'schedule').catch(err => this.log(`scheduled run failed: ${err?.message}`));
  }

  /** Manual + scheduled entry. Works without the lease (spec: non-leaders serve runNow). */
  async runNow(id: string, trigger: 'manual' | 'schedule'): Promise<AutomationRun | null> {
    const a = this.deps.store.get(id);
    if (!a) throw new Error(`Automation not found: ${id}`);
    if (this.active.has(id)) { this.log(`skip ${a.name}: previous run still active`); return null; }
    const latest = this.deps.store.listRuns(id, 1)[0];
    if (latest?.status === 'parked') { this.log(`skip ${a.name}: parked run awaiting an answer`); return null; }
    return this.execute(a, trigger, (auto, runId) => this.deps.runTarget(auto, runId));
  }

  /** Answer a parked run's question; appends a linked 'resumed' record. */
  async resume(id: string, runId: string, answer: string): Promise<AutomationRun> {
    const a = this.deps.store.get(id);
    if (!a) throw new Error(`Automation not found: ${id}`);
    const parked = this.deps.store.listRuns(id).find(r => r.runId === runId);
    if (!parked || parked.status !== 'parked') throw new Error(`Run ${runId} is not parked`);
    if (this.active.has(id)) throw new Error(`Automation ${a.name} already has an active run`);
    const run = await this.execute(a, parked.trigger, (auto, newRunId) => this.deps.resumeTarget(auto, answer, newRunId), runId);
    // The attempt consumed the parked continuation whether it succeeded or
    // failed, so the original run must stop being answerable — the "not
    // parked" rejection above then also catches second answers.
    this.deps.store.patchRun(a.id, runId, { status: 'resumed' });
    return run;
  }

  private async execute(
    a: Automation,
    trigger: 'manual' | 'schedule',
    exec: (a: Automation, runId: string) => Promise<TargetResult>,
    resumedFrom?: string,
  ): Promise<AutomationRun> {
    this.active.add(a.id);
    const run: AutomationRun = {
      runId: randomUUID(), startedAt: this.now(), status: 'failed', trigger, resumedFrom,
    };
    this.emit({ type: 'run-started', automationId: a.id, runId: run.runId });
    try {
      const res = await exec(a, run.runId);
      run.output = capOutput(res.output ?? '');
      if (res.parked) {
        run.status = 'parked';
        run.question = res.parked.question;
        run.options = res.parked.options;
      } else if (res.error) {
        run.status = 'failed';
        run.error = res.error;
      } else {
        run.status = resumedFrom ? 'resumed' : 'success';
      }
    } catch (err) {
      run.status = 'failed';
      run.error = (err as Error).message;
    } finally {
      this.active.delete(a.id);
    }
    run.endedAt = this.now();
    try {
      run.reportFailure = await this.deps.report(a, run);
    } catch (err) {
      run.reportFailure = (err as Error).message;
    }
    this.deps.store.appendRun(a.id, run);
    this.emit({
      type: run.status === 'parked' ? 'run-parked' : 'run-finished',
      automationId: a.id, runId: run.runId, run,
    });
    return run;
  }

  /** A parked question nobody answered within the TTL fails out — a changed
   *  world shouldn't resume. */
  private expireParked(item: Extract<DueItem, { kind: 'expire' }>): void {
    const latest = this.deps.store.listRuns(item.automationId, 1)[0];
    if (!latest || latest.runId !== item.runId || latest.status !== 'parked') return; // answered meanwhile
    const error = 'parked question expired after 7 days without an answer';
    this.deps.store.patchRun(item.automationId, latest.runId, { status: 'failed', error });
    // Expiry must not be silent; notifying is the UI layer's job via the event.
    this.emit({
      type: 'run-finished', automationId: item.automationId, runId: latest.runId,
      run: { ...latest, status: 'failed', error },
    });
  }
}
