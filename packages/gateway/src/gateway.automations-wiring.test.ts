import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { Codey } from './gateway';
import { AutomationStore } from './automations/store';

// initAutomations is where the gateway hands the scheduler its folder, its
// role and the old lock file. Run it for real, with only the turn stubbed.

let home: string;
let stop: (() => void) | undefined;

function gatewayIn(role: 'daemon' | 'embedded' | undefined) {
  const runAutomationTurn = vi.fn(async () => ({ output: 'ran' }));
  const logs: string[] = [];
  const gateway = Object.assign(Object.create(Codey.prototype), {
    config: { automationRole: role },
    codeyHome: () => home,
    logger: { info: (m: string) => logs.push(m), warn: () => {}, error: () => {} },
    runAutomationTurn,
    deliverAutomationReport: async () => undefined,
  }) as any;
  gateway.initAutomations();
  stop = () => gateway.automationEngine.stop();
  return { gateway, runAutomationTurn, logs };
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
    const { gateway, runAutomationTurn } = gatewayIn(undefined);
    await tickOnce(gateway);
    expect(runAutomationTurn).toHaveBeenCalled();
    expect(fs.existsSync(path.join(home, 'agent-cron'))).toBe(true);
  });

  it('defaults to the daemon role, which keeps the old lock file alive', async () => {
    const { gateway } = gatewayIn(undefined);
    await tickOnce(gateway);
    const lock = JSON.parse(fs.readFileSync(path.join(home, 'automation-scheduler.lock'), 'utf8'));
    expect(lock).toMatchObject({ pid: process.pid, role: 'daemon' });
  });

  it('as the Mac app, yields to a live older daemon found in the old lock file', async () => {
    seedDueNow();
    fs.writeFileSync(path.join(home, 'automation-scheduler.lock'),
      JSON.stringify({ pid: 1, role: 'daemon', heartbeatAt: Date.now() }));
    const { gateway, runAutomationTurn } = gatewayIn('embedded');
    await tickOnce(gateway);
    expect(runAutomationTurn).not.toHaveBeenCalled();
  });

  it('starts even when the schedule store cannot be opened', async () => {
    fs.writeFileSync(path.join(home, 'agent-cron'), 'a file where the folder should be');
    const { gateway, logs } = gatewayIn('embedded');
    await settle(); // the first tick, started by initAutomations
    expect(logs.some(l => l.includes('tick failed'))).toBe(true);
    expect(gateway.automationEngine).toBeDefined();
  });
});
