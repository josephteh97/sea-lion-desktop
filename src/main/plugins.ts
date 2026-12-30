import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { cp, lstat, mkdir, readdir, readFile, rename, rm, stat } from 'node:fs/promises';
import path from 'node:path';
import type { HookConfig, McpServerConfig, PluginInfo } from '../shared/types.ts';
import { FRONT_MATTER } from './agent/project.ts';
import { writeAtomic } from './files.ts';
import { parseHooks, type Hook } from './hooks.ts';

export interface Skill {
  name: string;
  description: string;
  file: string;
}

const NAME = /^[A-Za-z0-9][\w-]{0,49}$/;
const readJson = async (...files: string[]): Promise<any> => {
  for (const file of files) {
    const text = await readFile(file, 'utf8').catch(() => null);
    if (text !== null) return JSON.parse(text);
  }
  return null;
};

export async function readSkills(dir: string, prefix = ''): Promise<Skill[]> {
  const skills: Skill[] = [];
  for (const name of (await readdir(dir).catch(() => [] as string[])).sort()) {
    const file = path.join(dir, name, 'SKILL.md');
    const text = NAME.test(name) ? await readFile(file, 'utf8').catch(() => null) : null;
    if (text === null) continue;
    const description = FRONT_MATTER.exec(text)?.[1].match(/^description:\s*(.+)$/m)?.[1] ?? text.replace(FRONT_MATTER, '').trim().split('\n')[0];
    skills.push({ name: prefix + name, description: description.replace(/^(["'])(.*)\1$/, '$2').slice(0, 400), file });
  }
  return skills;
}

interface Loaded extends PluginInfo {
  hookList: Hook[];
  serverList: McpServerConfig[];
  skillList: Skill[];
}

export class PluginManager {
  private plugins: Loaded[] = [];

  constructor(private readonly dir: string) {}

  private stateFile = () => path.join(this.dir, 'enabled.json');

  async load(): Promise<void> {
    const enabled: string[] = (await readJson(this.stateFile()).catch(() => null)) ?? [];
    const names = (await readdir(this.dir, { withFileTypes: true }).catch(() => [])).filter((e) => e.isDirectory() && NAME.test(e.name));
    this.plugins = await Promise.all(names.map((e) => this.read(e.name, enabled.includes(e.name))));
  }

  private async read(name: string, enabled: boolean): Promise<Loaded> {
    const root = path.join(this.dir, name);
    const empty = { commands: [], skills: [], runs: [], hookList: [], serverList: [], skillList: [] };
    try {
      const manifest = (await readJson(path.join(root, 'plugin.json'), path.join(root, '.claude-plugin/plugin.json'))) ?? {};
      const fill = (text: string) => text.replaceAll('${CLAUDE_PLUGIN_ROOT}', root).replaceAll('${SEALION_PLUGIN_ROOT}', root);
      const hooks = await readJson(path.join(root, 'hooks/hooks.json'), path.join(root, 'hooks.json'));
      const hookList = parseHooks((hooks?.hooks ?? hooks) as HookConfig, { CLAUDE_PLUGIN_ROOT: root, SEALION_PLUGIN_ROOT: root })
        .map((h) => ({ ...h, command: fill(h.command) }));
      const mcp = await readJson(path.join(root, '.mcp.json'), path.join(root, 'mcp.json'));
      const serverList = Object.entries((mcp?.mcpServers ?? mcp ?? {}) as Record<string, any>).map(([server, c]): McpServerConfig => ({
        name: `${name}-${server}`.replace(/[^\w-]/g, '_').slice(0, 30), enabled: true,
        ...(c.url ? { url: String(c.url), headers: c.headers } : { command: fill(String(c.command)), args: (c.args ?? []).map((a: unknown) => fill(String(a))), env: c.env }),
      }));
      const skillList = await readSkills(path.join(root, 'skills'), `${name}:`);
      const commands = (await readdir(path.join(root, 'commands')).catch(() => [] as string[])).filter((f) => f.endsWith('.md')).map((f) => f.slice(0, -3));
      return {
        name, enabled, version: String(manifest.version ?? ''), description: String(manifest.description ?? '').slice(0, 300),
        commands, skills: skillList.map((s) => s.name),
        runs: [
          ...hookList.map((h) => `${h.event}: ${h.command}`),
          ...serverList.map((s) => `MCP server: ${s.url ?? [s.command, ...(s.args ?? [])].join(' ')}`),
        ],
        hookList, serverList, skillList,
      };
    } catch (error) {
      return { name, enabled: false, version: '', description: '', error: (error as Error).message, ...empty };
    }
  }

  list(): PluginInfo[] {
    return this.plugins.map(({ hookList: _h, serverList: _s, skillList: _k, ...info }) => info);
  }

  /** Copies files only. Nothing from a plugin runs until the user enables it. */
  async install(source: string): Promise<string[]> {
    await mkdir(this.dir, { recursive: true });
    const staging = path.join(this.dir, `.new-${randomUUID()}`);
    try {
      if (/^https:\/\//i.test(source)) await clone(source, staging);
      else {
        if (!path.isAbsolute(source) || !(await stat(source).catch(() => null))?.isDirectory()) {
          throw new Error('Enter the full path of a plugin folder, or an https:// address of a git repository.');
        }
        await copyPlain(source, staging);
      }
      // A repository can offer several plugins through a catalogue file.
      const catalogue = await readJson(path.join(staging, 'marketplace.json'), path.join(staging, '.claude-plugin/marketplace.json'));
      const found: { name: string; dir: string }[] = [];
      if (Array.isArray(catalogue?.plugins)) {
        for (const plugin of catalogue.plugins) {
          if (typeof plugin.source !== 'string') continue;
          const dir = path.resolve(staging, plugin.source);
          if (dir !== staging && !dir.startsWith(staging + path.sep)) continue;
          found.push({ name: String(plugin.name), dir });
        }
      } else {
        const manifest = await readJson(path.join(staging, 'plugin.json'), path.join(staging, '.claude-plugin/plugin.json'));
        if (!manifest) throw new Error('No plugin.json was found there.');
        found.push({ name: String(manifest.name), dir: staging });
      }
      if (!found.length) throw new Error('That repository lists no plugins it contains itself.');
      for (const { name, dir } of found) {
        if (!NAME.test(name)) throw new Error(`"${name.slice(0, 60)}" is not a valid plugin name.`);
        if (!(await stat(dir).catch(() => null))?.isDirectory()) throw new Error(`The files of ${name} are missing.`);
      }
      const enabled = this.plugins.filter((p) => p.enabled).map((p) => p.name);
      for (const { name, dir } of found) {
        const target = path.join(this.dir, name);
        await rm(target, { recursive: true, force: true });
        if (dir === staging) await rename(staging, target);
        else await cp(dir, target, { recursive: true });
      }
      // An update may run something new, so it needs to be enabled again.
      const names = found.map((f) => f.name);
      await writeAtomic(this.stateFile(), JSON.stringify(enabled.filter((n) => !names.includes(n))));
      return names;
    } finally {
      await rm(staging, { recursive: true, force: true });
      await this.load();
    }
  }

  async setEnabled(name: string, enabled: boolean): Promise<void> {
    if (!this.plugins.some((p) => p.name === name)) throw new Error('That plugin is not installed.');
    const names = new Set(this.plugins.filter((p) => p.enabled).map((p) => p.name));
    if (enabled) names.add(name);
    else names.delete(name);
    await writeAtomic(this.stateFile(), JSON.stringify([...names]));
    await this.load();
  }

  async remove(name: string): Promise<void> {
    await this.setEnabled(name, false);
    await rm(path.join(this.dir, name), { recursive: true, force: true });
    await this.load();
  }

  private active = () => this.plugins.filter((p) => p.enabled);
  hooks = () => this.active().flatMap((p) => p.hookList);
  skills = () => this.active().flatMap((p) => p.skillList);
  servers = () => this.active().flatMap((p) => p.serverList);
  commandDirs = () => this.active().map((p) => path.join(this.dir, p.name, 'commands'));
}

function clone(url: string, target: string): Promise<void> {
  const args = ['-c', 'core.hooksPath=/dev/null', '-c', 'core.symlinks=false', 'clone', '--quiet', '--depth', '1', '--', url, target];
  const env = { ...process.env, GIT_ALLOW_PROTOCOL: 'https', GIT_TERMINAL_PROMPT: '0' };
  return new Promise((resolve, reject) => {
    execFile('git', args, { env, timeout: 120_000, windowsHide: true }, (error, _stdout, stderr) => {
      if (error) reject(new Error(`The repository could not be downloaded: ${stderr.trim().split('\n').pop() || error.message}`));
      else rm(path.join(target, '.git'), { recursive: true, force: true }).then(resolve, reject);
    });
  });
}

/** Leaves out links, which could point anywhere, and bulky folders a plugin does not need. */
const copyPlain = (source: string, target: string) =>
  cp(source, target, {
    recursive: true,
    filter: async (file) => !['.git', 'node_modules'].includes(path.basename(file)) && !(await lstat(file)).isSymbolicLink(),
  });
