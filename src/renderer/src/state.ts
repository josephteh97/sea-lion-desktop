import { useSyncExternalStore } from 'react';
import type { Approval, Attachment, McpStatus, Message, Mode, ModelInfo, RunState, Session, SessionSummary, SettingsView } from '../../shared/types.ts';
import { api } from './bridge.ts';

export type View = 'chat' | 'code';
export type Panel = 'files' | 'changes' | 'preview' | null;

interface State {
  settings: SettingsView | null;
  view: View;
  sessions: SessionSummary[];
  query: string;
  session: Session | null;
  run: Record<string, { state: RunState; detail?: string }>;
  approvals: Approval[];
  mcp: McpStatus[];
  models: ModelInfo[];
  panel: Panel;
  openFile: string | null;
  preview: string | null;
  dialog: 'settings' | 'help' | null;
  rewindTo: string | null;
  draft: string;
  toast: string | null;
  /** The sidebar is a drawer on narrow screens. */
  menu: boolean;
  /** Mode for a chat that has not started yet. */
  nextMode: Mode;
  /** Changes whenever the saved memories do. */
  memoryVersion: number;
}

let state: State = {
  settings: null, view: 'chat', sessions: [], query: '', session: null, run: {}, approvals: [], mcp: [], models: [],
  panel: null, openFile: null, preview: null, dialog: null, rewindTo: null, draft: '', toast: null, menu: false, nextMode: 'ask', memoryVersion: 0,
};
const listeners = new Set<() => void>();

export const get = () => state;
export function set(patch: Partial<State>): void {
  state = { ...state, ...patch };
  for (const listener of listeners) listener();
}
export function useApp<T>(select: (state: State) => T): T {
  return useSyncExternalStore((listener) => (listeners.add(listener), () => listeners.delete(listener)), () => select(state));
}

let toastTimer = 0;
export function toast(text: string): void {
  set({ toast: text });
  clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => set({ toast: null }), 6000);
}
/** Runs an action and shows its failure instead of losing it. */
export const attempt = <T>(work: Promise<T>): Promise<T | undefined> =>
  work.catch((error: Error) => {
    toast(error.message);
    return undefined;
  });

export async function refreshSessions(): Promise<void> {
  const { query } = state;
  const sessions = await api.listSessions(query);
  if (query === state.query) set({ sessions });
}

function upsert(messages: Message[], message: Message): Message[] {
  const index = messages.findLastIndex((m) => m.id === message.id);
  return index < 0 ? [...messages, message] : messages.with(index, message);
}

export function start(): void {
  window.bridge.onEvent((event) => {
    const { session } = state;
    switch (event.type) {
      case 'session':
        void refreshSessions();
        if (session?.id === event.session.id) set({ session: { ...session, title: event.session.title } });
        break;
      case 'meta':
        if (session?.id === event.sessionId) {
          set({ session: {
            ...session, mode: event.mode, todos: event.todos, usedTokens: event.usedTokens, spent: event.spent,
          } });
        }
        break;
      case 'message':
        if (session?.id === event.sessionId) set({ session: { ...session, messages: upsert(session.messages, event.message) } });
        break;
      case 'state':
        set({ run: { ...state.run, [event.sessionId]: { state: event.state, detail: event.detail } } });
        break;
      case 'approval':
        set({ approvals: [...state.approvals.filter((a) => a.id !== event.approval.id), event.approval] });
        break;
      case 'approval-done':
        set({ approvals: state.approvals.filter((a) => a.id !== event.id) });
        break;
      case 'reload':
        void attempt(refreshSessions());
        if (session && (event.sessionId === session.id || event.sessionId === '*')) void reload(session.id);
        break;
      case 'settings':
        void attempt(api.getSettings().then((settings) => {
          const before = state.settings;
          set({ settings });
          if (!state.models.length || before?.baseUrl !== settings.baseUrl || before.hasKey !== settings.hasKey) void refreshModels();
        }));
        break;
      case 'memory':
        set({ memoryVersion: state.memoryVersion + 1 });
        break;
      case 'mcp':
        set({ mcp: event.servers });
        break;
    }
  });
  void attempt(api.getSettings().then((settings) => {
    set({ settings });
    if (settings.hasKey) void refreshModels();
  }));
  void attempt(api.mcpStatus().then((mcp) => set({ mcp })));
  void attempt(refreshSessions());
}

/** Fetches a conversation again after it changed elsewhere, leaving the rest of the view alone. */
async function reload(id: string): Promise<void> {
  const fresh = await api.getSession(id).catch(() => null);
  if (state.session?.id !== id) return;
  if (!fresh) return goHome(state.session.kind);
  set({
    session: fresh.session, run: { ...state.run, [id]: { state: fresh.state } },
    approvals: [...state.approvals.filter((a) => a.sessionId !== id), ...fresh.approvals],
  });
}

export async function openSession(id: string): Promise<void> {
  const { session, approvals, state: run } = await api.getSession(id);
  set({
    session, view: session.kind, menu: false, draft: '', openFile: null, preview: null,
    panel: session.kind === 'code' && state.panel !== 'preview' ? state.panel : null,
    run: { ...state.run, [id]: { state: run } },
    approvals: [...state.approvals.filter((a) => a.sessionId !== id), ...approvals],
  });
}

export const goHome = (view: 'chat' | 'code') => set({ view, menu: false, session: null, draft: '', openFile: null, preview: null, panel: null });

export async function openProject(folder?: string): Promise<void> {
  const project = folder ?? (await api.pickFolder());
  if (project) set({ session: await api.createSession('code', project), view: 'code', menu: false, draft: '', openFile: null, panel: state.panel === 'preview' ? null : state.panel });
}

export async function sendPrompt(text: string, attachments: Attachment[]): Promise<void> {
  let { session } = state;
  if (!session) {
    const mode = state.nextMode;
    session = { ...(await api.createSession('chat')), mode };
    if (mode !== 'ask') await api.updateSession(session.id, { mode });
    // Planning is for one conversation; Auto stays chosen.
    set({ session, nextMode: mode === 'plan' ? 'ask' : mode });
  }
  await api.send(session.id, text, attachments);
}

export async function setMode(mode: Mode): Promise<void> {
  const { session } = state;
  if (!session) return set({ nextMode: mode });
  if (mode === 'full' && !confirm('Give full access?\n\nThe agent will edit files and run commands on this computer without asking, including outside the project folder. Use it only for projects and instructions you trust.')) return;
  await api.updateSession(session.id, { mode });
  if (state.session?.id === session.id) set({ session: { ...state.session, mode } });
}

export async function showPreview(code: string, language: string): Promise<void> {
  const page = language === 'svg'
    ? `<!doctype html><style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#fff}svg{max-width:100%;height:auto}</style>${code}`
    : code;
  set({ preview: await api.putArtifact(page), panel: 'preview' });
}

/** Room in the model now in use. The server may report less than the setting. */
export function contextWindow({ settings, models }: State): number {
  const limit = settings!.contextWindow;
  const known = settings!.model === 'auto' ? models.find((m) => /sea-lion-v5-397b/i.test(m.id)) : models.find((m) => m.id === settings!.model);
  return Math.min(limit, known?.window ?? limit);
}

/** Without a key there is nothing to list, and the interface says so elsewhere. */
export async function refreshModels(): Promise<void> {
  const models = await api.listModels().catch(() => []);
  set({ models });
}
