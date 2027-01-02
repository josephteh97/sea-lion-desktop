export type SessionKind = 'chat' | 'code';
/** 'ask' is shown as Manual. */
export type Mode = 'plan' | 'ask' | 'edits' | 'auto' | 'full';
export const MODE_NAMES: Record<Mode, string> = { plan: 'Plan', ask: 'Manual', edits: 'Accept edits', auto: 'Auto', full: 'Full access' };
/** In a plain chat there are no files to edit, so only these differ. */
export const CHAT_MODES: Mode[] = ['plan', 'ask', 'auto'];
export type Effort = 'off' | 'low' | 'medium' | 'high';
export const EFFORT_NAMES: Record<Effort, string> = { off: 'Off', low: 'Low', medium: 'Medium', high: 'High' };
export type Theme = 'system' | 'light' | 'dark';

export interface Attachment {
  name: string;
  kind: 'image' | 'text';
  /** A data URL for images, plain text otherwise. */
  data: string;
}

export type ToolStatus = 'pending' | 'approval' | 'running' | 'done' | 'error' | 'denied';

export interface ToolRun {
  id: string;
  name: string;
  /** Raw JSON as sent by the model. */
  args: string;
  status: ToolStatus;
  output?: string;
  diff?: string;
  path?: string;
}

export interface UserMessage {
  id: string;
  role: 'user';
  ts: number;
  text: string;
  attachments?: Attachment[];
  /** What the model sees when it differs from `text` (expanded commands and mentions). */
  expanded?: string;
}

export interface AssistantMessage {
  id: string;
  role: 'assistant';
  ts: number;
  text: string;
  model: string;
  reasoning?: string;
  reasoningField?: 'reasoning' | 'reasoning_content';
  tools?: ToolRun[];
  error?: string;
  note?: string;
}

export type Message = UserMessage | AssistantMessage;

export interface Todo {
  text: string;
  status: 'pending' | 'in_progress' | 'done';
}

export interface Session {
  id: string;
  kind: SessionKind;
  title: string;
  /** Set when the user typed the title, which then stays. */
  renamed?: boolean;
  /** How many messages the user had sent when the title was last chosen automatically. */
  titled?: number;
  pinned: boolean;
  createdAt: number;
  updatedAt: number;
  project?: string;
  mode: Mode;
  messages: Message[];
  todos: Todo[];
  compaction?: { summary: string; throughId: string };
  usedTokens: number;
  /** Everything the server has reported for this conversation, over all requests. */
  spent?: Spent;
}

/** Tokens the model read and wrote. */
export interface Spent {
  input: number;
  output: number;
}

export type SessionSummary = Pick<Session, 'id' | 'kind' | 'title' | 'pinned' | 'updatedAt' | 'project'>;

export interface ModelInfo {
  id: string;
  /** Tokens the model can take in, when the server says. */
  window?: number;
}
/** Guards, embeddings and the like share the list with models that can hold a conversation. */
export const canChat = (id: string) => !/guard|embed|rerank|specdecoder|whisper|(^|\/)(bge|gte|e5)-/i.test(id);
/** How full the context window is, for people. */
export function contextUsed(tokens: number, window: number): string {
  const percent = (tokens / window) * 100;
  return `${percent > 0 && percent < 1 ? '<1' : Math.min(100, Math.round(percent))}% of context used`;
}

export interface MemoryEntry {
  id: string;
  text: string;
  ts: number;
  /** Folder of the project it belongs to; absent when it applies everywhere. */
  project?: string;
}

export interface McpServerConfig {
  name: string;
  enabled: boolean;
  command?: string;
  args?: string[];
  env?: Record<string, string>;
  url?: string;
  headers?: Record<string, string>;
}

export interface McpStatus {
  name: string;
  state: 'disabled' | 'connecting' | 'connected' | 'error';
  tools: string[];
  error?: string;
}

export type HookEvent = 'SessionStart' | 'UserPromptSubmit' | 'PreToolUse' | 'PostToolUse' | 'Stop';
export type HookConfig = Partial<Record<HookEvent, { matcher?: string; command?: string; hooks?: { type?: string; command?: string }[] }[]>>;
export type SecretName = 'api' | 'search' | 'voice' | 'sync';

export interface SandboxStatus {
  kind: 'bubblewrap' | 'low-integrity' | 'none';
  detail: string;
}

export interface PluginInfo {
  name: string;
  version: string;
  description: string;
  enabled: boolean;
  commands: string[];
  skills: string[];
  /** Every program or server the plugin would start once enabled. */
  runs: string[];
  error?: string;
}

export interface ProjectHooks {
  commands: string[];
  version: string;
  trusted: boolean;
  error?: string;
}

export interface SyncStatus {
  state: 'off' | 'on' | 'error';
  lastSync?: number;
  error?: string;
}

export interface RemoteStatus {
  running: boolean;
  lan: boolean;
  port: number;
  /** Addresses that sign the visitor in. Treat them as passwords. */
  links: string[];
  error?: string;
}

export interface Settings {
  baseUrl: string;
  /** 'auto' resolves to the 397B flagship. */
  model: string;
  effort: Effort;
  /** Name conversations by topic. */
  autoTitle: boolean;
  /** Remember facts between conversations and let the agent look up earlier ones. */
  memory: boolean;
  maxTokens: number;
  contextWindow: number;
  customInstructions: string;
  theme: Theme;
  mcpServers: McpServerConfig[];
  sandbox: boolean;
  /** Linux only: whether sandboxed commands may use the network. */
  sandboxNetwork: boolean;
  hooks: HookConfig;
  searchProvider: 'none' | 'tavily' | 'brave' | 'searxng';
  searchUrl: string;
  voiceUrl: string;
  voiceModel: string;
  syncFolder: string;
}

export interface SettingsView extends Settings {
  hasKey: boolean;
  hasSearchKey: boolean;
  hasVoiceKey: boolean;
  hasSyncPassphrase: boolean;
  /** `memory` means secrets are forgotten on exit, since the system offers no safe place. */
  keyStorage: 'os' | 'file' | 'memory';
}

export interface ConnectionResult {
  ok: boolean;
  models: string[];
  /** The model that will be used, or null when the preferred one is unavailable. */
  resolved: string | null;
  error?: string;
}

export interface Approval {
  id: string;
  sessionId: string;
  toolId: string;
  tool: string;
  title: string;
  detail: string;
  diff?: string;
  reason?: string;
  /** Label for "allow for this session"; absent when a session rule is not offered. */
  sessionLabel?: string;
}

export type Decision = { action: 'once' | 'session' } | { action: 'deny'; feedback?: string };

export interface FileChange {
  path: string;
  status: 'added' | 'modified' | 'deleted';
  diff: string;
}

export interface DirEntry {
  name: string;
  path: string;
  dir: boolean;
}

export interface CommandInfo {
  name: string;
  description: string;
}

export interface RewindPreview {
  files: string[];
  ranCommands: boolean;
}

export type RunState = 'idle' | 'running' | 'waiting';

export type AppEvent =
  | { type: 'session'; session: SessionSummary }
  | { type: 'meta'; sessionId: string; mode: Mode; todos: Todo[]; usedTokens: number; spent?: Spent; compacted: boolean }
  | { type: 'message'; sessionId: string; message: Message }
  | { type: 'state'; sessionId: string; state: RunState; detail?: string }
  | { type: 'approval'; approval: Approval }
  | { type: 'approval-done'; id: string }
  | { type: 'reload'; sessionId: string }
  | { type: 'settings' }
  | { type: 'memory' }
  | { type: 'mcp'; servers: McpStatus[] };

/** Everything the renderer may ask the main process to do. */
export interface Api {
  getSettings(): Promise<SettingsView>;
  saveSettings(patch: Partial<Settings>): Promise<SettingsView>;
  setSecret(name: SecretName, value: string): Promise<SettingsView>;
  testConnection(): Promise<ConnectionResult>;
  /** Models this key can chat with. */
  listModels(): Promise<ModelInfo[]>;

  listSessions(query: string): Promise<SessionSummary[]>;
  getSession(id: string): Promise<{ session: Session; state: RunState; approvals: Approval[] }>;
  createSession(kind: SessionKind, project?: string): Promise<Session>;
  updateSession(id: string, patch: { title?: string; pinned?: boolean; mode?: Mode }): Promise<void>;
  deleteSession(id: string): Promise<void>;
  exportSession(id: string): Promise<string | null>;

  send(id: string, text: string, attachments: Attachment[]): Promise<void>;
  stop(id: string): Promise<void>;
  regenerate(id: string): Promise<void>;
  compact(id: string): Promise<void>;
  respond(approvalId: string, decision: Decision): Promise<void>;
  previewRewind(id: string, messageId: string): Promise<RewindPreview>;
  rewind(id: string, messageId: string, restoreFiles: boolean): Promise<string>;

  listMemory(): Promise<MemoryEntry[]>;
  /** Adds an entry, or changes the one with this ID. */
  saveMemory(text: string, id?: string): Promise<MemoryEntry>;
  removeMemory(id: string): Promise<void>;

  pickFolder(): Promise<string | null>;
  findFiles(id: string, query: string): Promise<string[]>;
  readDir(id: string, path: string): Promise<DirEntry[]>;
  readFile(id: string, path: string): Promise<{ text: string; version: string }>;
  writeFile(id: string, path: string, text: string, version: string): Promise<string>;
  listChanges(id: string): Promise<FileChange[]>;
  gitStatus(id: string): Promise<{ branch: string; diff: string } | null>;
  listCommands(id: string): Promise<CommandInfo[]>;

  mcpStatus(): Promise<McpStatus[]>;
  sandboxStatus(): Promise<SandboxStatus>;
  projectHooks(id: string): Promise<ProjectHooks>;
  trustHooks(id: string, version: string): Promise<void>;

  listPlugins(): Promise<PluginInfo[]>;
  installPlugin(source: string): Promise<string[]>;
  setPlugin(name: string, enabled: boolean): Promise<void>;
  removePlugin(name: string): Promise<void>;

  transcribe(audio: string, type: string): Promise<string>;
  syncStatus(): Promise<SyncStatus>;
  syncNow(): Promise<SyncStatus>;
  remoteStatus(): Promise<RemoteStatus>;
  setRemote(on: boolean, lan: boolean): Promise<RemoteStatus>;

  putArtifact(html: string): Promise<string>;
  openExternal(url: string): Promise<void>;
}

export const API_METHODS = [
  'getSettings', 'saveSettings', 'setSecret', 'testConnection', 'listModels',
  'listSessions', 'getSession', 'createSession', 'updateSession', 'deleteSession', 'exportSession',
  'send', 'stop', 'regenerate', 'compact', 'respond', 'previewRewind', 'rewind',
  'listMemory', 'saveMemory', 'removeMemory',
  'pickFolder', 'findFiles', 'readDir', 'readFile', 'writeFile', 'listChanges', 'gitStatus', 'listCommands',
  'mcpStatus', 'sandboxStatus', 'projectHooks', 'trustHooks',
  'listPlugins', 'installPlugin', 'setPlugin', 'removePlugin', 'transcribe', 'syncStatus', 'syncNow', 'remoteStatus', 'setRemote',
  'putArtifact', 'openExternal',
] as const satisfies readonly (keyof Api)[];
