import { execFileSync } from 'node:child_process';
import { mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { bubblewrapArgs, isTooBroad, Sandbox } from '../../src/main/agent/sandbox.ts';
import { runCommand } from '../../src/main/agent/shell.ts';
import { onCleanup, sandboxHelper, tempDir, until } from './helpers.ts';

const windows = process.platform === 'win32';
const linux = process.platform === 'linux';

async function setup(network = true) {
  const base = await tempDir();
  const root = path.join(base, 'my project');
  await mkdir(path.join(root, 'sub'), { recursive: true });
  await writeFile(path.join(root, 'sub', 'old.txt'), 'old');
  const sandbox = new Sandbox(path.join(base, 'data'), sandboxHelper);
  await mkdir(path.join(base, 'data'));
  expect(await sandbox.prepare(root)).toBeNull();
  const signal = new AbortController().signal;
  const run = (command: string, stop = signal) => runCommand(command, root, 40, stop, undefined, { wrap: (launch) => sandbox.wrap(launch, root, network) });
  return { base, root, sandbox, run };
}
const node = (code: string) => `node -e "${code}"`;

describe.runIf(windows || linux)('sandbox', () => {
  it('is available on this system', async () => {
    const status = await new Sandbox(await tempDir(), sandboxHelper).status();
    expect(status.kind, status.detail).toBe(windows ? 'low-integrity' : 'bubblewrap');
  });

  it('allows project changes, blocks others, and passes on exit codes', async () => {
    const { base, root, run } = await setup();
    // On Linux the sandbox has a /tmp of its own, so a write there appears to work but never leaves it.
    const outside = path.join(base, 'outside.txt');
    await writeFile(outside, 'safe');
    const escape = path.join(os.homedir(), `sealion-escape-${process.pid}.txt`);
    onCleanup(() => rm(escape, { force: true }));
    const attempt = (file: string, tag: string) => `try{fs.writeFileSync(${JSON.stringify(file).replaceAll('"', "'")},'x');console.log('${tag} wrote')}catch{console.log('${tag} blocked')}`;
    await writeFile(path.join(root, 'try.cjs'), [
      "const fs=require('fs');", attempt('sub/old.txt', 'existing'), attempt('new.txt', 'new'), attempt(outside, 'outside'), attempt(escape, 'home'), 'process.exit(3);',
    ].join('\n'));
    const { output, code } = await run('node try.cjs');
    expect(output.split(/\r?\n/)).toEqual(['existing wrote', 'new wrote', linux ? 'outside wrote' : 'outside blocked', 'home blocked']);
    expect(code).toBe(3);
    expect(await readFile(outside, 'utf8')).toBe('safe');
    await expect(stat(escape)).rejects.toThrow();
  });

  it('protects git hooks and settings from commands', async () => {
    const base = await tempDir();
    const root = path.join(base, 'repo');
    await mkdir(path.join(root, '.git', 'hooks'), { recursive: true });
    await writeFile(path.join(root, '.git', 'config'), 'mine');
    await mkdir(path.join(root, '.sealion'));
    const sandbox = new Sandbox(path.join(base, 'data'), sandboxHelper);
    await mkdir(path.join(base, 'data'));
    expect(await sandbox.prepare(root)).toBeNull();
    await writeFile(path.join(root, 'try.cjs'), `const fs = require('fs');
for (const f of ['.git/hooks/pre-commit', '.git/config', '.sealion/hooks.json', '.git/index']) try { fs.writeFileSync(f, 'x'); console.log('wrote', f); } catch { console.log('blocked', f); }`);
    const { output } = await runCommand('node try.cjs', root, 40, new AbortController().signal, undefined, { wrap: (launch) => sandbox.wrap(launch, root, true) });
    expect(output.split(/\r?\n/)).toEqual(['blocked .git/hooks/pre-commit', 'blocked .git/config', 'blocked .sealion/hooks.json', 'wrote .git/index']);
    expect(await readFile(path.join(root, '.git', 'config'), 'utf8')).toBe('mine');
  });

  it('lets git and temporary files work', async () => {
    const { run } = await setup();
    const { output, code } = await run(`git init -q; git add -A; git status --short; ${node("const p=require('path').join(require('os').tmpdir(),'t'+process.pid);require('fs').writeFileSync(p,'');require('fs').rmSync(p);console.log('temp ok')")}`);
    expect(output).toContain('A  sub/old.txt');
    expect(output).toContain('temp ok');
    expect(code).toBe(0);
  });

  it('stops everything inside when the command is stopped', async () => {
    const { root, run } = await setup();
    await writeFile(path.join(root, 'beat.cjs'), "require('child_process').spawn(process.execPath,['-e',\"setInterval(()=>require('fs').writeFileSync('beat',''+Date.now()),50)\"],{stdio:'inherit'});setInterval(()=>{},1000)");
    const controller = new AbortController();
    const running = run('node beat.cjs', controller.signal);
    running.catch(() => {});
    const read = () => readFile(path.join(root, 'beat'), 'utf8').catch(() => '');
    await until(read);
    controller.abort(new Error('Stopped'));
    await expect(running).rejects.toThrow('Stopped');
    await until(async () => {
      const before = await read();
      await new Promise((resolve) => setTimeout(resolve, 300));
      return before === (await read());
    });
  });

  it.runIf(windows)('sets up folders without full control, and undoes it when turned off', async () => {
    const base = await tempDir();
    const root = path.join(base, 'limited');
    await mkdir(root);
    const user = os.userInfo().username;
    execFileSync('icacls.exe', [root, '/inheritance:r', '/grant', `${user}:(OI)(CI)M`, '/Q'], { stdio: 'ignore' });
    const sandbox = new Sandbox(path.join(base, 'data'), sandboxHelper);
    const run = () => runCommand('Set-Content in.txt x', root, 40, new AbortController().signal, undefined, { wrap: (launch) => sandbox.wrap(launch, root, true) });
    expect(await sandbox.prepare(root)).toBeNull();
    expect((await run()).code).toBe(0);
    await sandbox.release();
    await rm(path.join(root, 'in.txt'));
    expect((await run()).code).not.toBe(0);
    await expect(stat(path.join(root, 'in.txt'))).rejects.toThrow();
  });

  it.runIf(linux)('hides credentials and system sockets, and protects git hooks', async () => {
    const { base, root, run } = await setup();
    await mkdir(path.join(root, '.git/hooks'), { recursive: true });
    await writeFile(path.join(base, 'data', 'settings.json'), 'KEY');
    const ssh = path.join(os.homedir(), '.ssh');
    await mkdir(ssh, { recursive: true });
    const marker = path.join(ssh, `sealion-test-${process.pid}`);
    await writeFile(marker, 'private');
    onCleanup(() => rm(marker, { force: true }));
    const { output } = await run(`ls -A ~/.ssh | wc -l; cat "${base}/data/settings.json" 2>&1 | grep -c KEY; ls /run/docker.sock /run/user 2>/dev/null | wc -l; touch .git/hooks/pre-commit 2>/dev/null || echo protected`);
    expect(output.split('\n')).toEqual(['0', '0', '0', 'protected']);
  });

  it.runIf(linux)('can block the network', async () => {
    const server = http.createServer((_, response) => response.end('hi'));
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    onCleanup(() => server.close());
    const fetchIt = node(`fetch('http://127.0.0.1:${(server.address() as AddressInfo).port}').then(()=>console.log('open'),()=>console.log('blocked'))`);
    expect((await (await setup(true)).run(fetchIt)).output).toBe('open');
    expect((await (await setup(false)).run(fetchIt)).output).toBe('blocked');
  });
});

describe('sandbox rules', () => {
  it('orders mounts so that protection comes last', () => {
    const args = bubblewrapArgs({
      root: '/home/u/app', cache: '/home/u/.cache/s', network: false, home: '/home/u', hide: ['/home/u/.local/share/app'],
      exists: () => true, isDirectory: (file) => !file.endsWith('.netrc'),
    }).join(' ');
    expect(args).toContain('--unshare-net');
    const order = ['--ro-bind / /', '--tmpfs /run', '--bind /home/u/app /home/u/app', '--ro-bind /home/u/app/.git/hooks', '--tmpfs /home/u/.ssh', '--ro-bind /dev/null /home/u/.netrc', '--tmpfs /home/u/.local/share/app'];
    const positions = order.map((part) => args.indexOf(part));
    expect(positions).not.toContain(-1);
    expect([...positions].sort((a, b) => a - b)).toEqual(positions);
  });

  it('refuses folders so broad that nothing would be protected', async () => {
    expect(isTooBroad(path.parse(os.homedir()).root)).toBe(true);
    expect(isTooBroad(os.homedir())).toBe(true);
    expect(isTooBroad(path.dirname(os.homedir()))).toBe(true);
    expect(isTooBroad(path.join(os.homedir(), 'code'))).toBe(false);
  });
});
