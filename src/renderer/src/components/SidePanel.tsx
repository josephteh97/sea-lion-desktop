import { ChevronRight, File, RefreshCw, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { DirEntry, FileChange } from '../../../shared/types.ts';
import { api } from '../bridge.ts';
import { attempt, set, useApp } from '../state.ts';
import { DiffView } from './Diff.tsx';
import { mountEditor, type EditorHandle } from './editor.ts';

export function SidePanel() {
  const panel = useApp((s) => s.panel);
  const session = useApp((s) => s.session);
  const preview = useApp((s) => s.preview);
  return (
    <aside className="panel" aria-label={panel ?? undefined}>
      <button className="icon panel-close" aria-label="Close panel" onClick={() => set({ panel: null })}><X size={16} /></button>
      {panel === 'preview' && preview && (
        <>
          <header><h2>Preview</h2><span className="quiet">Isolated, with no network access</span></header>
          <iframe key={preview} src={preview} sandbox="allow-scripts" title="Preview" />
        </>
      )}
      {panel === 'files' && session && <Files key={session.id} id={session.id} />}
      {panel === 'changes' && session && <Changes key={session.id} id={session.id} />}
    </aside>
  );
}

/** Changes whenever the agent finishes a step, so open panels stay current. */
const useActivity = () =>
  useApp((s) => (s.session?.messages ?? []).reduce((n, m) => n + (m.role === 'assistant' ? (m.tools ?? []).filter((t) => t.status === 'done').length : 0), 0));

function Files({ id }: { id: string }) {
  const openFile = useApp((s) => s.openFile);
  return (
    <>
      <header><h2>Files</h2></header>
      <div className="tree"><Folder id={id} path="." /></div>
      {openFile && <Editor key={openFile} id={id} path={openFile} />}
    </>
  );
}

function Folder({ id, path }: { id: string; path: string }) {
  const [entries, setEntries] = useState<DirEntry[]>([]);
  const [open, setOpen] = useState<Set<string>>(new Set());
  const openFile = useApp((s) => s.openFile);
  const activity = useActivity();
  useEffect(() => {
    void attempt(api.readDir(id, path).then(setEntries));
  }, [id, path, activity]);
  const toggle = (entry: DirEntry) => {
    if (!entry.dir) return set({ openFile: entry.path });
    const next = new Set(open);
    if (!next.delete(entry.path)) next.add(entry.path);
    setOpen(next);
  };
  return (
    <ul>
      {entries.map((entry) => (
        <li key={entry.path}>
          <button onClick={() => toggle(entry)} aria-expanded={entry.dir ? open.has(entry.path) : undefined} aria-current={openFile === entry.path}>
            {entry.dir ? <ChevronRight size={14} className="chevron" /> : <File size={14} />} {entry.name}
          </button>
          {entry.dir && open.has(entry.path) && <Folder id={id} path={entry.path} />}
        </li>
      ))}
    </ul>
  );
}

function Editor({ id, path }: { id: string; path: string }) {
  const host = useRef<HTMLDivElement>(null);
  const editor = useRef<EditorHandle | null>(null);
  const version = useRef('');
  const [dirty, setDirty] = useState(false);
  const [error, setError] = useState('');

  const save = async () => {
    if (!editor.current) return;
    const text = editor.current.text();
    const next = await attempt(api.writeFile(id, path, text, version.current));
    if (!next) return;
    version.current = next;
    setDirty(editor.current.text() !== text);
  };
  const saveRef = useRef(save);
  saveRef.current = save;

  useEffect(() => {
    let gone = false;
    api.readFile(id, path).then(({ text, version: v }) => {
      if (gone || !host.current) return;
      version.current = v;
      editor.current = mountEditor(host.current, path, text, () => setDirty(true), () => void saveRef.current());
    }, (e: Error) => !gone && setError(e.message));
    return () => {
      gone = true;
      editor.current?.destroy();
      editor.current = null;
    };
  }, [id, path]);

  return (
    <section className="editor">
      <header>
        <strong title={path}>{path}</strong>
        <button onClick={() => void save()} disabled={!dirty}>{dirty ? 'Save' : 'Saved'}</button>
        <button className="icon" aria-label="Close file" onClick={() => { if (!dirty || confirm('Close without saving your changes?')) set({ openFile: null }); }}><X size={14} /></button>
      </header>
      {error ? <p className="quiet">{error}</p> : <div className="editor-host" ref={host} />}
    </section>
  );
}

function Changes({ id }: { id: string }) {
  const [changes, setChanges] = useState<FileChange[] | null>(null);
  const [git, setGit] = useState<{ branch: string; diff: string } | null>(null);
  const [tick, setTick] = useState(0);
  const activity = useActivity();
  useEffect(() => {
    void attempt(api.listChanges(id).then(setChanges));
    void attempt(api.gitStatus(id).then(setGit));
  }, [id, activity, tick]);
  return (
    <>
      <header><h2>Changes</h2><button className="icon" aria-label="Refresh" onClick={() => setTick(tick + 1)}><RefreshCw size={14} /></button></header>
      <div className="changes">
        <h3>By the agent in this session</h3>
        {changes?.length === 0 && <p className="quiet">No files changed yet.</p>}
        {changes?.map((change) => (
          <details key={change.path} open={changes.length < 6}>
            <summary><span>{change.path}</span> <em data-status={change.status}>{change.status}</em></summary>
            <DiffView diff={change.diff} />
          </details>
        ))}
        {git && (
          <>
            <h3>Uncommitted in git, on {git.branch}</h3>
            {git.diff ? <DiffView diff={git.diff} headers /> : <p className="quiet">No changes to tracked files.</p>}
          </>
        )}
      </div>
    </>
  );
}
