import { execFile } from 'node:child_process';
import { existsSync, realpathSync, statSync } from 'node:fs';
import { mkdir, readFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { SandboxStatus } from '../../shared/types.ts';
import { writeAtomic } from '../files.ts';
import { onPath } from './system.ts';

export interface Launch {
  file: string;
  args: string[];
  env: Record<string, string | undefined>;
}

const run = (file: string, args: string[]) =>
  new Promise<{ ok: boolean; output: string }>((resolve) => {
    execFile(file, args, { windowsHide: true, timeout: 60_000 }, (error, stdout, stderr) => resolve({ ok: !error, output: `${stdout}${stderr}`.trim() || (error ? `code ${error.code}` : '') }));
  });

/** Folders and files in the home folder that hold credentials. */
const SECRETS = [
  '.ssh', '.gnupg', '.aws', '.azure', '.kube', '.docker', '.password-store', '.config/gh', '.config/gcloud', '.config/op', '.local/share/keyrings',
  '.mozilla', '.config/google-chrome', '.config/chromium', '.netrc', '.git-credentials', '.npmrc', '.pypirc', '.config/git/credentials',
];

/** Builds the bubblewrap command line. Later mounts cover earlier ones, so the order matters. */
export function bubblewrapArgs(options: {
  root: string; cache: string; network: boolean; hide: string[]; home: string; exists(file: string): boolean; isDirectory(file: string): boolean;
}): string[] {
  const { root, cache, network, hide, home, exists, isDirectory } = options;
  const args = [
    '--die-with-parent', '--new-session', '--unshare-pid', '--unshare-ipc', '--unshare-uts', ...(network ? [] : ['--unshare-net']),
    '--ro-bind', '/', '/', '--dev', '/dev', '--proc', '/proc', '--tmpfs', '/tmp',
    // Sockets here reach Docker, D-Bus, the keyring and the SSH agent, any of which would undo the sandbox.
    '--tmpfs', '/run',
  ];
  for (const resolver of ['/run/systemd/resolve', '/run/resolvconf', '/run/NetworkManager/resolv.conf']) {
    if (exists(resolver)) args.push('--ro-bind', resolver, resolver);
  }
  args.push('--bind', cache, cache, '--bind', root, root);
  for (const name of ['.git/hooks', '.git/config', '.sealion']) {
    const file = path.posix.join(root, name);
    if (exists(file)) args.push('--ro-bind', file, file);
  }
  for (const file of [...SECRETS.map((name) => path.posix.join(home, name)), ...hide]) {
    if (!exists(file) || root === file || root.startsWith(`${file}/`)) continue;
    args.push(...(isDirectory(file) ? ['--tmpfs', file] : ['--ro-bind', '/dev/null', file]));
  }
  return [...args, '--chdir', root, '--'];
}

/** A project that contains the home folder or a whole drive would leave nothing protected. */
export function isTooBroad(root: string): boolean {
  const relative = path.relative(root, realpathSync(os.homedir()));
  return path.dirname(root) === root || relative === '' || (!relative.startsWith('..') && !path.isAbsolute(relative));
}

export class Sandbox {
  private found?: Promise<SandboxStatus>;
  private prepared = new Map<string, Promise<string | null>>();
  private readonly cache: string;

  /**
   * @param dataDir where the app keeps its data; hidden from commands on Linux
   * @param helper the Windows helper program
   */
  constructor(private readonly dataDir: string, private readonly helper: string) {
    this.cache = process.platform === 'win32'
      ? path.join(os.homedir(), 'AppData', 'LocalLow', 'sealion-sandbox')
      : path.join(process.env.XDG_CACHE_HOME ?? path.join(os.homedir(), '.cache'), 'sealion-sandbox');
  }

  status(): Promise<SandboxStatus> {
    return (this.found ??= this.detect());
  }

  private async detect(): Promise<SandboxStatus> {
    if (process.platform === 'win32') {
      const probe = await run(this.helper, [path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'cmd.exe'), '/c', 'exit 0']);
      return probe.ok
        ? { kind: 'low-integrity', detail: 'Commands can change only the project folder. They can still read your files and use the network.' }
        : { kind: 'none', detail: `The sandbox could not start on this computer (${probe.output.split('\n')[0].slice(0, 150)}).` };
    }
    if (process.platform !== 'linux') return { kind: 'none', detail: 'There is no sandbox for this operating system.' };
    const bwrap = onPath('bwrap');
    if (!bwrap) return { kind: 'none', detail: 'Install the "bubblewrap" package to run commands in a sandbox.' };
    const probe = await run(bwrap, ['--ro-bind', '/', '/', '--dev', '/dev', '--proc', '/proc', '--unshare-pid', '--unshare-net', '--', '/bin/true']);
    return probe.ok
      ? { kind: 'bubblewrap', detail: 'Commands can change only the project folder, and cannot see common credential files or system services.' }
      : { kind: 'none', detail: `bubblewrap is installed but this system blocks it (${probe.output.split('\n')[0].slice(0, 150)}). See SECURITY.md.` };
  }

  /** Makes the project usable from inside the sandbox. Returns the reason if that is impossible. */
  prepare(root: string): Promise<string | null> {
    let ready = this.prepared.get(root);
    if (!ready) {
      ready = this.prepareOnce(root);
      this.prepared.set(root, ready);
      void ready.then((problem) => problem && this.prepared.delete(root));
    }
    return ready;
  }

  private async prepareOnce(root: string): Promise<string | null> {
    if (isTooBroad(root)) return 'The project folder contains your whole home folder or drive, so a sandbox would protect nothing.';
    await mkdir(path.join(this.cache, 'tmp'), { recursive: true });
    if (process.platform !== 'win32') return null;
    // The cache only ever holds what sandboxed commands put there.
    await run('icacls.exe', [this.cache, '/setintegritylevel', '(OI)(CI)L', '/Q']);
    let labelled = await run('icacls.exe', [root, '/setintegritylevel', '(OI)(CI)L', '/Q']);
    if (!labelled.ok) {
      // The owner may lack the right to change labels, but may always grant it to themself.
      await run('icacls.exe', [root, '/grant', `${os.userInfo().username}:(OI)(CI)F`, '/Q']);
      labelled = await run('icacls.exe', [root, '/setintegritylevel', '(OI)(CI)L', '/Q']);
    }
    // As on Linux, commands may not change what makes other programs run code.
    for (const name of ['.git/hooks', '.git/config', '.sealion']) {
      const file = path.join(root, name);
      if (existsSync(file)) await run('icacls.exe', [file, '/setintegritylevel', statSync(file).isDirectory() ? '(OI)(CI)M' : 'M', '/Q']);
    }
    if (!labelled.ok) return 'Windows did not allow this folder to be set up for the sandbox.';
    const roots = await this.labelled();
    if (!roots.includes(root)) await writeAtomic(this.labelFile, JSON.stringify([...roots, root]));
    return null;
  }

  private get labelFile(): string {
    return path.join(this.dataDir, 'sandbox-folders.json');
  }

  private labelled = async (): Promise<string[]> => JSON.parse(await readFile(this.labelFile, 'utf8').catch(() => '[]'));

  /** Undoes the folder labels when the user turns the sandbox off. */
  async release(): Promise<void> {
    this.prepared.clear();
    if (process.platform !== 'win32') return;
    for (const root of await this.labelled()) {
      if (existsSync(root)) await run('icacls.exe', [root, '/setintegritylevel', '(OI)(CI)M', '/Q']);
    }
    await writeAtomic(this.labelFile, '[]');
  }

  wrap(command: Launch, root: string, network: boolean): Launch {
    const { cache } = this;
    const env = {
      ...command.env, npm_config_cache: path.join(cache, 'npm'), PIP_CACHE_DIR: path.join(cache, 'pip'), XDG_CACHE_HOME: path.join(cache, 'xdg'),
      GOCACHE: path.join(cache, 'go'), SEALION_SANDBOX: '1',
    };
    if (process.platform === 'win32') {
      const temp = path.join(cache, 'tmp');
      return { file: this.helper, args: [command.file, ...command.args], env: { ...env, TEMP: temp, TMP: temp } };
    }
    const args = bubblewrapArgs({
      root, cache, network, home: os.homedir(), hide: [this.dataDir],
      exists: existsSync, isDirectory: (file) => statSync(file).isDirectory(),
    });
    return {
      file: onPath('bwrap')!, args: [...args, command.file, ...command.args],
      env: { ...env, TMPDIR: '/tmp', DBUS_SESSION_BUS_ADDRESS: undefined, SSH_AUTH_SOCK: undefined, XDG_RUNTIME_DIR: undefined, DOCKER_HOST: undefined },
    };
  }
}
