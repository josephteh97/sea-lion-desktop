import { ArrowUp, Brain, Paperclip, Square, X } from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { CHAT_MODES, EFFORT_NAMES, MODE_NAMES, type Attachment, type CommandInfo, type Effort, type Mode, type ModelInfo } from '../../../shared/types.ts';
import { api } from '../bridge.ts';
import { attempt, get, goHome, openProject, refreshModels, sendPrompt, set, setMode, toast, useApp } from '../state.ts';
import { stopCurrent } from './SessionView.tsx';
import { DictateButton } from './Voice.tsx';

const MODE_HELP: Record<Mode, string> = {
  plan: 'Plan: works out what to do and changes nothing.',
  ask: 'Manual: asks before each edit, command and web page.',
  edits: 'Accept edits: edits project files, and asks before commands.',
  auto: 'Auto: edits files and runs commands in the sandbox. Asks before anything that deletes, publishes, uses the network or leaves the project.',
  full: 'Full access: does everything without asking.',
};
const setEffort = (effort: Effort) => api.saveSettings({ effort }).then((settings) => set({ settings }));
const IMAGE = /^image\/(png|jpeg|webp|gif)$/;

const switchModel = (model: string) => api.saveSettings({ model }).then((settings) => set({ settings }));

/** The models to choose from. The first entry finds the 397B model by itself. */
function modelChoices(listed: ModelInfo[], current: string): { id: string; name: string }[] {
  const flagships = listed.filter((m) => /sea-lion-v5-397b/i.test(m.id));
  // The first entry already stands for the flagship, unless there are several builds to choose from.
  const others = listed.filter((m) => flagships.length > 1 || !flagships.includes(m));
  const ids = new Set([...others.map((m) => m.id), ...(current === 'auto' ? [] : [current])]);
  return [{ id: 'auto', name: 'SEA-LION v5 397B' }, ...[...ids].map((id) => ({ id, name: id.split('/').pop()! }))];
}

async function pickModel(): Promise<Suggestion[]> {
  if (!get().models.length) await refreshModels();
  const current = get().settings!.model;
  return modelChoices(get().models, current).map(({ id, name }) => ({
    label: name, description: id === current ? 'In use' : '', insert: '', current: id === current, run: () => switchModel(id),
  }));
}

/** A command that returns suggestions offers them as a second list. */
const BUILT_IN: (CommandInfo & { code?: boolean; run(): unknown })[] = [
  { name: 'clear', description: 'Start a new conversation', run: () => (get().session?.project ? openProject(get().session!.project) : goHome('chat')) },
  { name: 'compact', description: 'Summarise earlier messages to free up context', run: () => get().session && api.compact(get().session!.id) },
  ...(['plan', 'manual', 'auto'] as const).map((name) => ({
    name, description: `Switch to ${MODE_NAMES[name === 'manual' ? 'ask' : name]} mode`, run: () => setMode(name === 'manual' ? 'ask' : name),
  })),
  { name: 'effort', description: 'Think more or less: Off, Low, Medium, High', run: () => document.querySelector<HTMLSelectElement>('#effort')?.focus() },
  { name: 'memory', description: 'See and change what is remembered', run: () => set({ dialog: 'settings' }) },
  { name: 'diff', description: 'Show the files changed in this session', code: true, run: () => set({ panel: 'changes' }) },
  { name: 'export', description: 'Save this conversation as Markdown', run: () => get().session && api.exportSession(get().session!.id) },
  { name: 'model', description: 'Choose a model', run: pickModel },
  { name: 'plugins', description: 'Manage plugins', run: () => set({ dialog: 'settings' }) },
  { name: 'mcp', description: 'Manage MCP servers', run: () => set({ dialog: 'settings' }) },
  { name: 'help', description: 'Show commands and shortcuts', run: () => set({ dialog: 'help' }) },
];
const INIT: CommandInfo = { name: 'init', description: 'Study the project and write SEALION.md' };

const readAs = (file: File, how: 'readAsDataURL' | 'readAsText') =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader[how](file);
  });

async function toAttachment(file: File): Promise<Attachment> {
  const name = file.name || 'pasted';
  if (IMAGE.test(file.type)) {
    if (file.size > 10_000_000) throw new Error(`${name} is larger than 10 MB.`);
    return { name, kind: 'image', data: await readAs(file, 'readAsDataURL') };
  }
  if (file.size > 1_000_000) throw new Error(`${name} is larger than 1 MB.`);
  const data = await readAs(file, 'readAsText');
  if (data.includes('\0') || data.includes('\ufffd')) throw new Error(`${name} cannot be attached. Use a text file, or a PNG, JPEG, WebP or GIF image.`);
  return { name, kind: 'text', data };
}

interface Suggestion {
  label: string;
  description?: string;
  insert: string;
  run?(): unknown;
  /** The choice in use, where a list of choices starts. */
  current?: boolean;
}

export function Composer() {
  const text = useApp((s) => s.draft);
  const session = useApp((s) => s.session);
  const settings = useApp((s) => s.settings)!;
  const run = useApp((s) => s.run[s.session?.id ?? '']);
  const [files, setFiles] = useState<Attachment[]>([]);
  const [suggestions, setSuggestions] = useState<Suggestion[]>([]);
  const [selected, setSelected] = useState(0);
  const [over, setOver] = useState(false);
  const box = useRef<HTMLTextAreaElement>(null);
  const picker = useRef<HTMLInputElement>(null);
  const token = useRef({ start: 0, end: 0 });
  const request = useRef(0);
  const code = session?.kind === 'code';
  const nextMode = useApp((s) => s.nextMode);
  const mode = session?.mode ?? nextMode;
  const modes = (Object.keys(MODE_NAMES) as Mode[]).filter((m) => code || CHAT_MODES.includes(m) || m === mode);
  const busy = !!run && run.state !== 'idle';

  useLayoutEffect(() => {
    const element = box.current!;
    element.style.height = 'auto';
    element.style.height = `${Math.min(element.scrollHeight, 260)}px`;
  }, [text]);
  useEffect(() => box.current?.focus(), []);
  useEffect(() => {
    // Not returned: scrollIntoView gives back a promise, which React would call as a cleanup.
    void document.getElementById(`suggestion-${selected}`)?.scrollIntoView({ block: 'nearest' });
  }, [selected, suggestions]);

  async function suggest(value: string, caret: number): Promise<void> {
    const ticket = ++request.current;
    const before = value.slice(0, caret);
    const slash = /^\/([\w-]*)$/.exec(before);
    const at = code ? /(?:^|\s)@([^\s"]*)$/.exec(before) : null;
    let found: Suggestion[] = [];
    if (slash) {
      token.current = { start: 0, end: caret };
      const custom = session ? await api.listCommands(session.id).catch(() => []) : [];
      found = [
        ...BUILT_IN.filter((c) => code || !c.code).map((c) => ({ label: `/${c.name}`, description: c.description, insert: '', run: c.run })),
        ...(code ? [INIT, ...custom] : []).map((c) => ({ label: `/${c.name}`, description: c.description, insert: `/${c.name} ` })),
      ].filter((s) => s.label.startsWith(before));
    } else if (at && session) {
      token.current = { start: caret - at[1].length - 1, end: caret };
      const paths = await api.findFiles(session.id, at[1]).catch(() => []);
      found = paths.slice(0, 10).map((path) => ({ label: path, insert: path.includes(' ') ? `@"${path}" ` : `@${path} ` }));
    }
    if (ticket !== request.current) return;
    setSuggestions(found);
    setSelected(0);
  }

  function accept(suggestion: Suggestion): void {
    setSuggestions([]);
    const ticket = ++request.current;
    if (suggestion.run) {
      set({ draft: '' });
      void attempt(Promise.resolve().then(() => suggestion.run!()).then((next) => {
        if (!Array.isArray(next) || ticket !== request.current) return;
        setSuggestions(next);
        setSelected(Math.max(0, next.findIndex((s: Suggestion) => s.current)));
        box.current?.focus();
      }));
      return;
    }
    const { start, end } = token.current;
    set({ draft: text.slice(0, start) + suggestion.insert + text.slice(end) });
    const caret = start + suggestion.insert.length;
    requestAnimationFrame(() => {
      box.current?.focus();
      box.current?.setSelectionRange(caret, caret);
    });
  }

  function submit(): void {
    if (!text.trim() && !files.length) return;
    if (!settings.hasKey && new URL(settings.baseUrl).hostname === 'api.sea-lion.ai') return set({ dialog: 'settings' });
    const builtIn = BUILT_IN.find((c) => text.trim() === `/${c.name}`);
    if (builtIn) return accept({ label: '', insert: '', run: builtIn.run });
    const sent = { text, files };
    set({ draft: '' });
    setFiles([]);
    request.current++;
    setSuggestions([]);
    sendPrompt(text, files).catch((error: Error) => {
      toast(error.message);
      // Give the prompt back rather than losing it.
      if (!get().draft) set({ draft: sent.text });
      setFiles(sent.files);
    });
  }

  const attach = async (list: Iterable<File>) => {
    for (const file of list) {
      const attachment = await attempt(toAttachment(file));
      if (attachment) setFiles((current) => [...current, attachment].slice(0, 20));
    }
  };

  function onKeyDown(event: React.KeyboardEvent): void {
    // Enter confirms a word in Chinese, Thai and other input methods; it must not send.
    if (event.nativeEvent.isComposing) return;
    if (suggestions.length) {
      const step = event.key === 'ArrowDown' ? 1 : event.key === 'ArrowUp' ? -1 : 0;
      if (step) setSelected((selected + step + suggestions.length) % suggestions.length);
      else if (event.key === 'Enter' || (event.key === 'Tab' && !event.shiftKey)) accept(suggestions[selected]);
      else if (event.key === 'Escape') setSuggestions([]);
      else return;
      event.preventDefault();
    } else if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      submit();
    } else if (event.key === 'Escape' && busy) {
      stopCurrent();
    } else if (event.key === 'Tab' && event.shiftKey) {
      event.preventDefault();
      const order: Mode[] = modes.filter((m) => m !== 'full');
      void attempt(setMode(order[(order.indexOf(mode) + 1) % order.length]));
    }
  }

  const listed = useApp((s) => s.models);
  return (
    <div
      className="composer" data-over={over}
      onDragOver={(e) => { e.preventDefault(); setOver(true); }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => { e.preventDefault(); setOver(false); void attach(e.dataTransfer.files); }}
    >
      {suggestions.length > 0 && (
        <ul className="suggestions" role="listbox" id="suggestions">
          {suggestions.map((s, i) => (
            <li key={`${i} ${s.label}`} id={`suggestion-${i}`} role="option" aria-selected={i === selected} onPointerDown={(e) => { e.preventDefault(); accept(s); }}>
              <strong>{s.label}</strong> <span>{s.description}</span>
            </li>
          ))}
        </ul>
      )}
      {files.length > 0 && (
        <div className="attachments">
          {files.map((file, i) => (
            <span className="chip" key={i}>
              {file.kind === 'image' && <img src={file.data} alt="" />}{file.name}
              <button className="icon" aria-label={`Remove ${file.name}`} onClick={() => setFiles(files.filter((_, j) => j !== i))}><X size={12} /></button>
            </span>
          ))}
        </div>
      )}
      <textarea
        ref={box} rows={1} value={text} aria-label="Message"
        placeholder={busy ? 'Add a message while it works' : code ? 'Describe a task. Use @ for files and / for commands' : 'Message SEA-LION'}
        aria-autocomplete="list" aria-controls="suggestions" aria-activedescendant={suggestions.length ? `suggestion-${selected}` : undefined}
        onChange={(e) => { set({ draft: e.target.value }); void suggest(e.target.value, e.target.selectionStart); }}
        onKeyDown={onKeyDown}
        onPaste={(e) => { if (e.clipboardData.files.length) { e.preventDefault(); void attach(e.clipboardData.files); } }}
      />
      <div className="composer-bar">
        <button className="icon" title="Attach files" aria-label="Attach files" onClick={() => picker.current?.click()}><Paperclip size={16} /></button>
        <DictateButton />
        <input ref={picker} type="file" multiple hidden onChange={(e) => { void attach([...(e.target.files ?? [])]); e.target.value = ''; }} />
        <select aria-label="Mode" title={MODE_HELP[mode]} data-mode={mode} value={mode} onChange={(e) => void attempt(setMode(e.target.value as Mode))}>
          {modes.map((m) => <option key={m} value={m}>{MODE_NAMES[m]}</option>)}
        </select>
        <label className="effort" title="How long the model thinks before answering. More is slower, but better on hard problems.">
          <Brain size={15} /> <span>Effort</span>
          <select id="effort" aria-label="Effort" value={settings.effort} onChange={(e) => void attempt(setEffort(e.target.value as Effort))}>
            {Object.entries(EFFORT_NAMES).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
        </label>
        <span className="spacer" />
        <select
          id="model" className="model" aria-label="Model" title={`Model: ${settings.model === 'auto' ? 'SEA-LION v5 397B, found automatically' : settings.model}`} value={settings.model}
          onFocus={() => { if (!listed.length) void refreshModels(); }}
          onChange={(e) => void attempt(switchModel(e.target.value))}
        >
          {modelChoices(listed, settings.model).map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
        </select>
        {busy && !text.trim()
          ? <button className="send" onClick={stopCurrent} aria-label="Stop"><Square size={14} fill="currentColor" /></button>
          : <button className="send" onClick={submit} disabled={!text.trim() && !files.length} aria-label="Send"><ArrowUp size={18} /></button>}
      </div>
    </div>
  );
}
