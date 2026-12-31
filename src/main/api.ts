import { randomUUID } from 'node:crypto';
import { readdir, readFile, realpath, stat, writeFile } from 'node:fs/promises';
import { z } from 'zod';
import type { Api, HookEvent, Session, Settings } from '../shared/types.ts';
import { resolveTarget, type Target } from './agent/permissions.ts';
import { commandDir, git, isBinary, listCommands, listFiles, rankFiles } from './agent/project.ts';
import { hash } from './files.ts';
import { HOOK_EVENTS } from './hooks.ts';
import type { Core } from './core.ts';
import { listModels, resolveFlagship } from './llm.ts';
import type { RemoteServer } from './remote.ts';
import { transcribe } from './services.ts';
import { toMarkdown } from './store.ts';
import type { Terminals } from './terminal.ts';

/** What each front end provides for itself. */
export interface Desktop {
  pickFolder(): Promise<string | null>;
  saveText(name: string, text: string): Promise<string | null>;
  openExternal(url: string): Promise<void>;
  applyTheme(theme: Settings['theme']): void;
}

export interface Services {
  core: Core;
  terminals: Pick<Terminals, 'shells' | 'open' | 'write' | 'resize' | 'close'>;
  artifacts: Map<string, string>;
  artifactUrl(key: string): string;
  /** Absent where the server is run in some other way. */
  remote?(): { server: RemoteServer; save(on: boolean, lan: boolean): Promise<void> };
  desktop: Desktop;
}

const id = z.string().min(1).max(100);
const attachment = z.object({
  name: z.string().max(500),
  kind: z.enum(['image', 'text']),
  data: z.string().max(15_000_000),
}).refine((a) => a.kind === 'text' || /^data:image\/(png|jpeg|webp|gif);base64,/.test(a.data), 'Unsupported image type.');
const mode = z.enum(['plan', 'ask', 'edits', 'auto', 'full']);
const decision = z.discriminatedUnion('action', [
  z.object({ action: z.enum(['once', 'session']) }),
  z.object({ action: z.literal('deny'), feedback: z.string().max(5_000).optional() }),
]);
const mcpServer = z.object({
  name: z.string().regex(/^[\w-]{1,30}$/, 'Server names may use letters, digits, - and _.'),
  enabled: z.boolean(),
  command: z.string().optional(),
  args: z.array(z.string()).optional(),
  env: z.record(z.string(), z.string()).optional(),
  url: z.url().optional(),
  headers: z.record(z.string(), z.string()).optional(),
}).refine((s) => !!s.command !== !!s.url, 'Each server needs either a command or a URL.');
const isPattern = (text: string) => {
  try {
    return text === '*' || !!new RegExp(text);
  } catch {
    return false;
  }
};
const hookGroup = z.object({
  matcher: z.string().max(500).refine(isPattern, 'A hook matcher is not a valid pattern.').optional(),
  command: z.string().optional(),
  hooks: z.array(z.object({ type: z.string().optional(), command: z.string() })).optional(),
});
const hookConfig = z.partialRecord(z.enum(HOOK_EVENTS as [HookEvent, ...HookEvent[]]), z.array(hookGroup));
const secretName = z.enum(['api', 'search', 'voice', 'sync']);
const settingsPatch = z.object({
  sandbox: z.boolean(), sandboxNetwork: z.boolean(), hooks: hookConfig,
  searchProvider: z.enum(['none', 'tavily', 'brave', 'searxng']), searchUrl: z.union([z.literal(''), z.url()]),
  voiceUrl: z.union([z.literal(''), z.url()]), voiceModel: z.string().max(200), syncFolder: z.string().max(4_096),
  baseUrl: z.url(), model: z.string().min(1).max(300), effort: z.enum(['off', 'low', 'medium', 'high']), autoTitle: z.boolean(), memory: z.boolean(), maxTokens: z.number(), contextWindow: z.number(),
  customInstructions: z.string().max(50_000), theme: z.enum(['system', 'light', 'dark']), shell: z.string().max(1_000),
  mcpServers: z.array(mcpServer).max(50).refine((l) => new Set(l.map((s) => s.name)).size === l.length, 'Server names must be unique.'),
}).partial();

/** Implements the renderer's API. Arguments come from an untrusted process, so each is checked here. */
export function createApi(services: Services): Api {
  const { core, terminals, artifacts, desktop } = services;
  const { settings, store, runner, mcp, plugins } = core;

  const projectOf = (sessionId: string): { session: Session; root: string } => {
    const session = store.get(sessionId);
    if (!session.project) throw new Error('This conversation has no project folder.');
    return { session, root: session.project };
  };
  const inside = async (sessionId: string, file: string): Promise<Target> => {
    const target = await resolveTarget(projectOf(sessionId).root, z.string().max(4_096).parse(file));
    if (target.outside) throw new Error('That path is outside the project folder.');
    return target;
  };

  return {
    getSettings: async () => settings.view(),
    async saveSettings(patch) {
      const before = settings.get();
      const view = await settings.save(settingsPatch.parse(patch) as Partial<Settings>);
      runner.resetModel();
      if (view.theme !== before.theme) desktop.applyTheme(view.theme);
      if (patch.mcpServers) void core.syncServers();
      if (before.sandbox && !view.sandbox) await core.sandbox.release();
      core.emit({ type: 'settings' });
      if (view.syncFolder !== before.syncFolder) await core.startSync();
      return view;
    },
    async setSecret(name, value) {
      runner.resetModel();
      const view = await settings.setSecret(secretName.parse(name), z.string().max(1_000).parse(value));
      if (name === 'sync') await core.startSync();
      return view;
    },
    async testConnection() {
      try {
        const models = await listModels(core.endpoint());
        const { model } = settings.get();
        const resolved = model === 'auto' ? resolveFlagship(models) : models.includes(model) ? model : null;
        return { ok: true, models, resolved };
      } catch (error) {
        return { ok: false, models: [], resolved: null, error: (error as Error).message };
      }
    },

    listSessions: async (query) => store.list(z.string().max(500).parse(query)),
    async getSession(sessionId) {
      return { session: store.get(sessionId), ...runner.state(sessionId) };
    },
    async createSession(kind, project) {
      z.enum(['chat', 'code']).parse(kind);
      if (kind === 'chat') return store.create('chat');
      const root = await realpath(z.string().min(1).parse(project));
      if (!(await stat(root)).isDirectory()) throw new Error('Choose a folder.');
      return store.create('code', root);
    },
    async updateSession(sessionId, patch) {
      const session = store.get(sessionId);
      const change = z.object({ title: z.string().trim().min(1).max(200), pinned: z.boolean(), mode }).partial().parse(patch);
      Object.assign(session, change, change.title ? { renamed: true } : {});
      store.touch(session);
      runner.announce(session);
      await store.flush(session.id);
    },
    async deleteSession(sessionId) {
      runner.dispose(id.parse(sessionId));
      await store.delete(sessionId);
    },
    async exportSession(sessionId) {
      const session = store.get(sessionId);
      return desktop.saveText(`${session.title.replace(/[<>:"/\\|?*\x00-\x1f]/g, ' ').trim().slice(0, 80) || 'conversation'}.md`, toMarkdown(session));
    },

    async send(sessionId, text, attachments) {
      const files = z.array(attachment).max(20).parse(attachments);
      if (!z.string().max(2_000_000).parse(text).trim() && !files.length) return;
      await runner.send(sessionId, text, files);
    },
    stop: async (sessionId) => runner.stop(id.parse(sessionId)),
    regenerate: (sessionId) => runner.regenerate(sessionId),
    compact: (sessionId) => runner.compact(sessionId),
    respond: async (approvalId, answer) => runner.respond(id.parse(approvalId), decision.parse(answer)),
    previewRewind: (sessionId, messageId) => runner.previewRewind(sessionId, id.parse(messageId)),
    rewind: (sessionId, messageId, restore) => runner.rewind(sessionId, id.parse(messageId), z.boolean().parse(restore)),

    listMemory: async () => core.memory.list(),
    saveMemory: (text, entry) => core.memory.save(z.string().max(5_000).parse(text), { id: id.nullish().parse(entry) ?? undefined }),
    removeMemory: (entry) => core.memory.remove(id.parse(entry)),

    pickFolder: () => desktop.pickFolder(),
    async findFiles(sessionId, query) {
      return rankFiles(await listFiles(projectOf(sessionId).root), z.string().max(500).parse(query));
    },
    async readDir(sessionId, dir) {
      const target = await inside(sessionId, dir);
      const entries = await readdir(target.real, { withFileTypes: true });
      return entries
        .filter((e) => e.name !== '.git')
        .map((e) => ({ name: e.name, path: target.label === '.' ? e.name : `${target.label}/${e.name}`, dir: e.isDirectory() }))
        .sort((a, b) => Number(b.dir) - Number(a.dir) || a.name.localeCompare(b.name));
    },
    async readFile(sessionId, file) {
      const target = await inside(sessionId, file);
      const data = await readFile(target.real);
      if (data.length > 2_000_000) throw new Error('This file is too large for the editor.');
      if (isBinary(data)) throw new Error('This is a binary file.');
      return { text: data.toString('utf8'), version: hash(data) };
    },
    async writeFile(sessionId, file, text, version) {
      const target = await inside(sessionId, file);
      if (hash(await readFile(target.real)) !== version) throw new Error('The file changed on disk. Reopen it before saving.');
      await writeFile(target.real, z.string().parse(text));
      return hash(text);
    },
    listChanges: (sessionId) => runner.changes(sessionId),
    async gitStatus(sessionId) {
      const { root } = projectOf(sessionId);
      const branch = await git(root, ['branch', '--show-current']);
      if (branch === null) return null;
      const diff = await git(root, ['diff', '--no-ext-diff', '--no-textconv', '--no-color', 'HEAD', '--', '.']);
      return { branch: branch.trim() || 'detached', diff: (diff ?? '').slice(0, 2_000_000) };
    },
    async listCommands(sessionId) {
      const { project } = store.get(sessionId);
      return project ? listCommands([commandDir(project), ...plugins.commandDirs()]) : [];
    },

    mcpStatus: async () => mcp.status(),
    sandboxStatus: () => core.sandbox.status(),
    async projectHooks(sessionId) {
      const { hooks, version, trusted, error } = await core.trust.read(projectOf(sessionId).root);
      return { commands: hooks.map((h) => `${h.event}: ${h.command}`), version, trusted, error };
    },
    trustHooks: (sessionId, version) => core.trust.trust(projectOf(sessionId).root, z.string().length(64).parse(version)),

    listPlugins: async () => plugins.list(),
    async installPlugin(source) {
      const names = await plugins.install(z.string().trim().min(1).max(4_096).parse(source));
      await core.syncServers();
      return names;
    },
    async setPlugin(name, enabled) {
      await plugins.setEnabled(name, z.boolean().parse(enabled));
      void core.syncServers();
    },
    async removePlugin(name) {
      await plugins.setEnabled(name, false);
      // Stop its servers first, since Windows cannot delete a program that is running.
      await core.syncServers();
      await plugins.remove(name);
    },

    transcribe: (audio, type) =>
      transcribe(settings.get(), settings.secret('voice'), Buffer.from(z.string().max(35_000_000).parse(audio), 'base64'), z.string().max(100).parse(type), core.fetch),
    syncStatus: async () => core.sync.status(),
    async syncNow() {
      if (core.sync.status().state === 'off') await core.startSync();
      else await core.sync.now();
      return core.sync.status();
    },
    remoteStatus: async () => services.remote?.().server.status() ?? { running: false, lan: false, port: 0, links: [], error: 'Remote access is managed where the server was started.' },
    async setRemote(on, lan) {
      if (!services.remote) throw new Error('Change this where the server was started.');
      const { server, save } = services.remote();
      if (z.boolean().parse(on)) await server.start(z.boolean().parse(lan) ? '0.0.0.0' : '127.0.0.1', 8722);
      else await server.stop();
      await save(on, lan);
      return server.status();
    },

    listShells: async () => terminals.shells(),
    termOpen: async (shell, cwd, cols, rows) => terminals.open(String(shell), cwd, Number(cols) || 80, Number(rows) || 24),
    termWrite: async (term, data) => terminals.write(term, String(data)),
    termResize: async (term, cols, rows) => terminals.resize(term, Number(cols), Number(rows)),
    termClose: async (term) => terminals.close(term),

    async putArtifact(html) {
      const key = randomUUID();
      artifacts.set(key, z.string().max(5_000_000).parse(html));
      // Only recent previews can be on screen.
      for (const old of [...artifacts.keys()].slice(0, -20)) artifacts.delete(old);
      return services.artifactUrl(key);
    },
    openExternal: (url) => desktop.openExternal(url),
  };
}

/** Browsers do these things themselves; see web-bridge.ts in the renderer. */
export const webDesktop = (applyTheme: Desktop['applyTheme'] = () => {}): Desktop => ({
  applyTheme,
  pickFolder: async () => null,
  saveText: async (name, text) => `data:text/markdown;charset=utf-8;name=${encodeURIComponent(name)},${encodeURIComponent(text)}`,
  openExternal: async () => {},
});
