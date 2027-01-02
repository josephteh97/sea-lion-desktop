// Installs the pip package of the terminal agent into an empty environment and uses it. Run with `npm run test:pip`.
import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { access, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { startFakeApi } from '../fake-api.ts';

const run = promisify(execFile);
const temp = await mkdtemp(path.join(os.tmpdir(), 'sealion-cli-'));
const release = path.resolve('release');
const { version } = JSON.parse(await readFile('package.json', 'utf8'));
const archive = path.join(release, `sealion_agent-${version}-py3-none-any.whl`);
await access(archive).catch(() => assert.fail('run "npm run package:pip" first'));
const windows = process.platform === 'win32';
await run('python', ['-m', 'venv', path.join(temp, 'env')]);
const programs = path.join(temp, 'env', windows ? 'Scripts' : 'bin');
await run(path.join(programs, 'python'), ['-m', 'pip', 'install', '--quiet', '--disable-pip-version-check', archive]);
const entry = path.join(programs, 'sealion');

const api = await startFakeApi((body) =>
  body.messages.at(-1).role === 'tool' ? { text: 'Created it.' } : { tools: [{ name: 'Write', args: { path: 'made.txt', content: 'by cli' } }] });
// Only the Node.js that pip installed may be used.
const PATH = (process.env.PATH ?? '').split(path.delimiter).filter((dir) => dir !== path.dirname(process.execPath)).join(path.delimiter);
const env = { ...Object.fromEntries(Object.entries(process.env).filter(([name]) => name.toUpperCase() !== 'PATH')), PATH, SEALION_DATA_DIR: path.join(temp, 'data') };
const project = await mkdtemp(path.join(temp, 'project-'));
const cli = (args, input = '') => new Promise((resolve) => {
  const child = spawn(entry, args, { cwd: project, env });
  let output = '';
  for (const stream of [child.stdout, child.stderr]) stream.on('data', (data) => (output += data));
  child.on('close', (code) => resolve({ code, output }));
  child.stdin.end(input);
});

try {
  assert.match((await cli(['--version'])).output, /^\d+\.\d+\.\d+\s*$/);
  const missing = await cli(['-p', 'x']);
  assert.deepEqual([missing.code, /sealion login/.test(missing.output)], [1, true]);
  assert.equal((await cli(['login'], 'sk-test\n')).code, 0);
  if (process.platform !== 'win32') assert.equal((await stat(path.join(temp, 'data/settings.json'))).mode & 0o077, 0, 'the key file must be private');

  const file = path.join(temp, 'data/settings.json');
  const saved = JSON.parse(await readFile(file, 'utf8'));
  saved.settings.baseUrl = api.baseUrl;
  await writeFile(file, JSON.stringify(saved));
  const made = await cli(['-p', 'make a file', '--mode', 'edits']);
  assert.deepEqual([made.code, made.output.trim()], [0, 'Created it.']);
  assert.equal(await readFile(path.join(project, 'made.txt'), 'utf8'), 'by cli');

  // Leaving right after a request once crashed Node on Windows, though not every time.
  for (let i = 0; i < 8; i++) assert.deepEqual(await cli(['-p', 'again', '--mode', 'edits']).then((r) => [r.code, r.output.trim()]), [0, 'Created it.']);

  // PTY_PYTHON names a Python with pywinpty, for running this on Windows.
  if (!windows || process.env.PTY_PYTHON) {
    const names = await startFakeApi([], ['first/Alpha', 'second/Beta', 'third/Gamma']);
    const before = await readFile(file, 'utf8');
    const listed = JSON.parse(before);
    Object.assign(listed.settings, { baseUrl: names.baseUrl, model: 'first/Alpha' });
    await writeFile(file, JSON.stringify(listed));
    const command = windows ? `${entry}.exe` : entry;
    const { stdout } = await run(process.env.PTY_PYTHON ?? 'python3', [path.resolve('tests/e2e/terminal.py'), command, project], { env, timeout: 120_000 })
      .finally(() => names.close());
    console.log(stdout.trim());
    assert.equal(JSON.parse(await readFile(file, 'utf8')).settings.model, 'second/Beta');
    await writeFile(file, before);
  }

  const server = spawn(entry, ['serve', '--port', '0'], { cwd: project, env });
  const link = await new Promise((resolve, reject) => {
    let output = '';
    server.stdout.on('data', (data) => {
      output += data;
      const found = /http:\/\/localhost:\d+\/login\.html#[\w-]+/.exec(output);
      if (found) resolve(new URL(found[0]));
    });
    server.once('close', () => reject(new Error(`The server stopped: ${output}`)));
  });
  const login = await fetch(`${link.origin}/login`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: link.origin }, body: JSON.stringify({ token: link.hash.slice(1) }) });
  const page = await fetch(link.origin, { headers: { Cookie: login.headers.get('set-cookie') } });
  assert.match(await page.text(), /<div id="root">/);
  const call = await fetch(`${link.origin}/api`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: link.origin, Cookie: login.headers.get('set-cookie') }, body: JSON.stringify({ method: 'listModels', args: [] }) });
  assert.equal((await call.json()).ok.length, 1);
  const shell = await fetch(`${link.origin}/api`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: link.origin, Cookie: login.headers.get('set-cookie') }, body: JSON.stringify({ method: 'termOpen', args: [] }) });
  assert.equal(shell.status, 400, 'shells must not be offered');
  server.removeAllListeners('close');
  const closed = new Promise((resolve) => server.once('close', resolve));
  // On Windows the launcher and the agent are separate processes.
  if (windows) await run('taskkill', ['/PID', String(server.pid), '/T', '/F']);
  else server.kill();
  await closed;
  console.log('Terminal agent test passed.');
} finally {
  api.close();
  await rm(temp, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }).catch(() => {});
}
