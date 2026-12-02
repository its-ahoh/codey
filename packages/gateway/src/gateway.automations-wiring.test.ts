import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { Codey } from './gateway';
import { AutomationStore } from './automations/store';

// initAutomations is where the gateway hands the scheduler its folder and
// clears the old lock file. Run it for real, with only the turn stubbed.

let home: string;
let stop: (() => void) | undefined;

function startGateway() {
  const runAutomationTurn = vi.fn(async () => ({ output: 'ran' }));
  const logs: string[] = [];
  const warnings: string[] = [];
  const gateway = Object.assign(Object.create(Codey.prototype), {
    config: {},
    codeyHome: () => home,
    logger: { info: (m: string) => logs.push(m), warn: (m: string) => warnings.push(m), error: () => {} },
    runAutomationTurn,
    deliverAutomationReport: async () => undefined,
  }) as any;
  gateway.initAutomations();
  stop = () => gateway.automationEngine.stop();
  return { gateway, runAutomationTurn, logs, warnings };
}

/** initAutomations starts a first tick of its own; let it finish, then tick
 *  once more so the test does not depend on which of the two got there. */
async function tickOnce(gateway: any): Promise<void> {
  await settle();
  await gateway.automationEngine.tick();
  await settle();
}

/** An automation due now, in this machine's time zone. It has a slot for this
 *  minute and one for the next, so a test that starts just before a minute
 *  ends still finds one due. */
function seedDueNow(): void {
  const d = new Date();
  const next = new Date(d.getTime() + 60_000);
  new AutomationStore(home).create({
    name: 'wired', enabled: true,
    target: { kind: 'prompt', workspaceName: 'w' },
    brief: 'do it', params: {}, report: { notify: 'none' },
    schedule: {
      slots: [
        { hour: d.getHours(), minute: d.getMinutes() },
        { hour: next.getHours(), minute: next.getMinutes() },
      ],
      tz: Intl.DateTimeFormat().resolvedOptions().timeZone,
    },
  }, Date.now());
}

const settle = () => new Promise(r => setTimeout(r, 20));

beforeEach(() => { home = fs.mkdtempSync(path.join(os.tmpdir(), 'wiring-')); });
afterEach(() => { stop?.(); stop = undefined; });

describe('initAutomations', () => {
  it('keeps the schedule in <home>/agent-cron and fires a due automation', async () => {
    seedDueNow();
    const { gateway, runAutomationTurn } = startGateway();
    await tickOnce(gateway);
    expect(runAutomationTurn).toHaveBeenCalled();
    expect(fs.existsSync(path.join(home, 'agent-cron'))).toBe(true);
  });

  it('removes the lock file left by a Codey that ran two gateways', async () => {
    const lock = path.join(home, 'automation-scheduler.lock');
    fs.writeFileSync(lock, JSON.stringify({ pid: 1, role: 'daemon', heartbeatAt: Date.now() - 3600_000 }));
    seedDueNow();
    const { gateway, runAutomationTurn, warnings } = startGateway();
    await tickOnce(gateway);
    expect(fs.existsSync(lock)).toBe(false);
    expect(runAutomationTurn).toHaveBeenCalled();
    expect(warnings).toEqual([]);
  });

  it('warns once when the lock belongs to an old gateway that is still running', () => {
    const lock = path.join(home, 'automation-scheduler.lock');
    // The parent of the test worker: alive, and not this process.
    fs.writeFileSync(lock, JSON.stringify({ pid: process.ppid, role: 'daemon', heartbeatAt: Date.now() }));
    const { warnings } = startGateway();
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain(`pid ${process.ppid}`);
    expect(fs.existsSync(lock)).toBe(false);
  });

  it('does not warn about a stale lock, a dead pid, or its own pid', () => {
    const lock = path.join(home, 'automation-scheduler.lock');
    const cases = [
      { pid: process.ppid, heartbeatAt: Date.now() - 91_000 },
      { pid: 2 ** 30, heartbeatAt: Date.now() },
      { pid: process.pid, heartbeatAt: Date.now() },
    ];
    for (const c of cases) {
      fs.writeFileSync(lock, JSON.stringify({ ...c, role: 'daemon' }));
      const { warnings } = startGateway();
      stop?.();
      expect(warnings).toEqual([]);
      expect(fs.existsSync(lock)).toBe(false);
    }
  });

  it('starts even when the schedule store cannot be opened', async () => {
    fs.writeFileSync(path.join(home, 'agent-cron'), 'a file where the folder should be');
    const { gateway, logs } = startGateway();
    await settle(); // the first tick, started by initAutomations
    expect(logs.some(l => l.includes('tick failed'))).toBe(true);
    expect(gateway.automationEngine).toBeDefined();
  });
});
