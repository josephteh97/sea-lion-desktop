import { execFile } from 'node:child_process';
import { readdir, readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { Worker } from 'node:worker_threads';
import type { CommandInfo } from '../../shared/types.ts';

const IGNORED = new Set([
  '.git', 'node_modules', '.venv', 'venv', '__pycache__', 'dist', 'build', 'out', 'target', '.next', '.cache', '.idea', 'coverage',
]);
const MAX_FILES = 50_000;

export const isBinary = (data: Buffer) => data.subarray(0, 8_192).includes(0);

/** Runs git with every repository-configured program switched off: opening a folder must not execute its code. */
export function git(root: string, args: string[]): Promise<string | null> {
  const safe = ['-c', 'core.fsmonitor=false', '-c', 'core.hooksPath=/dev/null', '-c', 'core.quotePath=false', '--no-optional-locks'];
  return new Promise((resolve) => {
    execFile('git', [...safe, ...args], { cwd: root, maxBuffer: 32 << 20, timeout: 15_000, windowsHide: true }, (error, stdout) =>
      resolve(error ? null : stdout),
    );
  });
}

async function walk(root: string, base: string, found: string[]): Promise<void> {
  const entries = await readdir(path.join(root, base), { withFileTypes: true }).catch(() => []);
  for (const entry of entries) {
    if (found.length >= MAX_FILES) return;
    const relative = base ? `${base}/${entry.name}` : entry.name;
    if (entry.isDirectory()) {
      if (!IGNORED.has(entry.name)) await walk(root, relative, found);
    } else if (entry.isFile()) {
      found.push(relative);
    }
  }
}

/** Lists files with forward slashes, honouring .gitignore when the folder is in a git repository. */
export async function listFiles(root: string): Promise<string[]> {
  const tracked = await git(root, ['ls-files', '-z', '--cached', '--others', '--exclude-standard']);
  if (tracked !== null) return [...new Set(tracked.split('\0').filter(Boolean))].slice(0, MAX_FILES).sort();
  const found: string[] = [];
  await walk(root, '', found);
  return found.sort();
}

export function matchGlob(files: string[], pattern: string): string[] {
  const normal = pattern.replaceAll('\\', '/').replace(/^\.\//, '');
  const wide = normal.includes('/') ? normal : `**/${normal}`;
  return files.filter((file) => path.posix.matchesGlob(file, wide) || path.posix.matchesGlob(file, normal));
}

export function rankFiles(files: string[], query: string, limit = 20): string[] {
  const needle = query.toLowerCase();
  const score = (file: string) => {
    const lower = file.toLowerCase();
    const name = lower.slice(lower.lastIndexOf('/') + 1);
    if (name.startsWith(needle)) return 0;
    if (name.includes(needle)) return 1;
    return lower.includes(needle) ? 2 : 3;
  };
  return files
    .map((file) => ({ file, score: score(file) }))
    .filter((f) => f.score < 3)
    .sort((a, b) => a.score - b.score || a.file.length - b.file.length)
    .slice(0, limit)
    .map((f) => f.file);
}

const GREP_WORKER = `
const { parentPort, workerData } = require('node:worker_threads');
const fs = require('node:fs');
const path = require('node:path');
const { root, files, pattern, flags, limit } = workerData;
const regex = new RegExp(pattern, flags);
const hits = [];
for (const file of files) {
  if (hits.length >= limit) break;
  try {
    const full = path.join(root, file);
    const info = fs.lstatSync(full);
    if (!info.isFile() || info.size > 2e6) continue;
    const data = fs.readFileSync(full);
    if (data.subarray(0, 8192).includes(0)) continue;
    const lines = data.toString('utf8').split(/\\r?\\n/);
    for (let i = 0; i < lines.length && hits.length < limit; i++) {
      if (regex.test(lines[i])) hits.push(file + ':' + (i + 1) + ': ' + lines[i].slice(0, 300));
    }
  } catch {}
}
parentPort.postMessage(hits);
`;

/** Searches in a worker, so a pathological pattern can be timed out instead of freezing the app. */
export function grep(
  root: string, files: string[], pattern: string, ignoreCase: boolean, signal: AbortSignal, limit = 200, timeoutMs = 20_000,
): Promise<string[]> {
  new RegExp(pattern); // Report a bad pattern right away.
  return new Promise((resolve, reject) => {
    const worker = new Worker(GREP_WORKER, { eval: true, workerData: { root, files, pattern, flags: ignoreCase ? 'i' : '', limit } });
    const finish = (settle: () => void) => {
      clearTimeout(timer);
      signal.removeEventListener('abort', onAbort);
      void worker.terminate();
      settle();
    };
    const onAbort = () => finish(() => reject(signal.reason));
    const timer = setTimeout(() => finish(() => reject(new Error('The search took too long. Use a simpler pattern.'))), timeoutMs);
    signal.addEventListener('abort', onAbort, { once: true });
    worker.once('message', (hits: string[]) => finish(() => resolve(hits)));
    worker.once('error', (error) => finish(() => reject(error)));
  });
}

const INSTRUCTION_FILES = ['SEALION.md', 'AGENTS.md', 'CLAUDE.md'];

export async function readInstructions(root: string): Promise<{ name: string; text: string } | null> {
  for (const name of INSTRUCTION_FILES) {
    try {
      const text = await readFile(path.join(root, name), 'utf8');
      return { name, text: text.slice(0, 40_000) };
    } catch {
      // Try the next name.
    }
  }
  return null;
}

export const commandDir = (root: string) => path.join(root, '.sealion', 'commands');
export const FRONT_MATTER = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/;

/** Lists the commands in several folders. When a name repeats, the first folder wins. */
export async function listCommands(dirs: string[]): Promise<CommandInfo[]> {
  const lists = await Promise.all(dirs.map(listFolder));
  return [...new Map(lists.flat().reverse().map((c) => [c.name, c])).values()].reverse();
}

async function listFolder(dir: string): Promise<CommandInfo[]> {
  const names = await readdir(dir).catch(() => [] as string[]);
  const commands = names
    .filter((name) => /^[\w-]+\.md$/.test(name))
    .map(async (file) => {
      const text = await readFile(path.join(dir, file), 'utf8').catch(() => '');
      const described = FRONT_MATTER.exec(text)?.[1].match(/^description:\s*(.+)$/m)?.[1];
      const firstLine = text.replace(FRONT_MATTER, '').trim().split('\n')[0];
      return { name: file.slice(0, -3), description: (described ?? firstLine).slice(0, 120) };
    });
  return Promise.all(commands);
}

export const INIT_PROMPT =
  'Study this project, then write a SEALION.md file at its root for future coding sessions. Include how to install, build, run, lint and test it (with the command for a single test), the architecture that takes several files to understand, and any conventions that are not obvious. Be brief, skip generic advice, and only state what you verified in the files. If SEALION.md already exists, improve it.';

/** Expands `/name arguments`. Returns null when the text is not a known command. */
export async function expandCommand(dirs: string[], text: string): Promise<string | null> {
  const match = /^\/([\w-]+)(?:\s+([\s\S]*))?$/.exec(text.trim());
  if (!match) return null;
  const [, name, args = ''] = match;
  if (name === 'init') return args ? `${INIT_PROMPT}\n\n${args}` : INIT_PROMPT;
  let body: string | null = null;
  for (const dir of dirs) body ??= await readFile(path.join(dir, `${name}.md`), 'utf8').catch(() => null);
  if (body === null) return null;
  const prompt = body.replace(FRONT_MATTER, '').trim();
  return prompt.includes('$ARGUMENTS') ? prompt.replaceAll('$ARGUMENTS', () => args) : args ? `${prompt}\n\n${args}` : prompt;
}

export const mentionsIn = (text: string) =>
  [...new Set([...text.matchAll(/(?:^|\s)@(?:"([^"]+)"|([^\s"]+))/g)].map((m) => m[1] ?? m[2].replace(/[.,;:!?)]+$/, '')))];

export const isFile = (file: string) => stat(file).then((s) => s.isFile(), () => false);
