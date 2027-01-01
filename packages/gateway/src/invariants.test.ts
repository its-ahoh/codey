import { afterEach, describe, expect, it, vi } from 'vitest';
import { execFileSync } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { chatTaskContext, type Chat, type ChatMessage } from '@codey/core';
import { ChatManager } from './chats';
import { defaultGitRunner } from './shell-write-tracker';
import { applyFileRestore, combineTurnFiles, planBlocker, planFileRestore } from './turn-files-undo';
import { WriteDiffRecorder } from './write-diff-recorder';

// Rules the gateway relies on without saying so, attacked with random but
// repeatable operations. A failure names its seed. `INVARIANT_RUNS=500` digs deeper.
const RUNS = Number(process.env.INVARIANT_RUNS) || 6;
const seeds = Array.from({ length: RUNS }, (_, i) => i + 1);
const random = (seed: number) => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
const roots: string[] = [];
afterEach(() => { roots.splice(0).forEach(root => fs.rmSync(root, { recursive: true, force: true })); });
const tempDir = () => { const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'codey-inv-'))); roots.push(root); return root; };

describe('undo of a shared checkout puts every file back exactly', () => {
  const git = (cwd: string, ...args: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd, encoding: 'utf8' });
  /** Bytes, permission and existence: what "as it was" means to the user. */
  const snapshot = (repo: string, names: string[]) => Object.fromEntries(names.map(name => {
    try { const file = path.join(repo, name); return [name, `${(fs.statSync(file).mode & 0o777).toString(8)}:${fs.readFileSync(file).toString('hex')}`]; } catch { return [name, 'absent']; }
  }));
  const names = ['plain.txt', 'empty.txt', 'run.sh', 'crlf.win', 'bin.dat', 'new.txt', 'new-empty.txt'];

  it.each(seeds)('seed %i', async seed => {
    const next = random(seed);
    const pick = <T,>(items: T[]) => items[Math.floor(next() * items.length)];
    const repo = tempDir();
    git(repo, 'init', '-q');
    fs.writeFileSync(path.join(repo, '.gitattributes'), '*.win text eol=crlf\n');
    fs.writeFileSync(path.join(repo, 'plain.txt'), 'one\n');
    fs.writeFileSync(path.join(repo, 'empty.txt'), '');
    fs.writeFileSync(path.join(repo, 'run.sh'), '#!/bin/sh\n', { mode: 0o755 });
    fs.writeFileSync(path.join(repo, 'crlf.win'), 'a\r\nb\r\n');
    fs.writeFileSync(path.join(repo, 'bin.dat'), Buffer.from([0, 255, 13, 10, 0]));
    git(repo, 'add', '-A');
    git(repo, 'commit', '-qm', 'init');
    const states = [snapshot(repo, names)];
    const turns = [];
    for (let turn = 0; turn < 3; turn++) {
      const recorder = new WriteDiffRecorder(repo, defaultGitRunner);
      for (let step = 0; step < 3; step++) {
        const file = path.join(repo, pick(names));
        await recorder.primeBefore([file]);
        const action = pick(['write', 'empty', 'delete', 'crlf']);
        if (action === 'delete') fs.rmSync(file, { force: true });
        // Git itself holds that a `.win` file has CRLF line ends.
        else fs.writeFileSync(file, action === 'empty' ? '' : action === 'crlf' || file.endsWith('.win') ? `x${turn}${step}\r\n` : `v${turn}-${step}\n`);
        await recorder.record([file]);
      }
      expect(recorder.healthy).toBe(true);
      turns.push(recorder.turnFiles());
      states.push(snapshot(repo, names));
    }
    const from = Math.floor(next() * 3);
    const files = combineTurnFiles(turns.slice(from));
    expect(planBlocker(await planFileRestore(repo, files, 'undo'), repo, 'undo')).toBeNull();
    await applyFileRestore(repo, files, 'undo');
    expect(snapshot(repo, names)).toEqual(states[from]);
    expect(planBlocker(await planFileRestore(repo, files, 'redo'), repo, 'redo')).toBeNull();
    await applyFileRestore(repo, files, 'redo');
    expect(snapshot(repo, names)).toEqual(states[3]);
  });
});

describe('a chat on disk, in memory and in its transcript says the same', () => {
  it.each(seeds)('seed %i', async seed => {
    const next = random(seed);
    const pick = <T,>(items: T[]) => items[Math.floor(next() * items.length)];
    const root = tempDir();
    fs.mkdirSync(path.join(root, 'w'));
    let manager = new ChatManager(root);
    const compact = vi.fn(async (view: Chat) => ({ summary: 's', summarizedUpTo: Math.max(0, view.messages.length - 40), model: 'm', updatedAt: 1 }));
    manager.setCompactionRunner(compact);
    const ids = [manager.create({ workspaceName: 'w' }).id, manager.create({ workspaceName: 'w' }).id];
    let n = 0;
    const text = () => pick(['hi', 'two\nlines', '{"json":1}', '\u2028 odd \\ "quotes"', '']);
    const ops: Record<string, (id: string, chat: Chat) => void> = {
      append: (id, chat) => { manager.appendMessage(id, { id: `m${++n}`, role: pick(['user', 'assistant']), content: text(), timestamp: n, ...(chat.tasks?.length && next() < 0.4 ? { taskId: pick(chat.tasks).id } : {}) } as ChatMessage); },
      many: id => { for (let i = 0; i < 25; i++) manager.appendMessage(id, { id: `m${++n}`, role: i % 2 ? 'assistant' : 'user', content: `c${n}`, timestamp: n }); },
      patch: (id, chat) => { if (chat.messages.length) manager.updateMessage(id, pick(chat.messages).id, pick<Partial<ChatMessage>>([{ content: text() }, { failed: true }, { undone: true }, { bot: 'ben' }, { authRequired: { agent: 'codex' } } as Partial<ChatMessage>, { isComplete: true }])); },
      patchMany: (id, chat) => { manager.updateMessages(id, chat.messages.slice(-3).map(m => ({ id: m.id, patch: pick<Partial<ChatMessage>>([{ failed: true }, { undone: undefined }, { rewound: true }]) }))); },
      stop: (id, chat) => { const last = chat.messages.at(-1); if (last && !chat.tasks?.some(t => t.anchorMessageId === last.id)) manager.removeMessage(id, last.id); },
      thread: (id, chat) => { const anchor = pick(chat.messages.filter(m => !m.taskId)); if (anchor) manager.createThread(id, anchor.id, 'T'); },
      dropThread: (id, chat) => { if (chat.tasks?.length) manager.deleteThread(id, pick(chat.tasks).id); },
      settings: id => { manager.updateAgentModel(id, 'codex', 'm'); manager.setChecklist(id, [{ text: 'a', status: 'pending' }]); },
      route: id => { manager.addRoute(id, { channel: 'telegram', channelUserId: pick(['1', '2']), attachedAt: 1 } as any); },
      restart: () => { manager = new ChatManager(root); manager.setCompactionRunner(compact); },
      otherProcess: (id, chat) => {
        // A second Codey on the same home changes the chat behind our back.
        const other = new ChatManager(root);
        if (chat.messages.length && next() < 0.5) other.removeMessage(id, chat.messages.at(-1)!.id);
        other.appendMessage(id, { id: `o${++n}`, role: 'user', content: 'other', timestamp: n });
        manager.reload(id);
      },
    };
    const trail: string[] = [];
    for (let step = 0; step < 40; step++) {
      const id = pick(ids);
      const op = pick(Object.keys(ops));
      trail.push(op);
      ops[op](id, manager.get(id)!);
      await new Promise(resolve => setImmediate(resolve));
      const where = `seed ${seed} after ${trail.slice(-6).join(', ')}`;
      for (const chatId of ids) {
        const chat = manager.get(chatId)!;
        const plain = (value: unknown) => JSON.parse(JSON.stringify(value));
        expect(JSON.parse(fs.readFileSync(path.join(root, 'w', 'chats', `${chatId}.json`), 'utf8')), `${where}: disk`).toEqual(plain(chat));
        if (chat.messages.length) {
          const lines = fs.readFileSync(manager.transcriptPath(chatId)!, 'utf8').trimEnd().split('\n').map(l => JSON.parse(l));
          const seen = (m: any) => [m.id, m.content, !!m.failed, !!m.undone, m.bot, !!m.authRequired];
          expect(lines.map(seen), `${where}: line N is message N`).toEqual(chat.messages.map(seen));
        }
        expect(new Set(chat.messages.map(m => m.id)).size, `${where}: ids are unique`).toBe(chat.messages.length);
        const tasks = new Set(chat.tasks?.map(t => t.id));
        expect(chat.messages.every(m => !m.taskId || tasks.has(m.taskId)), `${where}: no message of a gone thread`).toBe(true);
        for (const taskId of [undefined, ...tasks]) {
          const view = chatTaskContext(chat, taskId);
          expect(view.compaction?.summarizedUpTo ?? 0, `${where}: a summary covers messages that exist`).toBeLessThanOrEqual(view.messages.length);
        }
      }
      const owners = ids.flatMap(chatId => (manager.get(chatId)!.routes ?? []).map(r => `${r.channel}:${r.channelUserId}`));
      expect(new Set(owners).size, `${where}: one chat per channel user`).toBe(owners.length);
    }
  });
});
