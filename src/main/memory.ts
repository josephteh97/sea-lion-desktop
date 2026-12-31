import { randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import type { MemoryEntry } from '../shared/types.ts';
import { isMissing, writeAtomic } from './files.ts';

/** A deleted entry stays behind without its text, so that other devices delete it too. */
export interface StoredMemory extends MemoryEntry {
  deleted?: boolean;
}

const MAX_ENTRIES = 200;
const MAX_LENGTH = 1_000;

const isStored = (value: any): value is StoredMemory =>
  typeof value?.id === 'string' && typeof value.text === 'string' && Number.isFinite(value.ts) && (value.project === undefined || typeof value.project === 'string');

/** Facts that carry over between conversations. */
export class Memory {
  private entries = new Map<string, StoredMemory>();
  private writing = Promise.resolve();

  constructor(private readonly file: string, private readonly onChange: () => void = () => {}) {}

  async load(): Promise<void> {
    try {
      this.absorb(JSON.parse(await readFile(this.file, 'utf8')));
    } catch (error) {
      if (!isMissing(error)) console.error('Memory could not be read.');
    }
  }

  /** Newest first. */
  list(): MemoryEntry[] {
    return [...this.entries.values()].filter((e) => !e.deleted).sort((a, b) => b.ts - a.ts);
  }

  /** What a conversation should know: general facts, and those of its own project. */
  for(project?: string): MemoryEntry[] {
    return this.list().filter((e) => !e.project || e.project === project);
  }

  /** Creates an entry, or changes the text of an existing one. */
  async save(text: string, options: { id?: string; project?: string } = {}): Promise<MemoryEntry> {
    const clean = text.replace(/\s+/g, ' ').trim();
    if (!clean) throw new Error('There is nothing to remember.');
    if (clean.length > MAX_LENGTH) throw new Error(`Keep each memory under ${MAX_LENGTH} characters.`);
    const old = options.id === undefined ? undefined : this.find(options.id);
    if (!old) {
      const same = this.list().find((e) => e.project === options.project && e.text.toLowerCase() === clean.toLowerCase());
      if (same) return same;
      if (this.list().length >= MAX_ENTRIES) throw new Error(`Memory is full (${MAX_ENTRIES} entries). Remove some first.`);
    }
    const project = old ? old.project : options.project;
    const entry: MemoryEntry = { id: old?.id ?? randomBytes(4).toString('hex'), text: clean, ts: this.after(old), ...(project ? { project } : {}) };
    this.entries.set(entry.id, entry);
    await this.persist();
    return entry;
  }

  async remove(id: string): Promise<void> {
    const old = this.find(id);
    this.entries.set(id, { id, text: '', ts: this.after(old), deleted: true });
    await this.persist();
  }

  /** Everything, deletion marks included, in a stable order. */
  snapshot(): StoredMemory[] {
    return [...this.entries.values()].sort((a, b) => (a.id < b.id ? -1 : 1));
  }

  /** Takes in entries from another device. The latest version of each one wins. */
  async merge(other: unknown): Promise<void> {
    if (this.absorb(other)) await this.persist();
  }

  private find(id: string): StoredMemory {
    const entry = this.entries.get(id);
    if (!entry || entry.deleted) throw new Error(`There is no memory ${id}.`);
    return entry;
  }

  /** A time later than the version being replaced, even if another device's clock runs ahead. */
  private after = (old?: StoredMemory) => Math.max(Date.now(), (old?.ts ?? 0) + 1);

  private absorb(other: unknown): boolean {
    let changed = false;
    for (const entry of Array.isArray(other) ? other : []) {
      if (!isStored(entry)) continue;
      const mine = this.entries.get(entry.id);
      if (mine && (mine.ts > entry.ts || (mine.ts === entry.ts && JSON.stringify(mine) >= JSON.stringify(entry)))) continue;
      this.entries.set(entry.id, entry);
      changed = true;
    }
    return changed;
  }

  private persist(): Promise<void> {
    this.writing = this.writing.catch(() => {}).then(async () => {
      // Another terminal client may have saved something meanwhile.
      await this.load();
      await writeAtomic(this.file, JSON.stringify(this.snapshot(), null, 2));
    });
    this.onChange();
    return this.writing;
  }
}
