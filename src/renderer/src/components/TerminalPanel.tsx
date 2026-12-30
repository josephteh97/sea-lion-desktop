import { FitAddon } from '@xterm/addon-fit';
import { WebLinksAddon } from '@xterm/addon-web-links';
import { Terminal, type ITheme } from '@xterm/xterm';
import { MessageSquarePlus, Plus, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { ShellInfo } from '../../../shared/types.ts';
import { api } from '../bridge.ts';
import { addToDraft, attempt, get, set, toast, useApp } from '../state.ts';

interface Tab {
  id: string;
  title: string;
  exited: boolean;
}

const DARK: ITheme = { background: '#0d1316', foreground: '#d5dfdf', cursor: '#4fc3b0', selectionBackground: '#2a4a4a' };
const LIGHT: ITheme = {
  background: '#ffffff', foreground: '#1c2b2e', cursor: '#0b6e63', selectionBackground: '#b9ded8', black: '#1c2b2e', white: '#5c6b6d',
  brightWhite: '#2f3e40', yellow: '#8a6100', brightYellow: '#8a6100', green: '#1d7a3c', brightGreen: '#1d7a3c', cyan: '#0b6e7a', brightCyan: '#0b6e7a', brightBlack: '#6b7a7c',
};

/** Terminals outlive React renders, so they live outside component state. */
const terminals = new Map<string, { term: Terminal; fit: FitAddon; host: HTMLDivElement }>();
const early = new Map<string, string>();

export function TerminalPanel({ layout }: { layout: 'full' | 'drawer' | 'hidden' }) {
  const [tabs, setTabs] = useState<Tab[]>([]);
  const [active, setActive] = useState('');
  const [shells, setShells] = useState<ShellInfo[]>([]);
  const preferred = useApp((s) => s.settings?.shell ?? '');
  const area = useRef<HTMLDivElement>(null);
  const opening = useRef(false);

  useEffect(() => {
    void attempt(api.listShells().then(setShells));
    const dark = matchMedia('(prefers-color-scheme: dark)');
    const onTheme = () => terminals.forEach(({ term }) => (term.options.theme = dark.matches ? DARK : LIGHT));
    dark.addEventListener('change', onTheme);
    const off = window.bridge.onEvent((event) => {
      if (event.type === 'term-data') {
        const open = terminals.get(event.id);
        if (open) open.term.write(event.data);
        // Output can arrive before the reply that tells us the new terminal's ID.
        else early.set(event.id, (early.get(event.id) ?? '') + event.data);
      } else if (event.type === 'term-exit') {
        terminals.get(event.id)?.term.write(`\r\n[The shell exited with code ${event.code}]\r\n`);
        setTabs((current) => current.map((t) => (t.id === event.id ? { ...t, exited: true } : t)));
      }
    });
    return () => {
      off();
      dark.removeEventListener('change', onTheme);
    };
  }, []);

  async function open(shell = preferred): Promise<void> {
    if (opening.current) return;
    opening.current = true;
    try {
      const id = await api.termOpen(shell, get().session?.project, 100, 28);
      const host = document.createElement('div');
      host.className = 'term-host';
      const term = new Terminal({
        fontFamily: '"Cascadia Mono", "JetBrains Mono", "DejaVu Sans Mono", Consolas, monospace', fontSize: 13, cursorBlink: true, scrollback: 10_000,
        theme: matchMedia('(prefers-color-scheme: dark)').matches ? DARK : LIGHT,
      });
      const fit = new FitAddon();
      term.loadAddon(fit);
      term.loadAddon(new WebLinksAddon((_, url) => void attempt(api.openExternal(url))));
      term.attachCustomKeyEventHandler((event) => {
        if (event.type !== 'keydown' || !event.ctrlKey) return true;
        const key = event.key.toLowerCase();
        if (key === 'c' && (event.shiftKey || term.hasSelection())) {
          if (term.hasSelection()) void navigator.clipboard.writeText(term.getSelection());
          term.clearSelection();
          event.preventDefault();
          return false;
        }
        // Let the browser produce its paste event, which xterm turns into input.
        return !(key === 'v' || event.code === 'Backquote');
      });
      term.onData((data) => void api.termWrite(id, data));
      term.onResize(({ cols, rows }) => void api.termResize(id, cols, rows));
      area.current!.append(host);
      term.open(host);
      terminals.set(id, { term, fit, host });
      term.write(early.get(id) ?? '');
      early.delete(id);
      setTabs((current) => [...current, { id, title: shells.find((s) => s.id === shell)?.label ?? shells[0]?.label ?? 'Shell', exited: false }]);
      setActive(id);
    } finally {
      opening.current = false;
    }
  }

  function close(id: string): void {
    void attempt(api.termClose(id));
    const entry = terminals.get(id);
    terminals.delete(id);
    entry?.term.dispose();
    entry?.host.remove();
    const rest = tabs.filter((t) => t.id !== id);
    setTabs(rest);
    if (active === id) setActive(rest.at(-1)?.id ?? '');
    if (!rest.length) set({ drawer: false, ...(get().view === 'terminal' ? { view: get().session?.kind ?? 'chat' } : {}) });
  }

  const visible = layout !== 'hidden';
  useEffect(() => {
    if (visible && shells.length && !tabs.length) void attempt(open());
  }, [visible, shells.length, tabs.length]);

  useEffect(() => {
    if (!visible) return;
    const fit = () => terminals.get(active)?.fit.fit();
    terminals.forEach(({ host }, id) => (host.hidden = id !== active));
    fit();
    terminals.get(active)?.term.focus();
    const observer = new ResizeObserver(fit);
    observer.observe(area.current!);
    return () => observer.disconnect();
  }, [active, visible, layout]);

  function share(): void {
    const term = terminals.get(active)?.term;
    if (!term) return;
    let text = term.getSelection();
    if (!text) {
      const buffer = term.buffer.active;
      const lines: string[] = [];
      for (let i = Math.max(0, buffer.length - 200); i < buffer.length; i++) lines.push(buffer.getLine(i)?.translateToString(true) ?? '');
      text = lines.join('\n').trim().split('\n').slice(-60).join('\n');
    }
    if (!text.trim()) return toast('There is no terminal output yet.');
    addToDraft(`Terminal output:\n\`\`\`\n${text.trim()}\n\`\`\`\n`);
    if (get().view === 'terminal') set({ view: get().session?.kind ?? 'chat' });
  }

  return (
    <section className="term-panel" data-layout={layout} hidden={!visible} aria-label="Terminal">
      <header>
        <div className="tabs">
          {tabs.map((tab, i) => (
            <span key={tab.id} className="tab" data-active={tab.id === active}>
              <button onClick={() => setActive(tab.id)}>{i + 1}. {tab.title}{tab.exited && ' (exited)'}</button>
              <button className="icon" aria-label={`Close terminal ${i + 1}`} onClick={() => close(tab.id)}><X size={12} /></button>
            </span>
          ))}
          <button className="icon" aria-label="New terminal" title="New terminal" onClick={() => void attempt(open())}><Plus size={15} /></button>
          <select aria-label="Open a terminal with" value="" onChange={(e) => void attempt(open(e.target.value))}>
            <option value="" disabled>New with…</option>
            {shells.map((shell) => <option key={shell.id} value={shell.id}>{shell.label}</option>)}
          </select>
        </div>
        <button onClick={share} title="Adds the selection, or the latest output, to your message"><MessageSquarePlus size={14} /> Add to prompt</button>
        {layout === 'drawer' && <button className="icon" aria-label="Hide terminal" onClick={() => set({ drawer: false })}><X size={15} /></button>}
      </header>
      <div className="term-area" ref={area} />
    </section>
  );
}
