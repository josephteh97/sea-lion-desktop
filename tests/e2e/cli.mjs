// Installs the packaged terminal client into an empty folder and uses it. Run with `npm run test:cli`.
import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { mkdtemp, readdir, readFile, rm, stat } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { startFakeApi } from '../fake-api.ts';

const run = promisify(execFile);
const temp = await mkdtemp(path.join(os.tmpdir(), 'sealion-cli-'));
const release = path.resolve('release');
const { version } = JSON.parse(await readFile('package.json', 'utf8'));
const archive = (await readdir(release)).find((name) => name === `sea-lion-cli-${version}.tgz`);
assert(archive, 'run "npm run package:cli" first');
const npm = process.env.npm_execpath;
await run(npm ? process.execPath : 'npm', [...(npm ? [npm] : []), 'install', '--prefix', temp, '--no-audit', '--no-fund', path.join(release, archive)]);
const entry = path.join(temp, 'node_modules/sea-lion-cli/bin/sealion.js');

const api = await startFakeApi((body) =>
  body.messages.at(-1).role === 'tool' ? { text: 'Created it.' } : { tools: [{ name: 'Write', args: { path: 'made.txt', content: 'by cli' } }] });
const env = { ...process.env, SEALION_DATA_DIR: path.join(temp, 'data') };
const project = await mkdtemp(path.join(temp, 'project-'));
const cli = (args, input = '') => new Promise((resolve) => {
  const child = spawn(process.execPath, [entry, ...args], { cwd: project, env });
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
  await (await import('node:fs/promises')).writeFile(file, JSON.stringify(saved));
  const made = await cli(['-p', 'make a file', '--mode', 'edits']);
  assert.deepEqual([made.code, made.output.trim()], [0, 'Created it.']);
  assert.equal(await readFile(path.join(project, 'made.txt'), 'utf8'), 'by cli');

  const server = spawn(process.execPath, [entry, 'serve', '--port', '0'], { cwd: project, env });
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
  const shells = await fetch(`${link.origin}/api`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: link.origin, Cookie: login.headers.get('set-cookie') }, body: JSON.stringify({ method: 'listShells', args: [] }) });
  assert((await shells.json()).ok.length > 0, 'terminals should be available');
  server.removeAllListeners('close');
  const closed = new Promise((resolve) => server.once('close', resolve));
  server.kill();
  await closed;
  console.log('Terminal client test passed.');
} finally {
  api.close();
  await rm(temp, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }).catch(() => {});
}
