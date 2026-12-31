import { lstat, realpath } from 'node:fs/promises';
import path from 'node:path';
import type { Mode } from '../../shared/types.ts';

export type Category = 'free' | 'memory' | 'read' | 'edit' | 'exec' | 'net' | 'mcp';

export interface Target {
  /** Real path with links resolved; all file access goes through this. */
  real: string;
  /** Project-relative with forward slashes, or the absolute path when outside. */
  label: string;
  outside: boolean;
  /** Inside the project, but able to make other programs run code (git hooks, our own commands). */
  sensitive: boolean;
}

const isWithin = (root: string, file: string) => {
  const relative = path.relative(root, file);
  return relative === '' || (!path.isAbsolute(relative) && relative !== '..' && !relative.startsWith(`..${path.sep}`));
};

/** Resolves links in the existing part of a path. Reports a link that leads nowhere as null. */
async function resolveExisting(file: string): Promise<string | null> {
  const rest: string[] = [];
  let current = file;
  while (true) {
    try {
      return path.join(await realpath(current), ...rest);
    } catch {
      const dangling = await lstat(current).then(() => true, () => false);
      if (dangling) return null;
      const parent = path.dirname(current);
      if (parent === current) return file;
      rest.unshift(path.basename(current));
      current = parent;
    }
  }
}

export async function resolveTarget(root: string, requested: string): Promise<Target> {
  const absolute = path.resolve(root, requested);
  const outside = { real: absolute, label: absolute, outside: true, sensitive: false };
  // Merely looking up a network path makes Windows send credentials to that host.
  if (process.platform === 'win32' && /^[\\/]{2}/.test(absolute) && !isWithin(root, absolute)) {
    throw new Error('Network paths outside the project are not supported.');
  }
  const realRoot = await realpath(root);
  const real = await resolveExisting(absolute);
  if (real === null) return outside;
  if (!isWithin(realRoot, real)) return { ...outside, real, label: real };
  const label = path.relative(realRoot, real).split(path.sep).join('/') || '.';
  return { real, label, outside: false, sensitive: /^(\.git|\.sealion)(\/|$)/i.test(label) };
}

export interface Request {
  category: Category;
  target?: Target;
  /** Identifies what a session rule would cover: the exact command, a site origin, or an MCP tool. */
  subject?: string;
  /** Set when a command would run without the sandbox the user asked for, with the reason. */
  uncontained?: string;
  /** The command will run inside the sandbox. */
  contained?: boolean;
  /** The address came from the user or an earlier web result, not from the model. */
  known?: boolean;
}

export interface Verdict {
  action: 'allow' | 'ask' | 'deny';
  reason?: string;
  /** Rule to remember if the user allows this for the session. */
  rule?: string;
  ruleLabel?: string;
}

const PLAN_DENIAL =
  'Refused: the session is in Plan mode, so nothing may be changed or run. Keep investigating with read-only tools, then present a plan and ask the user to switch modes.';

/**
 * Commands that still ask in Auto mode. This catches ordinary mistakes; it cannot catch a command
 * written to hide what it does, which is what the sandbox is for.
 */
const RISKY: [RegExp, string][] = [
  [/\.(?:git|sealion)(?![\w-])/i, 'This touches files that can cause other programs to run code.'],
  [/\bgit\b[^|;&\n]*\s(?:push|clean|reset|restore|checkout|switch|rebase|filter-branch|config|remote|branch\s+-\w*d|stash\s+(?:drop|clear))\b/i, 'This can publish or discard work in git.'],
  [/\b(?:rm|rmdir|rd|del|erase|remove-item|shred|clear-content|truncate|unlink|mkfs|dd|rimraf)\b|\s-delete\b/i, 'This can delete files.'],
  [/\b(?:curl|wget|ssh|scp|sftp|rsync|ftp|nc|ncat|telnet|iwr|irm|invoke-webrequest|invoke-restmethod|start-bitstransfer|bitsadmin|certutil)\b/i, 'This uses the network.'],
  [/\b(?:publish|deploy|gh|glab|aws|az|gcloud|kubectl|helm|terraform|vercel|netlify|docker|podman)\b/i, 'This can change things outside your computer or the project.'],
  [/\b(?:sudo|doas|su|runas|icacls|takeown|chmod|chown|reg|schtasks|crontab|systemctl)\b/i, 'This changes permissions or system settings.'],
];

export function decide(mode: Mode, request: Request, rules: ReadonlySet<string>): Verdict {
  const { category, target, subject } = request;
  if (mode === 'plan' && (category === 'edit' || category === 'exec' || category === 'mcp')) {
    return { action: 'deny', reason: PLAN_DENIAL };
  }
  const askUnlessRemembered = (rule: string, ruleLabel: string, reason?: string): Verdict =>
    rules.has(rule) ? { action: 'allow' } : { action: 'ask', rule, ruleLabel, reason };

  // Losing the sandbox is never silent, whatever the mode.
  if (request.uncontained) {
    return askUnlessRemembered(`uncontained:${subject}`, 'Allow this exact command without the sandbox this session', request.uncontained);
  }
  if (category === 'free' || mode === 'full') return { action: 'allow' };
  if (category === 'memory') {
    return { action: 'ask', reason: 'This conversation includes text from the web or an MCP server, which could be trying to plant a false memory.' };
  }

  if (target?.outside) {
    return askUnlessRemembered(
      `${category}:${target.real}`, `Allow this path for the session`, 'This path is outside the project folder.',
    );
  }
  switch (category) {
    case 'read':
      return { action: 'allow' };
    case 'edit':
      if (target?.sensitive) return { action: 'ask', reason: 'Files here can cause other programs to run code.' };
      if (mode === 'edits' || mode === 'auto') return { action: 'allow' };
      return askUnlessRemembered('edit:project', 'Allow all project edits this session');
    case 'exec': {
      const risk = mode === 'auto' ? (RISKY.find(([pattern]) => pattern.test(subject ?? ''))?.[1] ?? (request.contained ? undefined : 'The sandbox is turned off.')) : undefined;
      if (mode === 'auto' && !risk) return { action: 'allow' };
      return askUnlessRemembered(`exec:${subject}`, 'Allow this exact command this session', risk);
    }
    case 'net':
      if (mode === 'auto' && request.known) return { action: 'allow' };
      return askUnlessRemembered(`net:${subject}`, `Allow ${subject} this session`);
    case 'mcp':
      return askUnlessRemembered(`mcp:${subject}`, 'Allow this tool this session');
  }
}
