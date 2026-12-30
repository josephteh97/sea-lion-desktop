import { useEffect, useState } from 'react';
import type { PluginInfo, ProjectHooks, RemoteStatus, SyncStatus } from '../../../shared/types.ts';
import { api } from '../bridge.ts';
import { attempt, toast, useApp } from '../state.ts';
import { CopyButton } from './Message.tsx';

export function Plugins() {
  const [plugins, setPlugins] = useState<PluginInfo[]>([]);
  const [source, setSource] = useState('');
  const [busy, setBusy] = useState(false);
  const refresh = () => attempt(api.listPlugins().then(setPlugins));
  useEffect(() => void refresh(), []);
  const act = async (work: Promise<unknown>) => {
    setBusy(true);
    await attempt(work);
    await refresh();
    setBusy(false);
  };
  const enable = (plugin: PluginInfo) => {
    if (plugin.runs.length && !confirm(`Enable ${plugin.name}?\n\nIt will run these on your computer, outside the sandbox:\n\n${plugin.runs.join('\n')}`)) return;
    void act(api.setPlugin(plugin.name, true));
  };
  return (
    <>
      <div className="with-button">
        <input
          value={source} onChange={(e) => setSource(e.target.value)} aria-label="Plugin source" spellCheck={false}
          placeholder="https:// address of a git repository, or a folder path"
          onKeyDown={(e) => e.key === 'Enter' && e.preventDefault()}
        />
        <button type="button" disabled={busy || !source.trim()} onClick={() => void act(api.installPlugin(source).then((names) => { setSource(''); toast(`Installed ${names.join(', ')}. Review it, then enable it.`); }))}>
          {busy ? 'Working' : 'Install'}
        </button>
      </div>
      <p className="hint">Plugins add commands, skills, hooks and MCP servers. Those made for Claude Code mostly work. They start disabled.</p>
      {plugins.map((plugin) => (
        <details key={plugin.name} className="plugin">
          <summary><strong>{plugin.name}</strong> {plugin.version} <span className="quiet">{plugin.error ? 'cannot be read' : plugin.enabled ? 'enabled' : 'disabled'}</span></summary>
          {plugin.error ? <p className="error">{plugin.error}</p> : <p>{plugin.description}</p>}
          {plugin.commands.length > 0 && <p>Commands: {plugin.commands.map((c) => `/${c}`).join(', ')}</p>}
          {plugin.skills.length > 0 && <p>Skills: {plugin.skills.join(', ')}</p>}
          {plugin.runs.length > 0 && <><p>Runs on your computer:</p><pre>{plugin.runs.join('\n')}</pre></>}
          <div className="with-button">
            {!plugin.error && (plugin.enabled
              ? <button type="button" disabled={busy} onClick={() => void act(api.setPlugin(plugin.name, false))}>Disable</button>
              : <button type="button" disabled={busy} onClick={() => enable(plugin)}>Enable</button>)}
            <button type="button" disabled={busy} onClick={() => confirm(`Remove ${plugin.name}?`) && void act(api.removePlugin(plugin.name))}>Remove</button>
          </div>
        </details>
      ))}
    </>
  );
}

export function Remote() {
  const [status, setStatus] = useState<RemoteStatus | null>(null);
  const [lan, setLan] = useState(false);
  useEffect(() => void attempt(api.remoteStatus().then((s) => { setStatus(s); setLan(s.lan); })), []);
  const change = (on: boolean) => void attempt(api.setRemote(on, lan).then(setStatus));
  if (!status) return null;
  return (
    <>
      <p className="hint">Use this app from a phone or another computer. It keeps running here, so this computer must stay on. Whoever has the link has full control of the app, its terminal included.</p>
      {!status.running && (
        <label className="inline"><input type="checkbox" checked={lan} onChange={(e) => setLan(e.target.checked)} /> Allow other devices on the network, not just this computer</label>
      )}
      {lan && <p className="warning">The connection is not encrypted. Use it only over a VPN such as Tailscale or WireGuard, or a network you fully trust.</p>}
      <div className="with-button"><button type="button" onClick={() => change(!status.running)}>{status.running ? 'Turn off remote access' : 'Turn on remote access'}</button></div>
      {status.links.map((link) => (
        <div key={link} className="with-button"><code className="secret-link">{link.replace(/#.*/, '#…')}</code><CopyButton text={() => link} label="Copy sign-in link" /></div>
      ))}
      {status.error && <p className="error">{status.error}</p>}
    </>
  );
}

export function SyncState() {
  const [status, setStatus] = useState<SyncStatus | null>(null);
  const folder = useApp((s) => s.settings?.syncFolder);
  const saved = useApp((s) => s.settings?.hasSyncPassphrase);
  useEffect(() => void attempt(api.syncStatus().then(setStatus)), [folder, saved]);
  if (!status || !folder || !saved) return null;
  return (
    <div className="test">
      <button type="button" onClick={() => void attempt(api.syncNow().then(setStatus))}>Sync now</button>
      <p role="status" className={status.state === 'error' ? 'error' : 'good'}>
        {status.state === 'error' ? status.error : status.lastSync ? `Last synced ${new Date(status.lastSync).toLocaleTimeString()}` : 'Not synced yet'}
      </p>
    </div>
  );
}

export function HooksBanner({ id }: { id: string }) {
  const [hooks, setHooks] = useState<ProjectHooks | null>(null);
  const [hidden, setHidden] = useState(false);
  useEffect(() => void attempt(api.projectHooks(id).then(setHooks)), [id]);
  if (!hooks || hooks.trusted || hidden) return null;
  return (
    <section className="approval column" aria-label="Project hooks">
      <h2>{hooks.error ? 'This project’s hooks file is not valid' : 'This project wants to run commands automatically'}</h2>
      {hooks.error ? <p>{hooks.error}</p> : <pre>{hooks.commands.join('\n') || 'The file defines no hooks.'}</pre>}
      <div className="approval-actions">
        {!hooks.error && <button className="primary" onClick={() => void attempt(api.trustHooks(id, hooks.version).then(() => setHidden(true)))}>Trust these commands</button>}
        <button onClick={() => setHidden(true)}>Not now</button>
      </div>
    </section>
  );
}
