import { spawn, type IPty } from '@lydell/node-pty';
import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AppEvent, ShellInfo } from '../shared/types.ts';
import { onPath } from './agent/system.ts';

interface Shell extends ShellInfo {
  file: string;
  args: string[];
}

export function detectShells(): Shell[] {
  const shells: Shell[] = [];
  const add = (label: string, file: string | null | undefined, args: string[] = []) => {
    if (file && existsSync(file) && !shells.some((s) => s.file === file)) shells.push({ id: file, label, file, args });
  };
  if (process.platform === 'win32') {
    const system = path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32');
    add('PowerShell 7', onPath('pwsh.exe'), ['-NoLogo']);
    add('Windows PowerShell', path.join(system, 'WindowsPowerShell', 'v1.0', 'powershell.exe'), ['-NoLogo']);
    add('Command Prompt', path.join(system, 'cmd.exe'));
    for (const base of [process.env.ProgramFiles, process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, 'Programs')]) {
      if (base) add('Git Bash', path.join(base, 'Git', 'bin', 'bash.exe'), ['--login', '-i']);
    }
    return shells;
  }
  const preferred = process.env.SHELL;
  if (preferred && path.isAbsolute(preferred)) add(path.basename(preferred), preferred);
  for (const name of ['bash', 'zsh', 'fish', 'sh']) add(name, onPath(name));
  return shells;
}

export class Terminals {
  private open_ = new Map<string, IPty>();

  constructor(private readonly emit: (event: AppEvent) => void) {}

  shells = (): ShellInfo[] => detectShells().map(({ id, label }) => ({ id, label }));

  open(shellId: string, cwd: string | undefined, cols: number, rows: number): string {
    // Only detected shells can be started, so the interface cannot name an arbitrary program.
    const shells = detectShells();
    const shell = shells.find((s) => s.id === shellId) ?? shells[0];
    if (!shell) throw new Error('No shell was found on this computer.');
    const id = randomUUID();
    const terminal = spawn(shell.file, shell.args, {
      name: 'xterm-256color', cols: Math.max(cols, 2), rows: Math.max(rows, 1),
      cwd: cwd && existsSync(cwd) ? cwd : os.homedir(),
      // The default Windows mode closes terminals by forking a Node helper. Packaged builds do not
      // allow running as Node, so that would start a second copy of the app instead.
      useConptyDll: process.platform === 'win32',
      env: { ...process.env, COLORTERM: 'truecolor', TERM_PROGRAM: 'sea-lion-desktop' } as Record<string, string>,
    });
    this.open_.set(id, terminal);
    // Programs can print thousands of small chunks a second: send them in batches.
    let pending = '';
    let timer: NodeJS.Timeout | undefined;
    const flush = () => {
      timer = undefined;
      if (pending) this.emit({ type: 'term-data', id, data: pending });
      pending = '';
    };
    terminal.onData((data) => {
      pending += data;
      timer ??= setTimeout(flush, 8);
    });
    terminal.onExit(({ exitCode }) => {
      clearTimeout(timer);
      flush();
      this.open_.delete(id);
      this.emit({ type: 'term-exit', id, code: exitCode });
    });
    return id;
  }

  write(id: string, data: string): void {
    this.open_.get(id)?.write(data);
  }

  resize(id: string, cols: number, rows: number): void {
    if (cols >= 2 && rows >= 1) this.open_.get(id)?.resize(cols, rows);
  }

  close(id: string): void {
    const terminal = this.open_.get(id);
    this.open_.delete(id);
    try {
      terminal?.kill();
    } catch {
      // It had already exited.
    }
  }

  closeAll(): void {
    for (const id of [...this.open_.keys()]) this.close(id);
  }
}
