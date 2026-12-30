import { readFile } from 'node:fs/promises';
import path from 'node:path';
import type { HookConfig, HookEvent } from '../shared/types.ts';
import { killTree, spawnShell } from './agent/shell.ts';
import { hash, writeAtomic } from './files.ts';

export const HOOK_EVENTS: HookEvent[] = ['SessionStart', 'UserPromptSubmit', 'PreToolUse', 'PostToolUse', 'Stop'];

export interface Hook {
  event: HookEvent;
  matcher?: RegExp;
  command: string;
  env?: Record<string, string>;
}

/** Reads the hook format, both our flat form and Claude Code's nested one. */
export function parseHooks(config: HookConfig | undefined, env?: Record<string, string>): Hook[] {
  const hooks: Hook[] = [];
  for (const event of HOOK_EVENTS) {
    const groups = config?.[event];
    if (!Array.isArray(groups)) continue;
    for (const group of groups) {
      const pattern = group.matcher && group.matcher !== '*' ? group.matcher : undefined;
      const matcher = pattern ? new RegExp(`^(?:${pattern})$`) : undefined;
      for (const { command } of [...(group.command ? [{ command: group.command }] : []), ...(group.hooks ?? [])]) {
        if (typeof command === 'string' && command.trim()) hooks.push({ event, matcher, command, env });
      }
    }
  }
  return hooks;
}

/** Scripts written for Claude Code match on its name for the shell tool. */
const ALIASES: Record<string, string> = { Shell: 'Bash' };
const TIMEOUT_MS = 60_000;
const MAX = 20_000;

export interface HookResult {
  /** Why the action was blocked. */
  blocked?: string;
  /** Text the hooks printed. */
  context: string;
}

export async function runHooks(
  hooks: Hook[], event: HookEvent, cwd: string, payload: Record<string, unknown>, signal?: AbortSignal,
): Promise<HookResult> {
  const tool = payload.tool_name as string | undefined;
  const chosen = hooks.filter((h) => h.event === event && (!h.matcher || !tool || h.matcher.test(tool) || h.matcher.test(ALIASES[tool] ?? tool)));
  let context = '';
  for (const hook of chosen) {
    signal?.throwIfAborted();
    const { code, stdout, stderr } = await runHook(hook, cwd, { hook_event_name: event, cwd, ...payload }, signal);
    if (code === 2) return { blocked: stderr.trim() || 'A hook blocked this.', context };
    if (code === 0) context += stdout;
    else console.error(`Hook "${hook.command.slice(0, 80)}" ended with ${code}: ${stderr.slice(0, 200)}`);
  }
  return { context: context.trim() };
}

function runHook(hook: Hook, cwd: string, payload: unknown, signal?: AbortSignal): Promise<{ code: number | string; stdout: string; stderr: string }> {
  return new Promise((resolve) => {
    const child = spawnShell(hook.command, cwd, { input: true, env: { ...hook.env, SEALION_PROJECT_DIR: cwd, CLAUDE_PROJECT_DIR: cwd } });
    let stdout = '';
    let stderr = '';
    child.stdout?.setEncoding('utf8').on('data', (text) => (stdout = (stdout + text).slice(0, MAX)));
    child.stderr?.setEncoding('utf8').on('data', (text) => (stderr = (stderr + text).slice(0, MAX)));
    const stop = () => killTree(child);
    const timer = setTimeout(stop, TIMEOUT_MS);
    signal?.addEventListener('abort', stop, { once: true });
    const done = (code: number | string) => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', stop);
      resolve({ code, stdout, stderr });
    };
    child.once('error', (error) => done(error.message));
    child.once('close', (code, name) => done(code ?? name ?? 1));
    // A hook that does not read its input closes the pipe early.
    child.stdin?.on('error', () => {});
    child.stdin?.end(JSON.stringify(payload));
  });
}

/** Remembers which project hook files the user has approved, by content. */
export class ProjectTrust {
  private trusted: Record<string, string> = {};

  constructor(private readonly file: string) {}

  async load(): Promise<void> {
    this.trusted = JSON.parse(await readFile(this.file, 'utf8').catch(() => '{}'));
  }

  async read(root: string): Promise<{ hooks: Hook[]; version: string; trusted: boolean; error?: string }> {
    const text = await readFile(path.join(root, '.sealion', 'hooks.json'), 'utf8').catch(() => null);
    if (text === null) return { hooks: [], version: '', trusted: true };
    const version = hash(text);
    try {
      const parsed = JSON.parse(text);
      return { hooks: parseHooks(parsed.hooks ?? parsed), version, trusted: this.trusted[root] === version };
    } catch (error) {
      return { hooks: [], version, trusted: false, error: (error as Error).message };
    }
  }

  /** The version is the one the user was shown, so a file changed meanwhile stays untrusted. */
  async trust(root: string, version: string): Promise<void> {
    this.trusted[root] = version;
    await writeAtomic(this.file, JSON.stringify(this.trusted));
  }
}
