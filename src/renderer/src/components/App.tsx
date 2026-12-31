import { Menu } from 'lucide-react';
import { useEffect } from 'react';
import { goHome, openProject, attempt, set, useApp } from '../state.ts';
import { HelpDialog, RewindDialog } from './Dialogs.tsx';
import { SessionView } from './SessionView.tsx';
import { SettingsDialog } from './Settings.tsx';
import { Sidebar } from './Sidebar.tsx';
import { SidePanel } from './SidePanel.tsx';

export function App() {
  const settings = useApp((s) => s.settings);
  const dialog = useApp((s) => s.dialog);
  const rewindTo = useApp((s) => s.rewindTo);
  const panel = useApp((s) => s.panel);
  const toast = useApp((s) => s.toast);

  useEffect(() => {
    if (settings) document.documentElement.dataset.theme = settings.theme;
  }, [settings]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (!event.ctrlKey || event.altKey) return;
      const key = event.key.toLowerCase();
      if (key === ',') set({ dialog: 'settings' });
      else if (key === 'n' && !event.shiftKey) goHome('chat');
      else if (key === 'o' && !event.shiftKey) void attempt(openProject());
      else return;
      event.preventDefault();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, []);

  const menu = useApp((s) => s.menu);
  if (!settings) return null;
  return (
    <div className="app" data-menu={menu}>
      <Sidebar />
      <button className="scrim" aria-label="Close menu" onClick={() => set({ menu: false })} />
      <main className="stage">
        <button className="icon menu-button" aria-label="Open menu" aria-expanded={menu} onClick={() => set({ menu: true })}><Menu size={20} /></button>
        <div className="workspace">
          <SessionView />
          {panel && <SidePanel />}
        </div>
      </main>
      {dialog === 'settings' && <SettingsDialog />}
      {dialog === 'help' && <HelpDialog />}
      {rewindTo && <RewindDialog messageId={rewindTo} />}
      <div role="status" className="toast" hidden={!toast}>{toast}</div>
    </div>
  );
}
