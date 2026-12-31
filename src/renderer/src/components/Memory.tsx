import { Trash2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { MemoryEntry } from '../../../shared/types.ts';
import { api } from '../bridge.ts';
import { attempt, useApp } from '../state.ts';

const folderName = (path: string) => path.split(/[\\/]/).filter(Boolean).pop() ?? path;

export function MemoryList() {
  const version = useApp((s) => s.memoryVersion);
  const [entries, setEntries] = useState<MemoryEntry[]>([]);
  const [text, setText] = useState('');
  useEffect(() => void attempt(api.listMemory().then(setEntries)), [version]);
  const add = () => {
    if (text.trim()) void attempt(api.saveMemory(text).then(() => setText('')));
  };
  // Enter would otherwise save and close the settings.
  const onEnter = (work: (input: HTMLInputElement) => void) => (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    if (!e.nativeEvent.isComposing) work(e.currentTarget);
  };
  return (
    <>
      <div className="with-button">
        <input value={text} onChange={(e) => setText(e.target.value)} aria-label="New memory" placeholder="Something to remember in every conversation" onKeyDown={onEnter(add)} />
        <button type="button" disabled={!text.trim()} onClick={add}>Add</button>
      </div>
      {entries.length > 0 && (
        <ul className="memories">
          {entries.map((entry) => (
            <li key={`${entry.id}:${entry.ts}`}>
              <input
                defaultValue={entry.text} aria-label="Memory" onKeyDown={onEnter((input) => input.blur())}
                onBlur={(e) => {
                  const input = e.target;
                  if (!input.value.trim()) input.value = entry.text;
                  else if (input.value !== entry.text) void attempt(api.saveMemory(input.value, entry.id));
                }}
              />
              {entry.project && <span className="quiet" title={entry.project}>{folderName(entry.project)} only</span>}
              <button type="button" className="icon" aria-label={`Delete memory: ${entry.text}`} title="Delete" onClick={() => void attempt(api.removeMemory(entry.id))}><Trash2 size={14} /></button>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
