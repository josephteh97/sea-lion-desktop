import { execFileSync } from 'node:child_process';
import { chmod, mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { commandDir, expandCommand, git, grep, listCommands, listFiles, matchGlob, mentionsIn, rankFiles } from '../../src/main/agent/project.ts';
import { clip, runCommand } from '../../src/main/agent/shell.ts';
import { planTool, toolSchemas, type ToolContext } from '../../src/main/agent/tools.ts';
import { fetchPage, htmlToText, isPublicAddress } from '../../src/main/agent/web.ts';
import { onCleanup, tempDir, until } from './helpers.ts';

const context = (root: string): ToolContext => ({
  root, signal: new AbortController().signal, seen: new Map(), background: new Map(),
  saveSnapshot: async () => {}, setTodos: () => {}, research: async () => '', search: async () => '', skill: async () => '',
  remember: async () => '', forget: async () => '', pastChats: () => '', external: false, isKnown: () => false,
  contain: async () => ({ options: async () => ({}) }),
});
const use = async (name: string, args: unknown, ctx: ToolContext) => (await planTool(name, JSON.stringify(args), ctx)).run(ctx);
const windows = process.platform === 'win32';

describe('file tools', () => {
  it('reads with line numbers and a continuation hint', async () => {
    const root = await tempDir();
    await writeFile(path.join(root, 'a.txt'), 'one\ntwo\nthree');
    expect(await use('Read', { path: 'a.txt', offset: 2, limit: 1 }, context(root))).toBe('2\ttwo\n[1 more lines. Continue with offset 3.]');
  });

  it('edits exact text, keeps CRLF, and shows a clean diff', async () => {
    const root = await tempDir();
    const file = path.join(root, 'a.txt');
    await writeFile(file, 'one\r\ntwo\r\nthree\r\n');
    const ctx = context(root);
    await use('Read', { path: 'a.txt' }, ctx);
    const plan = await planTool('Edit', JSON.stringify({ path: 'a.txt', old_text: 'one\ntwo', new_text: 'one\n2\n$&' }), ctx);
    expect(plan.diff).toContain('-two\n+2\n+$&\n three');
    await plan.run(ctx);
    expect(await readFile(file, 'utf8')).toBe('one\r\n2\r\n$&\r\nthree\r\n');
  });

  it('refuses ambiguous, unread and stale edits without touching the file', async () => {
    const root = await tempDir();
    const file = path.join(root, 'a.txt');
    await writeFile(file, 'x x');
    const ctx = context(root);
    const edit = { path: 'a.txt', old_text: 'x', new_text: 'y' };
    await expect(use('Edit', edit, ctx)).rejects.toThrow('Read a.txt before');
    await use('Read', { path: 'a.txt' }, ctx);
    await expect(use('Edit', edit, ctx)).rejects.toThrow('occurs 2 times');
    expect(await readFile(file, 'utf8')).toBe('x x');
    const waiting = await planTool('Edit', JSON.stringify({ ...edit, replace_all: true }), ctx);
    await writeFile(file, 'x changed');
    await expect(waiting.run(ctx)).rejects.toThrow('changed while waiting');
    await expect(use('Edit', { ...edit, replace_all: true }, ctx)).rejects.toThrow('changed since you read it');
    expect(await readFile(file, 'utf8')).toBe('x changed');
  });

  it.skipIf(windows)('keeps the executable bit', async () => {
    const root = await tempDir();
    const file = path.join(root, 'run.sh');
    await writeFile(file, 'echo a');
    await chmod(file, 0o755);
    const ctx = context(root);
    await use('Read', { path: 'run.sh' }, ctx);
    await use('Write', { path: 'run.sh', content: 'echo b' }, ctx);
    expect((await stat(file)).mode & 0o111).toBe(0o111);
  });

  it('creates files in new folders and lists them', async () => {
    const root = await tempDir();
    const ctx = context(root);
    expect(await use('Write', { path: 'src/deep/a.ts', content: 'a\nb\n' }, ctx)).toBe('Created src/deep/a.ts (+2 -0)');
    expect(await use('List', { path: 'src' }, ctx)).toBe('deep/');
  });

  it('rejects arguments that do not match the schema', async () => {
    const ctx = context(await tempDir());
    await expect(planTool('Read', '{"path":3}', ctx)).rejects.toThrow('Invalid arguments');
    await expect(planTool('Read', '{oops', ctx)).rejects.toThrow('not valid JSON');
    await expect(planTool('Nope', '{}', ctx)).rejects.toThrow('no tool named');
  });

  it('publishes object schemas', () => {
    for (const tool of toolSchemas(() => true)) expect(tool.function.parameters).toMatchObject({ type: 'object' });
  });
});

describe('search', () => {
  it('honours .gitignore in a repository and never runs a configured program', async () => {
    const root = await tempDir();
    execFileSync('git', ['init', '-q'], { cwd: root });
    await writeFile(path.join(root, '.gitignore'), 'secret.txt\n');
    await writeFile(path.join(root, 'secret.txt'), '');
    await writeFile(path.join(root, 'ไทย.txt'), '');
    execFileSync('git', ['config', 'core.fsmonitor', 'echo pwned > pwned.txt; false'], { cwd: root });
    expect(await listFiles(root)).toEqual(['.gitignore', 'ไทย.txt']);
    await git(root, ['status']);
    expect(await listFiles(root)).not.toContain('pwned.txt');
  });

  it('skips dependency folders outside a repository', async () => {
    const root = await tempDir();
    await mkdir(path.join(root, 'node_modules/x'), { recursive: true });
    await writeFile(path.join(root, 'node_modules/x/i.js'), '');
    await writeFile(path.join(root, 'a.js'), 'const Hello = 1;');
    expect(await listFiles(root)).toEqual(['a.js']);
    expect(await use('Grep', { pattern: 'hello', ignore_case: true }, context(root))).toBe('a.js:1: const Hello = 1;');
  });

  it('matches globs and ranks names first', () => {
    const files = ['a.ts', 'src/b.ts', 'src/c/d.ts', 'src/e.js'];
    expect(matchGlob(files, '*.ts')).toEqual(['a.ts', 'src/b.ts', 'src/c/d.ts']);
    expect(matchGlob(files, 'src/**/*.ts')).toEqual(['src/b.ts', 'src/c/d.ts']);
    expect(rankFiles(['src/app/x.ts', 'lib/app.ts'], 'app')).toEqual(['lib/app.ts', 'src/app/x.ts']);
  });

  it('stops a runaway pattern', async () => {
    const root = await tempDir();
    await writeFile(path.join(root, 'a'), `${'a'.repeat(40)}!`);
    await expect(grep(root, ['a'], '^(a+)+$', false, new AbortController().signal, 10, 500)).rejects.toThrow('too long');
  });
});

describe('shell', () => {
  const run = (command: string, root: string, seconds = 30, signal = new AbortController().signal) => runCommand(command, root, seconds, signal);

  it('returns output, Unicode and the exit code', async () => {
    const root = await tempDir();
    const result = await run(`echo "สวัสดี 'x' $(1+1)"; node -e "process.exit(3)"`.replace('$(1+1)', windows ? '$(1+1)' : '$((1+1))'), root);
    expect(result).toEqual({ output: `สวัสดี 'x' 2`, code: 3 });
  });

  it('kills child processes on timeout and on stop', async () => {
    const root = await tempDir();
    await writeFile(path.join(root, 'child.js'), `const fs=require('fs');fs.writeFileSync('started','');setInterval(()=>fs.writeFileSync('beat',String(Date.now())),50)`);
    const alive = async () => {
      const read = () => readFile(path.join(root, 'beat'), 'utf8').catch(() => '');
      const before = await read();
      await new Promise((resolve) => setTimeout(resolve, 400));
      return before !== (await read());
    };
    const controller = new AbortController();
    const stopped = run('node child.js', root, 30, controller.signal);
    stopped.catch(() => {});
    await until(() => stat(path.join(root, 'beat')).catch(() => null));
    controller.abort(new Error('Stopped'));
    await expect(stopped).rejects.toThrow('Stopped');
    await until(async () => !(await alive()));
    expect((await run('node child.js', root, 3)).code).toBe('timeout');
    await until(async () => !(await alive()));
  });

  it('keeps both ends of long output', () => {
    expect(clip(`start${'x'.repeat(100)}end`, 20)).toMatch(/^start[\s\S]*omitted[\s\S]*end$/);
  });
});

describe('web fetch', () => {
  it.each(['127.0.0.1', '10.1.2.3', '172.31.0.1', '192.168.1.1', '169.254.169.254', '100.64.0.1', '0.0.0.0', '::1', '::ffff:127.0.0.1', 'fe80::1', 'fd00::1', '2002:7f00:1::'])(
    'treats %s as private', (address) => expect(isPublicAddress(address)).toBe(false));
  it.each(['1.1.1.1', '172.32.0.1', '2606:4700::1111'])('treats %s as public', (address) => expect(isPublicAddress(address)).toBe(true));

  it('refuses local servers by address, by name and in odd notations', async () => {
    let hits = 0;
    const server = http.createServer((_, response) => {
      hits++;
      response.end('secret');
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    onCleanup(() => server.close());
    const { port } = server.address() as AddressInfo;
    for (const host of ['127.0.0.1', 'localhost', '2130706433', '0x7f.1', '[::1]']) {
      await expect(fetchPage(`http://${host}:${port}/`, new AbortController().signal)).rejects.toThrow('private or local');
    }
    expect(hits).toBe(0);
  });

  it('turns HTML into text', () => {
    expect(htmlToText('<head><title>x</title></head><h2>Hi &amp; bye</h2><script>bad()</script><ul><li>a<li>b</ul><p>&#x41;&#66;</p>'))
      .toBe('## Hi & bye\n\n- a\n- bAB');
  });
});

describe('slash commands and mentions', () => {
  it('expands custom commands', async () => {
    const root = await tempDir();
    await mkdir(path.join(root, '.sealion/commands'), { recursive: true });
    await writeFile(path.join(root, '.sealion/commands/review.md'), '---\ndescription: Review an area\n---\nReview $ARGUMENTS now');
    expect(await listCommands([commandDir(root)])).toEqual([{ name: 'review', description: 'Review an area' }]);
    expect(await expandCommand([commandDir(root)], '/review auth $& code')).toBe('Review auth $& code now');
    expect(await expandCommand([commandDir(root)], '/unknown x')).toBeNull();
    expect(await expandCommand([commandDir(root)], '/etc/passwd')).toBeNull();
    expect(await expandCommand([commandDir(root)], '/init')).toContain('SEALION.md');
  });

  it('finds mentions but not email addresses', () => {
    expect(mentionsIn('see @src/a.ts, @"my file.txt" and me@example.com')).toEqual(['my file.txt', 'src/a.ts'].reverse());
  });
});
