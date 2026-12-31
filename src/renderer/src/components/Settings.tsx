import { useEffect, useState } from 'react';
import { EFFORT_NAMES, type ConnectionResult, HookConfig, McpServerConfig, SandboxStatus, SecretName, Settings } from '../../../shared/types.ts';
import { api } from '../bridge.ts';
import { attempt, set, useApp } from '../state.ts';
import { Dialog } from './Dialogs.tsx';
import { Plugins, Remote, SyncState } from './Extensions.tsx';
import { MemoryList } from './Memory.tsx';

type McpFile = Record<string, Omit<McpServerConfig, 'name' | 'enabled'> & { disabled?: boolean }>;

const toJson = (servers: McpServerConfig[]) =>
  servers.length
    ? JSON.stringify(Object.fromEntries(servers.map(({ name, enabled, ...rest }) => [name, { ...rest, ...(enabled ? {} : { disabled: true }) }])), null, 2)
    : '';

function fromJson(text: string): McpServerConfig[] {
  if (!text.trim()) return [];
  let parsed: { mcpServers?: McpFile } & McpFile;
  try {
    parsed = JSON.parse(text);
  } catch (error) {
    throw new Error(`The MCP configuration is not valid JSON: ${(error as Error).message}`);
  }
  return Object.entries((parsed.mcpServers ?? parsed) as McpFile).map(([name, { command, args, env, url, headers, disabled }]) => ({
    name, enabled: !disabled, command, args, env, url, headers,
  }));
}

const STORAGE = {
  os: 'It is encrypted by your operating system.',
  file: 'It is kept in a file only your account can read, without encryption.',
  memory: 'This system has no secure storage, so keys are forgotten when you close the app.',
};
const FIELDS = [
  'baseUrl', 'model', 'effort', 'autoTitle', 'memory', 'maxTokens', 'contextWindow', 'customInstructions', 'theme', 'sandbox', 'sandboxNetwork',
  'searchProvider', 'searchUrl', 'voiceUrl', 'voiceModel', 'syncFolder',
] as const satisfies readonly (keyof Settings)[];

export function SettingsDialog() {
  const saved = useApp((s) => s.settings)!;
  const mcp = useApp((s) => s.mcp);
  const [form, setForm] = useState<Settings>(saved);
  const [secrets, setSecrets] = useState<Record<SecretName, string>>({ api: '', search: '', voice: '', sync: '' });
  const [hookText, setHookText] = useState(() => (Object.keys(saved.hooks).length ? JSON.stringify(saved.hooks, null, 2) : ''));
  const [sandbox, setSandbox] = useState<SandboxStatus | null>(null);
  useEffect(() => void attempt(api.sandboxStatus().then(setSandbox)), []);
  const [mcpText, setMcpText] = useState(() => toJson(saved.mcpServers));
  const [test, setTest] = useState<ConnectionResult | 'busy' | null>(null);
  const [error, setError] = useState('');
  const change = <K extends keyof Settings>(name: K, value: Settings[K]) => setForm({ ...form, [name]: value });
  const close = () => set({ dialog: null });

  async function save(): Promise<boolean> {
    setError('');
    try {
      const plain = Object.fromEntries(FIELDS.map((name) => [name, form[name]])) as Partial<Settings>;
      const mcpServers = fromJson(mcpText);
      let hooks: HookConfig;
      try {
        hooks = hookText.trim() ? JSON.parse(hookText) : {};
        hooks = (hooks as { hooks?: HookConfig }).hooks ?? hooks;
      } catch (e) {
        throw new Error(`The hooks are not valid JSON: ${(e as Error).message}`);
      }
      let next = await api.saveSettings({
        ...plain, hooks,
        // Unchanged servers are left running.
        ...(toJson(mcpServers) === toJson(saved.mcpServers) ? {} : { mcpServers }),
      });
      for (const name of ['api', 'search', 'voice', 'sync'] as const) {
        if (secrets[name].trim()) next = await api.setSecret(name, secrets[name]);
      }
      setSecrets({ api: '', search: '', voice: '', sync: '' });
      set({ settings: next });
      return true;
    } catch (e) {
      setError((e as Error).message);
      return false;
    }
  }
  async function check(): Promise<void> {
    setTest('busy');
    setTest((await save()) ? await api.testConnection() : null);
  }

  const secret = (name: SecretName, isSaved: boolean, placeholder: string) => (
    <input
      type="password" autoComplete="off" value={secrets[name]} onChange={(e) => setSecrets({ ...secrets, [name]: e.target.value })}
      placeholder={isSaved ? 'Saved. Type a new one to replace it' : placeholder}
    />
  );
  const models = test && test !== 'busy' ? test.models : [];
  return (
    <Dialog title="Settings" onClose={close}>
      <form onSubmit={(e) => { e.preventDefault(); void save().then((ok) => ok && close()); }}>
        <h2>Connection</h2>
        <label>
          API key
          {secret('api', saved.hasKey, 'Paste your SEA-LION API key')}
        </label>
        <p className="hint">
          Get a free trial key from the <button type="button" className="link" onClick={() => void attempt(api.openExternal('https://playground.sea-lion.ai/'))}>SEA-LION Playground</button>.{' '}
          {STORAGE[saved.keyStorage]}
          {saved.hasKey && <> <button type="button" className="link" onClick={() => void attempt(api.setSecret('api', '').then((settings) => set({ settings })))}>Remove saved key</button></>}
        </p>
        <label>Endpoint <input value={form.baseUrl} onChange={(e) => change('baseUrl', e.target.value)} spellCheck={false} /></label>
        <label>
          Model
          <input list="models" value={form.model === 'auto' ? '' : form.model} placeholder="SEA-LION v5 397B (found automatically)" spellCheck={false} onChange={(e) => change('model', e.target.value.trim() || 'auto')} />
          <datalist id="models">{models.map((m) => <option key={m} value={m} />)}</datalist>
        </label>
        <div className="test">
          <button type="button" onClick={() => void check()} disabled={test === 'busy'}>{test === 'busy' ? 'Testing' : 'Save and test'}</button>
          {test && test !== 'busy' && (
            <p role="status" className={test.ok && test.resolved ? 'good' : 'error'}>
              {!test.ok ? test.error
                : test.resolved ? `Connected. Using ${test.resolved}.`
                  : 'Connected, but the chosen model is not available to this key. Choose one of these:'}
            </p>
          )}
        </div>
        {models.length > 0 && (
          <div className="models">
            {models.map((m) => <button type="button" key={m} aria-pressed={form.model === m} onClick={() => change('model', m)}>{m}</button>)}
          </div>
        )}

        <h2>Answers</h2>
        <label>Effort
          <select value={form.effort} onChange={(e) => change('effort', e.target.value as Settings['effort'])}>
            {Object.entries(EFFORT_NAMES).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
        </label>
        <p className="hint">How long the model thinks before it answers. Off is fastest. Low and Medium are requests that some servers follow only loosely.</p>
        <div className="pair">
          <label>Output limit (tokens) <input type="number" min={256} max={131072} value={form.maxTokens} onChange={(e) => change('maxTokens', e.target.valueAsNumber || 0)} /></label>
          <label>Context window (tokens) <input type="number" min={8192} max={1048576} value={form.contextWindow} onChange={(e) => change('contextWindow', e.target.valueAsNumber || 0)} /></label>
        </div>
        <label>Your instructions <textarea rows={3} value={form.customInstructions} onChange={(e) => change('customInstructions', e.target.value)} placeholder="Included in every conversation" /></label>

        <h2>Conversations and memory</h2>
        <label className="inline"><input type="checkbox" checked={form.autoTitle} onChange={(e) => change('autoTitle', e.target.checked)} /> Name conversations by topic</label>
        <p className="hint">Uses a small extra request after the first answer and then every five messages. Names you type yourself are kept.</p>
        <label className="inline"><input type="checkbox" checked={form.memory} onChange={(e) => change('memory', e.target.checked)} /> Remember things between conversations</label>
        <p className="hint">These are sent to the model with every conversation. The agent can add to them, and can look up your earlier conversations.</p>
        <MemoryList />

        <h2>Appearance</h2>
        <label>Theme
          <select value={form.theme} onChange={(e) => change('theme', e.target.value as Settings['theme'])}>
            <option value="system">Match the system</option><option value="light">Light</option><option value="dark">Dark</option>
          </select>
        </label>

        <h2>Command sandbox</h2>
        <label className="inline"><input type="checkbox" checked={form.sandbox} onChange={(e) => change('sandbox', e.target.checked)} /> Run the agent’s commands in a sandbox</label>
        {form.sandbox && sandbox && sandbox.kind !== 'none' && <p className="hint">Using {sandbox.kind === 'bubblewrap' ? 'bubblewrap, built on Linux namespaces' : 'a Windows low-integrity process'}. Docker is not needed.</p>}
        {form.sandbox && sandbox && <p className={sandbox.kind === 'none' ? 'warning' : 'hint'}>{sandbox.detail}{sandbox.kind === 'none' && ' You will be asked before every command.'}</p>}
        {form.sandbox && sandbox?.kind === 'low-integrity' && <p className="hint">Windows marks each project folder as writable for restricted programs. Turning the sandbox off removes the mark.</p>}
        {form.sandbox && sandbox?.kind === 'bubblewrap' && (
          <label className="inline"><input type="checkbox" checked={form.sandboxNetwork} onChange={(e) => change('sandboxNetwork', e.target.checked)} /> Let sandboxed commands use the network</label>
        )}

        <h2>Web search</h2>
        <label>Provider
          <select value={form.searchProvider} onChange={(e) => change('searchProvider', e.target.value as Settings['searchProvider'])}>
            <option value="none">Off</option><option value="tavily">Tavily</option><option value="brave">Brave Search</option><option value="searxng">SearXNG (your own server)</option>
          </select>
        </label>
        {(form.searchProvider === 'tavily' || form.searchProvider === 'brave') && (
          <label>Search API key {secret('search', saved.hasSearchKey && saved.searchProvider === form.searchProvider, 'Key from the provider’s website')}</label>
        )}
        {form.searchProvider === 'searxng' && (
          <label>Server address <input value={form.searchUrl} onChange={(e) => change('searchUrl', e.target.value.trim())} placeholder="http://localhost:8080" spellCheck={false} /></label>
        )}

        <h2>Voice</h2>
        <label>Transcription endpoint <input value={form.voiceUrl} onChange={(e) => change('voiceUrl', e.target.value.trim())} placeholder="http://localhost:8000/v1" spellCheck={false} /></label>
        <p className="hint">SEA-LION does not transcribe speech. Use any OpenAI-compatible service, or run a Whisper server yourself to keep recordings on your computer. Reading aloud uses your system’s voices.</p>
        {form.voiceUrl && (
          <div className="pair">
            <label>Transcription model <input value={form.voiceModel} onChange={(e) => change('voiceModel', e.target.value.trim())} spellCheck={false} /></label>
            <label>Transcription key {secret('voice', saved.hasVoiceKey, 'If the service needs one')}</label>
          </div>
        )}

        <h2>Sync</h2>
        <label>Folder <input value={form.syncFolder} onChange={(e) => change('syncFolder', e.target.value)} placeholder="A folder kept in sync by OneDrive, Dropbox or Syncthing" spellCheck={false} /></label>
        {form.syncFolder && <label>Passphrase {secret('sync', saved.hasSyncPassphrase, 'At least 10 characters, the same on every device')}</label>}
        <p className="hint">Conversations are encrypted before they are written there. If you forget the passphrase, the synced copies cannot be opened.</p>
        <SyncState />

        <h2>Remote access</h2>
        <Remote />

        <h2>Plugins</h2>
        <Plugins />

        <h2>Hooks</h2>
        <label>Commands to run on events
          <textarea rows={5} className="mono" value={hookText} onChange={(e) => setHookText(e.target.value)} spellCheck={false}
            placeholder={'{\n  "PostToolUse": [{ "matcher": "Edit|Write", "command": "npm run format" }]\n}'} />
        </label>
        <p className="hint">Events: SessionStart, UserPromptSubmit, PreToolUse, PostToolUse, Stop. Details arrive as JSON on standard input, and exit code 2 blocks the action. Hooks run outside the sandbox.</p>

        <h2>MCP servers</h2>
        <label>Configuration
          <textarea rows={6} className="mono" value={mcpText} onChange={(e) => setMcpText(e.target.value)} spellCheck={false}
            placeholder={'{\n  "files": { "command": "npx", "args": ["-y", "some-mcp-server"] }\n}'} />
        </label>
        <p className="hint">Servers run as programs on your computer with your access. Add only ones you trust. Values here are stored unencrypted.</p>
        {mcp.length > 0 && (
          <ul className="servers">
            {mcp.map((s) => <li key={s.name} data-state={s.state}><strong>{s.name}</strong> {s.state}{s.state === 'connected' && `, ${s.tools.length} tools`}{s.error && `: ${s.error}`}</li>)}
          </ul>
        )}
        {error && <p className="error" role="alert">{error}</p>}
        <div className="dialog-actions">
          <button type="button" onClick={close}>Cancel</button>
          <button type="submit" className="primary">Save</button>
        </div>
      </form>
    </Dialog>
  );
}
