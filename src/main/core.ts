import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import type { AppEvent, Settings } from '../shared/types.ts';
import { commandDir } from './agent/project.ts';
import { Runner } from './agent/runner.ts';
import { Sandbox } from './agent/sandbox.ts';
import { parseHooks, ProjectTrust } from './hooks.ts';
import type { Endpoint } from './llm.ts';
import { McpManager } from './mcp.ts';
import { Memory } from './memory.ts';
import { PluginManager, readSkills } from './plugins.ts';
import { webSearch } from './services.ts';
import { SettingsStore, type Vault } from './settings.ts';
import { SessionStore } from './store.ts';
import { Sync } from './sync.ts';

export interface CoreOptions {
  dataDir: string;
  vault: Vault;
  fetch: typeof fetch;
  /** The Windows sandbox helper program. */
  sandboxHelper: string;
}

/** Everything behind the interface, shared by the desktop app, the server and the terminal client. */
export async function createCore({ dataDir, vault, fetch: fetcher, sandboxHelper }: CoreOptions) {
  await mkdir(dataDir, { recursive: true, mode: 0o700 });
  const listeners = new Set<(event: AppEvent) => void>();
  const emit = (event: AppEvent) => listeners.forEach((listener) => listener(event));

  const settings = new SettingsStore(path.join(dataDir, 'settings.json'), vault);
  const store = new SessionStore(path.join(dataDir, 'sessions'));
  const plugins = new PluginManager(path.join(dataDir, 'plugins'));
  const trust = new ProjectTrust(path.join(dataDir, 'trusted-hooks.json'));
  const memory = new Memory(path.join(dataDir, 'memory.json'), () => emit({ type: 'memory' }));
  await Promise.all([memory.load(), settings.load(), store.load(), plugins.load(), trust.load()]);

  const sandbox = new Sandbox(dataDir, sandboxHelper);
  const mcp = new McpManager((servers) => emit({ type: 'mcp', servers }));
  const endpoint = (): Endpoint => ({ baseUrl: settings.get().baseUrl, apiKey: settings.apiKey(), fetch: fetcher });
  const runner = new Runner({
    store, memory, mcp, emit, endpoint, sandbox,
    settings: () => settings.get(),
    async hooks(root) {
      const project = await trust.read(root);
      return [...parseHooks(settings.get().hooks), ...plugins.hooks(), ...(project.trusted ? project.hooks : [])];
    },
    async skills(root) {
      const own = await Promise.all(['.sealion/skills', '.agents/skills', '.claude/skills'].map((dir) => readSkills(path.join(root, dir))));
      return [...new Map([...plugins.skills(), ...own.reverse().flat()].map((s) => [s.name, s])).values()];
    },
    commandDirs: (root) => [commandDir(root), ...plugins.commandDirs()],
    get search() {
      const { searchProvider, searchUrl } = settings.get();
      const ready = searchProvider === 'searxng' ? !!searchUrl : searchProvider !== 'none' && settings.secret('search') !== '';
      return ready ? (query: string, signal: AbortSignal) => webSearch(settings.get(), settings.secret('search'), query, fetcher, signal) : null;
    },
  });
  const sync = new Sync({
    store, memory, stateFile: path.join(dataDir, 'sync-state.json'),
    isBusy: (id) => runner.state(id).state !== 'idle',
    onChange: (sessionId) => emit({ type: 'reload', sessionId }),
  });

  // Share a conversation soon after each answer, not just once a minute.
  let syncSoon: NodeJS.Timeout | undefined;
  listeners.add((event) => {
    if (event.type !== 'state' || event.state !== 'idle') return;
    clearTimeout(syncSoon);
    syncSoon = setTimeout(() => void sync.now(), 2_000);
    syncSoon.unref();
  });

  return {
    settings, store, memory, plugins, trust, sandbox, mcp, runner, sync, endpoint, emit, fetch: fetcher,
    subscribe(listener: (event: AppEvent) => void) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    syncServers: () => mcp.sync([...settings.get().mcpServers, ...plugins.servers()]),
    startSync: () => sync.start(settings.get().syncFolder, settings.secret('sync')),
    /** Starts background parts. Failures show up in their own status rather than stopping the app. */
    start(): void {
      void this.syncServers();
      this.startSync().catch(() => {});
    },
    async close(): Promise<void> {
      clearTimeout(syncSoon);
      runner.disposeAll();
      await store.flushAll();
      await Promise.allSettled([sync.now(), mcp.close()]);
      sync.stop();
    },
  };
}

export type Core = Awaited<ReturnType<typeof createCore>>;
export type { Settings };
