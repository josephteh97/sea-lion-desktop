import { readFile } from 'node:fs/promises';
import type { SecretName, Settings, SettingsView } from '../shared/types.ts';
import { isMissing, writeAtomic } from './files.ts';

/** The subset of Electron's safeStorage we use, so tests can supply their own. */
export interface Vault {
  /** Who protects the encrypted data: the operating system, or only file permissions. */
  kind: 'os' | 'file';
  isEncryptionAvailable(): boolean;
  encryptString(text: string): Buffer;
  decryptString(data: Buffer): string;
}

export const DEFAULTS: Settings = {
  baseUrl: 'https://api.sea-lion.ai/v1',
  model: 'auto',
  effort: 'high',
  autoTitle: true,
  memory: true,
  maxTokens: 32_768,
  contextWindow: 262_144,
  customInstructions: '',
  theme: 'system',
  shell: '',
  mcpServers: [],
  sandbox: true,
  sandboxNetwork: true,
  hooks: {},
  searchProvider: 'none',
  searchUrl: '',
  voiceUrl: '',
  voiceModel: 'whisper-1',
  syncFolder: '',
};

/** Accepts https, or http on this computer. */
export function validateBaseUrl(value: string): string {
  const url = new URL(value);
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && local)) {
    throw new Error('The endpoint must use https (http is allowed only for localhost).');
  }
  return value.replace(/\/+$/, '');
}

export class SettingsStore {
  private settings: Settings = { ...DEFAULTS };
  /** Encrypted secrets by service, so one service's key is never sent to another. */
  private keys: Record<string, string> = {};
  private sessionKeys: Record<string, string> = {};

  constructor(private readonly file: string, private readonly vault: Vault) {}

  async load(): Promise<void> {
    try {
      const saved = JSON.parse(await readFile(this.file, 'utf8'));
      const { thinking, ...settings } = saved.settings ?? {};
      // Earlier versions could only turn thinking on or off.
      this.settings = { ...DEFAULTS, ...(thinking === false ? { effort: 'off' } : {}), ...settings };
      this.keys = saved.keys ?? {};
    } catch (error) {
      if (!isMissing(error)) console.error('Settings could not be read; using defaults.');
    }
  }

  get(): Settings {
    return this.settings;
  }

  view(): SettingsView {
    return { ...this.settings, hasKey: this.apiKey() !== '',
      hasSearchKey: this.secret('search') !== '', hasVoiceKey: this.secret('voice') !== '', hasSyncPassphrase: this.secret('sync') !== '',
      keyStorage: this.vault.isEncryptionAvailable() ? this.vault.kind : 'memory',
    };
  }

  async save(patch: Partial<Settings>): Promise<SettingsView> {
    const next = { ...this.settings };
    for (const key of Object.keys(DEFAULTS) as (keyof Settings)[]) {
      if (patch[key] !== undefined) Object.assign(next, { [key]: patch[key] });
    }
    next.baseUrl = validateBaseUrl(next.baseUrl);
    if (next.voiceUrl) next.voiceUrl = validateBaseUrl(next.voiceUrl);
    if (next.searchUrl) next.searchUrl = validateBaseUrl(next.searchUrl);
    next.maxTokens = Math.min(Math.max(Math.round(Number(next.maxTokens)) || DEFAULTS.maxTokens, 256), 131_072);
    next.contextWindow = Math.min(Math.max(Math.round(Number(next.contextWindow)) || DEFAULTS.contextWindow, 8_192), 1_048_576);
    this.settings = next;
    await this.persist();
    return this.view();
  }

  private slot(name: SecretName): string {
    if (name === 'api') return new URL(this.settings.baseUrl).origin;
    if (name === 'search') return `search:${this.settings.searchProvider}`;
    if (name === 'voice') return `voice:${this.settings.voiceUrl && new URL(this.settings.voiceUrl).origin}`;
    return 'sync';
  }

  apiKey = (): string => process.env.SEALION_API_KEY && this.settings.baseUrl === DEFAULTS.baseUrl ? process.env.SEALION_API_KEY : this.secret('api');

  secret(name: SecretName): string {
    const slot = this.slot(name);
    if (this.sessionKeys[slot]) return this.sessionKeys[slot];
    const encrypted = this.keys[slot];
    if (!encrypted) return '';
    try {
      return this.vault.decryptString(Buffer.from(encrypted, 'base64'));
    } catch {
      return '';
    }
  }

  async setSecret(name: SecretName, value: string): Promise<SettingsView> {
    const slot = this.slot(name);
    delete this.keys[slot];
    delete this.sessionKeys[slot];
    const trimmed = value.trim();
    if (trimmed && this.vault.isEncryptionAvailable()) {
      this.keys[slot] = this.vault.encryptString(trimmed).toString('base64');
    } else if (trimmed) {
      this.sessionKeys[slot] = trimmed;
    }
    await this.persist();
    return this.view();
  }

  private persist(): Promise<void> {
    return writeAtomic(this.file, JSON.stringify({ settings: this.settings, keys: this.keys }, null, 2));
  }
}
