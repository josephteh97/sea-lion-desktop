import { chmod, realpath } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import { Writable } from 'node:stream';
import { text as readAll } from 'node:stream/consumers';
import { parseArgs } from 'node:util';
import { createApi, webDesktop } from '../main/api.ts';
import { createCore, type Core } from '../main/core.ts';
import { RemoteServer } from '../main/remote.ts';
import type { Vault } from '../main/settings.ts';
import { Client, parseEffort, parseMode, runOnce } from './client.ts';

const USAGE = `sealion: a coding agent for the terminal, using SEA-LION

  sealion [folder]            work on a project
  sealion -p "prompt"         run one prompt and print the answer
  sealion login               save an API key
  sealion serve               serve the full interface to a browser or phone
  sealion hooks trust         allow the hooks in this project

Options
  -p, --print <prompt>   text on standard input is added to the prompt
  -c, --continue         continue the latest session in this folder
      --mode <mode>      manual (default), plan, edits, auto or full
      --effort <level>   off, low, medium or high, from now on
      --model <id>       use another model from now on
      --port <port>      for serve (default 8722)
      --host <address>   for serve (default 127.0.0.1, this computer only)
  -h, --help
  -v, --version

The key can also come from the SEALION_API_KEY environment variable.`;

/**
 * Servers often have no keyring. Like other command-line tools, keep the key in a file
 * that only the user can read; the encoding below is not protection and is not presented as such.
 */
const fileVault: Vault = {
  kind: 'file',
  isEncryptionAvailable: () => true,
  encryptString: (text) => Buffer.from(text),
  decryptString: (data) => data.toString(),
};

const dataDir = () => {
  if (process.env.SEALION_DATA_DIR) return path.resolve(process.env.SEALION_DATA_DIR);
  if (process.platform === 'win32') return path.join(process.env.APPDATA ?? os.homedir(), 'sealion-cli');
  return path.join(process.env.XDG_DATA_HOME ?? path.join(os.homedir(), '.local', 'share'), 'sealion-cli');
};

async function readSecret(prompt: string): Promise<string> {
  if (!process.stdin.isTTY) return (await readAll(process.stdin)).trim();
  process.stdout.write(prompt);
  const silent = new Writable({ write: (_chunk, _encoding, done) => done() });
  const reader = readline.createInterface({ input: process.stdin, output: silent, terminal: true });
  const value = await new Promise<string>((resolve) => {
    reader.question('', resolve);
    reader.on('SIGINT', () => resolve(''));
  });
  reader.close();
  process.stdout.write('\n');
  return value.trim();
}

async function serve(core: Core, dir: string, host: string, port: number): Promise<void> {
  const artifacts = new Map<string, string>();
  // The terminal needs a native module, which may be missing on unusual systems.
  const terminals = await import('../main/terminal.ts').then(({ Terminals }) => new Terminals(core.emit), () => null);
  const missing = () => {
    throw new Error('Terminals are not available on this server.');
  };
  const api = createApi({
    core, artifacts, artifactUrl: (key) => `/artifact/${key}`, desktop: webDesktop(),
    terminals: terminals ?? { shells: () => [], open: missing, write: missing, resize: missing, close: missing },
  });
  const server = new RemoteServer({
    api, artifacts, rendererDir: path.join(import.meta.dirname, '../renderer'), tokenFile: path.join(dir, 'remote-token'), subscribe: core.subscribe,
  });
  await server.start(host, port);
  const { lan, links } = server.status();
  console.log('SEA-LION is running. Open one of these addresses, and keep them private: they give full control of this account.\n');
  for (const link of links) console.log(`  ${link}`);
  console.log(lan
    ? '\nWarning: this connection is not encrypted. Use it only over a VPN such as Tailscale or WireGuard, or behind an HTTPS proxy.'
    : `\nOnly this computer can connect. From another one, use: ssh -L ${port}:localhost:${port} ${os.userInfo().username}@${os.hostname()}`);
  await new Promise<void>((resolve) => {
    process.once('SIGINT', () => resolve());
    process.once('SIGTERM', () => resolve());
  });
  terminals?.closeAll();
  await server.stop();
}

async function main(): Promise<number> {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      print: { type: 'string', short: 'p' }, continue: { type: 'boolean', short: 'c' }, mode: { type: 'string', default: 'manual' }, effort: { type: 'string' }, model: { type: 'string' },
      host: { type: 'string', default: '127.0.0.1' }, port: { type: 'string', default: '8722' },
      help: { type: 'boolean', short: 'h' }, version: { type: 'boolean', short: 'v' },
    },
  });
  if (values.help) return console.log(USAGE), 0;
  if (values.version) return console.log(__APP_VERSION__), 0;
  const mode = parseMode(values.mode);
  const effort = values.effort === undefined ? undefined : parseEffort(values.effort);
  const [command, extra] = positionals;

  const dir = dataDir();
  const core = await createCore({ dataDir: dir, vault: fileVault, fetch, sandboxHelper: path.join(import.meta.dirname, '../../build/bin/sealion-sandbox.exe') });
  if (process.platform !== 'win32') await chmod(dir, 0o700);
  try {
    if (command === 'login') {
      const key = await readSecret('SEA-LION API key (from https://playground.sea-lion.ai): ');
      if (!key) throw new Error('No key was entered.');
      await core.settings.setSecret('api', key);
      console.log(`Saved in ${dir}, readable only by you.`);
      return 0;
    }
    if (effort) await core.settings.save({ effort });
    if (values.model) await core.settings.save({ model: values.model });
    if (command === 'serve') {
      const port = Number(values.port);
      if (!Number.isInteger(port) || port < 0 || port > 65_535) throw new Error('The port must be a number up to 65535.');
      core.start();
      await serve(core, dir, values.host, port);
      return 0;
    }
    const root = await realpath(command && command !== 'hooks' ? command : '.');
    if (command === 'hooks') {
      const project = await core.trust.read(root);
      for (const hook of project.hooks) console.log(`${hook.event}: ${hook.command}`);
      if (extra === 'trust' && project.version) {
        await core.trust.trust(root, project.version);
        console.log('Trusted. You will be asked again if they change.');
      }
      return 0;
    }
    const { apiKey, get } = core.settings;
    if (!apiKey() && new URL(get.call(core.settings).baseUrl).hostname === 'api.sea-lion.ai') throw new Error('Run "sealion login" first, or set SEALION_API_KEY.');
    await core.syncServers();
    core.startSync().catch((error: Error) => console.error(`Sync: ${error.message}`));
    const latest = values.continue ? core.store.list().filter((s) => s.project === root).sort((a, b) => b.updatedAt - a.updatedAt)[0] : undefined;
    const session = latest && core.store.get(latest.id);
    if (values.print !== undefined) {
      const piped = process.stdin.isTTY ? '' : (await readAll(process.stdin)).trim();
      process.once('SIGINT', () => core.store.all().forEach((s) => core.runner.stop(s.id)));
      return await runOnce(core, root, [values.print, piped].filter(Boolean).join('\n\n'), mode, process.stdout, session);
    }
    const tty = !!process.stdin.isTTY && !!process.stdout.isTTY;
    const client = new Client(core, { input: process.stdin, output: process.stdout, tty, color: tty && !process.env.NO_COLOR }, root, session, mode);
    process.on('SIGINT', () => client.interrupt());
    await client.run();
    return 0;
  } finally {
    await core.close();
  }
}

declare const __APP_VERSION__: string;

main().then(
  (code) => process.exit(code),
  (error: Error) => {
    console.error(error.message);
    process.exit(1);
  },
);
