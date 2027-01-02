import { readFile, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { Client, plain, runOnce } from '../../src/cli/client.ts';
import type { Mode } from '../../src/shared/types.ts';
import { fakeApi, tempDir, testCore, until, type Reply } from './helpers.ts';

async function setup(replies: Reply[], mode: Mode = 'ask', tty = false, models?: string[]) {
  const root = await tempDir();
  const api = await fakeApi(replies, models);
  const core = await testCore({ baseUrl: api.baseUrl });
  const [input, output] = [new PassThrough(), new PassThrough()];
  let screen = '';
  output.setEncoding('utf8').on('data', (text) => (screen += text));
  const client = new Client(core, { input, output, tty, color: false }, root, undefined, mode);
  /** Waits for text to appear after what was already seen, then types a line. */
  let seen = 0;
  const after = async (text: string, line?: string) => {
    await until(() => screen.indexOf(text, seen) >= 0);
    seen = screen.indexOf(text, seen) + text.length;
    if (line !== undefined) input.write(`${line}\n`);
  };
  return { root, api, core, client, input, after, screen: () => screen, done: client.run() };
}
const write: Reply = { tools: [{ name: 'Write', args: { path: 'a.txt', content: 'new line' } }] };

describe('terminal client', () => {
  it('shows a diff and writes only after yes', async () => {
    const t = await setup([write, { text: 'Finished.' }]);
    await t.after('> ', 'make a file');
    await t.after('+new line');
    await expect(stat(path.join(t.root, 'a.txt'))).rejects.toThrow();
    await t.after('[n]o', 'y');
    await t.after('Finished.');
    await t.after('<1% of context used · Qwen-SEA-LION-v5-397B-A17B-Plus');
    await t.after('Tokens: 160 input, 40 output. This session: 160 input, 40 output');
    await t.after('> ', '/model');
    await t.after('1  aisingapore/Qwen-SEA-LION-v5-397B-A17B-Plus (current)');
    await t.after('> ', '/model nothing');
    await t.after('There is no model "nothing"');
    expect(await readFile(path.join(t.root, 'a.txt'), 'utf8')).toBe('new line');
    await t.after('> ', '/diff');
    await t.after('a.txt (added)');
    await t.after('> ', '/rewind');
    await t.after('Files to restore: a.txt');
    await t.after('[n]o: ', 'y');
    await t.after('Rewound');
    await expect(stat(path.join(t.root, 'a.txt'))).rejects.toThrow();
    await t.after('> ', '/exit');
    await t.done;
  });

  it('chooses a model with the arrow keys', async () => {
    const names = ['aisingapore/Qwen-SEA-LION-v5-397B-A17B-Plus', 'aisingapore/Gemma', 'aisingapore/Llama', 'aisingapore/SEA-Guard', 'BAAI/bge-m3'];
    const t = await setup([{ text: 'Halo.' }], 'ask', true, names);
    const model = () => t.core.settings.get().model;
    await t.after(' v0.0.0-test in ');
    await t.after('> ', '/model\r');
    await t.after('› aisingapore/Qwen-SEA-LION-v5-397B-A17B-Plus (current)');
    expect(t.screen()).not.toMatch(/SEA-Guard|bge/);
    t.input.write('\x1b[B');
    await t.after('› aisingapore/Gemma');
    t.input.write('\x1b[B');
    await t.after('› aisingapore/Llama');
    expect(model()).toBe('auto');
    t.input.write('\r');
    await t.after('Model: aisingapore/Llama');
    expect(model()).toBe('aisingapore/Llama');
    // Up from the first entry wraps to the last, and Ctrl+C leaves the choice alone.
    await t.after('> ', '/model\r');
    await t.after('› aisingapore/Llama (current)');
    t.input.write('\x1b[A');
    await t.after('› aisingapore/Gemma');
    t.input.write('\x03');
    await t.after('Model: aisingapore/Llama');
    // Typing works again, and none of the keys above ended up in the message.
    await t.after('> ', 'hi\r');
    await t.after('Halo.');
    expect(t.api.requests.at(-1).messages.at(-1).content).toBe('hi');
    await t.after('> ', '/exit\r');
    await t.done;
  });

  it('treats other answers as a refusal with a reason, and ignores earlier typing', async () => {
    const t = await setup([write, { text: 'Understood.' }]);
    await t.after('> ', 'make a file\ny');
    await t.after('[n]o', 'use b.txt instead');
    await t.after('Understood.');
    expect(t.api.requests[1].messages.at(-1).content).toContain('use b.txt instead');
    await expect(stat(path.join(t.root, 'a.txt'))).rejects.toThrow();
    await t.after('> ', '/exit');
    await t.done;
  });

  it('stops on Ctrl+C and returns to the prompt', async () => {
    const t = await setup([{ text: 'thinking about it', hang: true }]);
    await t.after('> ', 'go');
    await t.after('thinking about it');
    t.client.interrupt();
    await t.after('Stopped');
    await t.after('> ', '/exit');
    await t.done;
  });

  it('stops while waiting for approval', async () => {
    const t = await setup([write]);
    await t.after('> ', 'go');
    await t.after('[n]o');
    t.client.interrupt();
    await t.after('> ', '/exit');
    await t.done;
    await expect(stat(path.join(t.root, 'a.txt'))).rejects.toThrow();
  });

  it('confirms Full access', async () => {
    const t = await setup([]);
    await t.after('> ', '/mode full');
    await t.after('Type yes to confirm: ', 'y');
    await t.after('> ', '/mode');
    await t.after('Mode: manual');
    await t.after('> ', '/auto');
    await t.after('auto > ', '/effort low');
    await t.after('Effort: low');
    await t.after('auto > ', '/mode nonsense');
    await t.after('There is no mode "nonsense"');
    await t.after('auto > ', '/memory add Prefers tabs');
    await t.after('Prefers tabs');
    await t.after('> ', '/exit');
    await t.done;
  });

  it('removes control sequences', async () => {
    expect(plain('a\x1b[31mred\x1b[0m\x1b]0;title\x07\x9b2Jb\rc\x08\u202e\td\n')).toBe('aredbc\td\n');
    const t = await setup([{ text: 'x\x1b[2J\x1b]52;c;cHduZWQ=\x07y' }]);
    await t.after('> ', 'go');
    await t.after('xy');
    expect(t.screen()).not.toContain('\x1b');
    await t.after('> ', '/exit');
    await t.done;
  });
});

describe('scripted use', () => {
  async function once(replies: Reply[], mode: Mode = 'ask') {
    const root = await tempDir();
    const api = await fakeApi(replies);
    const core = await testCore({ baseUrl: api.baseUrl });
    const output = new PassThrough();
    const code = await runOnce(core, root, 'go', mode, output);
    return { root, api, code, text: String(output.read() ?? '') };
  }

  it('refuses what needs approval and carries on', async () => {
    const t = await once([write, { text: 'Could not write.' }]);
    expect([t.code, t.text]).toEqual([0, 'Could not write.\n']);
    await expect(stat(path.join(t.root, 'a.txt'))).rejects.toThrow();
  });

  it('applies edits when allowed, and reports failure in the exit code', async () => {
    const ok = await once([write, { text: 'Done.' }], 'edits');
    expect(await readFile(path.join(ok.root, 'a.txt'), 'utf8')).toBe('new line');
    expect((await once([{ status: 401 }])).code).toBe(1);
    await writeFile(path.join(ok.root, 'x'), '');
  });
});
