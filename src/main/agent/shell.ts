import { spawn, type ChildProcess } from 'node:child_process';
import path from 'node:path';
import type { Launch } from './sandbox.ts';
import { agentShell } from './system.ts';

const MAX_OUTPUT = 30_000;

export function clip(text: string, max = MAX_OUTPUT): string {
  if (text.length <= max) return text;
  const half = Math.floor(max / 2);
  return `${text.slice(0, half)}\n\n[... ${text.length - max} characters omitted ...]\n\n${text.slice(-half)}`;
}

export interface ShellOptions {
  /** Keeps standard input open for the caller to write to. */
  input?: boolean;
  env?: Record<string, string>;
  /** Puts the command in a sandbox. */
  wrap?(launch: Launch): Launch;
}

export function spawnShell(command: string, cwd: string, options: ShellOptions = {}): ChildProcess {
  const shell = agentShell();
  let launch: Launch = {
    file: shell.file, args: ['-c', command],
    env: { ...process.env, NO_COLOR: '1', GIT_PAGER: 'cat', PAGER: 'cat', GIT_TERMINAL_PROMPT: '0', ...options.env },
  };
  // Commands have no use for the app's own key.
  delete launch.env.SEALION_API_KEY;
  if (process.platform === 'win32') {
    const script = [
      "$ProgressPreference='SilentlyContinue'",
      '[Console]::OutputEncoding=[Text.UTF8Encoding]::new($false); $OutputEncoding=[Console]::OutputEncoding',
      command,
      '$__ok=$?; if ($LASTEXITCODE) { exit $LASTEXITCODE }; if (-not $__ok) { exit 1 }',
    ].join('\n');
    // Encoding the script avoids every layer of Windows command-line quoting.
    launch.args = ['-NoLogo', '-NoProfile', '-NonInteractive', '-OutputFormat', 'Text', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')];
  }
  if (options.wrap) launch = options.wrap(launch);
  return spawn(launch.file, launch.args, {
    cwd, env: launch.env, windowsHide: true, stdio: [options.input ? 'pipe' : 'ignore', 'pipe', 'pipe'],
    // On Linux, its own process group, so that everything it starts can be stopped together.
    detached: process.platform !== 'win32',
  });
}

export function killTree(child: ChildProcess): void {
  if (!child.pid) return;
  if (process.platform === 'win32') {
    const taskkill = path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'taskkill.exe');
    spawn(taskkill, ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' }).on('error', () => child.kill());
    return;
  }
  try {
    process.kill(-child.pid, 'SIGKILL');
  } catch {
    child.kill('SIGKILL');
  }
}

/** Keeps the start and the end of the output within bounded memory. */
class Output {
  private head = '';
  private tail = '';
  private dropped = 0;

  add(text: string): void {
    const room = MAX_OUTPUT / 2 - this.head.length;
    if (room > 0) {
      this.head += text.slice(0, room);
      text = text.slice(room);
    }
    this.tail += text;
    const extra = this.tail.length - MAX_OUTPUT / 2;
    if (extra > 0) {
      this.tail = this.tail.slice(extra);
      this.dropped += extra;
    }
  }

  toString(): string {
    return this.head + (this.dropped ? `\n\n[... ${this.dropped} characters omitted ...]\n\n` : '') + this.tail;
  }
}

export interface Running {
  child: ChildProcess;
  output: Output;
  exited: Promise<number | string>;
  code?: number | string;
}

export function launch(command: string, cwd: string, options: ShellOptions = {}, onOutput?: (text: string) => void): Running {
  const child = spawnShell(command, cwd, options);
  const output = new Output();
  for (const stream of [child.stdout, child.stderr]) {
    stream?.setEncoding('utf8').on('data', (text: string) => {
      output.add(text);
      onOutput?.(output.toString());
    });
  }
  const running: Running = {
    child,
    output,
    exited: new Promise((resolve) => {
      const done = (code: number | string) => resolve((running.code = code));
      child.once('error', (error) => done(error.message));
      child.once('close', (code, signal) => done(code ?? signal ?? 1));
      // A grandchild can hold the pipes open after the command itself has finished.
      child.once('exit', (code, signal) => setTimeout(() => done(code ?? signal ?? 1), 500));
    }),
  };
  return running;
}

export async function runCommand(
  command: string, cwd: string, timeoutSeconds: number, signal: AbortSignal, onOutput?: (text: string) => void, options?: ShellOptions,
): Promise<{ output: string; code: number | string }> {
  signal.throwIfAborted();
  const running = launch(command, cwd, options, onOutput);
  let timedOut = false;
  const stop = () => killTree(running.child);
  const timer = setTimeout(() => {
    timedOut = true;
    stop();
  }, timeoutSeconds * 1000);
  signal.addEventListener('abort', stop, { once: true });
  try {
    const code = await running.exited;
    signal.throwIfAborted();
    const output = running.output.toString().trimEnd();
    return timedOut
      ? { output: `${output}\n[Stopped after ${timeoutSeconds} seconds. Use background for long-running programs.]`, code: 'timeout' }
      : { output, code };
  } finally {
    clearTimeout(timer);
    signal.removeEventListener('abort', stop);
  }
}
