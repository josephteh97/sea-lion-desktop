import { Code, Download, FolderOpen, MessageSquare, MoreHorizontal, Pencil, Pin, PinOff, Plus, Search, Settings, SquareTerminal, Trash2 } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { SessionSummary } from '../../../shared/types.ts';
import { api } from '../bridge.ts';
import { attempt, get, goHome, openProject, openSession, refreshSessions, set, toast, useApp } from '../state.ts';

const baseName = (path: string) => path.split(/[\\/]/).filter(Boolean).pop() ?? path;

function Row({ item }: { item: SessionSummary }) {
  const active = useApp((s) => s.session?.id === item.id && s.view !== 'terminal');
  const run = useApp((s) => s.run[item.id]?.state ?? 'idle');
  const [menu, setMenu] = useState(false);
  const [renaming, setRenaming] = useState(false);
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!menu) return;
    const close = (event: Event) => {
      if (event instanceof KeyboardEvent ? event.key === 'Escape' : !box.current?.contains(event.target as Node)) setMenu(false);
    };
    window.addEventListener('pointerdown', close);
    window.addEventListener('keydown', close);
    return () => {
      window.removeEventListener('pointerdown', close);
      window.removeEventListener('keydown', close);
    };
  }, [menu]);

  const act = (work: () => Promise<unknown>) => () => {
    setMenu(false);
    void attempt(work().then(refreshSessions));
  };
  const rename = (title: string) => {
    setRenaming(false);
    if (!title.trim() || title === item.title) return;
    const { session } = get();
    if (session?.id === item.id) set({ session: { ...session, title: title.trim() } });
    void attempt(api.updateSession(item.id, { title }).then(refreshSessions));
  };

  return (
    <div className="row" data-active={active} ref={box}>
      {renaming ? (
        <input
          autoFocus aria-label="Title" defaultValue={item.title} onBlur={(e) => rename(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.nativeEvent.isComposing) e.currentTarget.blur();
            if (e.key === 'Escape') setRenaming(false);
          }}
        />
      ) : (
        <button className="row-main" onClick={() => void attempt(openSession(item.id))} title={item.project ?? item.title}>
          <span className="row-title">{item.title}</span>
          {item.project && <span className="row-project">{baseName(item.project)}</span>}
        </button>
      )}
      {run !== 'idle' && <span className="dot" data-state={run} title={run === 'waiting' ? 'Needs your approval' : 'Working'} />}
      <button className="icon row-more" aria-label={`Options for ${item.title}`} aria-expanded={menu} onClick={() => setMenu(!menu)}>
        <MoreHorizontal size={15} />
      </button>
      {menu && (
        <div className="menu">
          <button onClick={() => { setMenu(false); setRenaming(true); }}><Pencil size={14} /> Rename</button>
          <button onClick={act(() => api.updateSession(item.id, { pinned: !item.pinned }))}>
            {item.pinned ? <><PinOff size={14} /> Unpin</> : <><Pin size={14} /> Pin</>}
          </button>
          <button onClick={act(async () => { const file = await api.exportSession(item.id); if (file) toast(`Saved to ${file}`); })}>
            <Download size={14} /> Export
          </button>
          <button className="danger" onClick={act(async () => {
            if (!confirm(`Delete "${item.title}"? This cannot be undone.`)) return;
            await api.deleteSession(item.id);
            if (get().session?.id === item.id) goHome(item.kind);
          })}><Trash2 size={14} /> Delete</button>
        </div>
      )}
    </div>
  );
}

export function Sidebar() {
  const view = useApp((s) => s.view);
  const sessions = useApp((s) => s.sessions);
  const query = useApp((s) => s.query);
  const current = useApp((s) => s.session);
  const kind = view === 'terminal' ? null : view;
  const shown = sessions.filter((s) => !kind || s.kind === kind);

  const go = (target: 'chat' | 'code') => {
    if (current?.kind === target) set({ view: target, menu: false });
    else goHome(target);
  };
  return (
    <nav className="sidebar" aria-label="Main">
      <div className="brand"><Mark /> SEA-LION</div>
      <div className="views">
        <button aria-current={view === 'chat'} onClick={() => go('chat')}><MessageSquare size={16} /> Chat</button>
        <button aria-current={view === 'code'} onClick={() => go('code')}><Code size={16} /> Code</button>
        <button aria-current={view === 'terminal'} onClick={() => set({ view: 'terminal', menu: false })}><SquareTerminal size={16} /> Terminal</button>
      </div>
      {view === 'code'
        ? <button className="new" onClick={() => void attempt(openProject())}><FolderOpen size={16} /> Open folder</button>
        : <button className="new" onClick={() => goHome('chat')}><Plus size={16} /> New chat</button>}
      <label className="search">
        <Search size={14} />
        <input
          type="search" placeholder="Search history" aria-label="Search history" value={query}
          onChange={(e) => { set({ query: e.target.value }); void attempt(refreshSessions()); }}
        />
      </label>
      <div className="history">
        {shown.map((item) => <Row key={item.id} item={item} />)}
        {!shown.length && <p className="quiet">{query ? 'Nothing matches.' : 'Your conversations will appear here.'}</p>}
      </div>
      <button className="settings-link" onClick={() => set({ dialog: 'settings', menu: false })}><Settings size={16} /> Settings</button>
    </nav>
  );
}

export function Mark({ size = 22 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden="true">
      <rect width="32" height="32" rx="8" fill="var(--accent)" />
      <path d="M6 21c3.2 0 3.2-3 6.500-3s3.300 3 6.500 3 3.300-3 7-3" fill="none" stroke="#fff" strokeWidth="2.600" strokeLinecap="round" />
      <path d="M10 13.500C11 9.500 14 7.500 17 8.500c2 .7 3 2.300 5.500 2.500" fill="none" stroke="#fff" strokeWidth="2.600" strokeLinecap="round" />
    </svg>
  );
}
