import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { RewindPreview } from '../../../shared/types.ts';
import { api } from '../bridge.ts';
import { attempt, get, openSession, refreshSessions, set, useApp } from '../state.ts';

export function Dialog({ title, onClose, children }: { title: string; onClose(): void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => ref.current?.showModal(), []);
  return (
    <dialog ref={ref} aria-label={title} onClose={onClose} onPointerDown={(e) => e.target === ref.current && ref.current?.close()}>
      <div className="dialog-body">
        <h1>{title}</h1>
        {children}
      </div>
    </dialog>
  );
}

export function RewindDialog({ messageId }: { messageId: string }) {
  const session = useApp((s) => s.session)!;
  const [preview, setPreview] = useState<RewindPreview | null>(null);
  const close = () => set({ rewindTo: null });
  const go = async (files: boolean) => {
    const text = await attempt(api.rewind(session.id, messageId, files));
    close();
    if (text === undefined) return;
    await openSession(session.id);
    await refreshSessions();
    set({ draft: text, panel: get().panel });
  };
  useEffect(() => {
    void attempt(api.previewRewind(session.id, messageId).then(setPreview));
  }, [session.id, messageId]);
  if (!preview) return null;
  const { files, ranCommands } = preview;
  return (
    <Dialog title={session.kind === 'code' ? 'Rewind to this message' : 'Edit this message'} onClose={close}>
      <p>This message and everything after it will be removed, and its text will return to the message box.</p>
      {files.length > 0 && (
        <>
          <p>The agent changed these files since then. Restoring them also discards any edits you made to them yourself.</p>
          <ul className="file-list">{files.map((file) => <li key={file}>{file}</li>)}</ul>
        </>
      )}
      {ranCommands && <p className="warning">Commands and MCP tools also ran. Their effects cannot be undone here.</p>}
      <div className="dialog-actions">
        <button onClick={close}>Cancel</button>
        <button className={files.length ? '' : 'primary'} onClick={() => void go(false)}>{files.length ? 'Keep files' : 'Continue'}</button>
        {files.length > 0 && <button className="primary" onClick={() => void go(true)}>Restore files</button>}
      </div>
    </Dialog>
  );
}

const SHORTCUTS = [
  ['Enter', 'Send'], ['Shift+Enter', 'New line'], ['Esc', 'Stop the response'], ['Shift+Tab', 'Change permission mode'],
  ['Ctrl+N', 'New chat'], ['Ctrl+O', 'Open a project folder'], ['Ctrl+`', 'Show or hide the terminal'], ['Ctrl+,', 'Settings'],
  ['@', 'Mention a project file'], ['/', 'Commands'],
];

export function HelpDialog() {
  return (
    <Dialog title="Help" onClose={() => set({ dialog: null })}>
      <h2>Shortcuts</h2>
      <dl className="shortcuts">{SHORTCUTS.map(([keys, what]) => <div key={keys}><dt><kbd>{keys}</kbd></dt><dd>{what}</dd></div>)}</dl>
      <h2>Make it yours</h2>
      <p>Put standing instructions for a project in <code>SEALION.md</code>. Add your own commands as Markdown files in <code>.sealion/commands</code>: <code>review.md</code> becomes <code>/review</code>, and <code>$ARGUMENTS</code> is replaced by what you type after it.</p>
    </Dialog>
  );
}
