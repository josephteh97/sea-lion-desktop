import { randomUUID } from 'node:crypto';
import { mkdir, readdir, readFile, rm } from 'node:fs/promises';
import path from 'node:path';
import type { Message, Session, SessionKind, SessionSummary } from '../shared/types.ts';
import { isMissing, writeAtomic } from './files.ts';

/** File contents before the agent first touched them in a turn. `before` is base64, or null for a new file. */
export interface Snapshot {
  turnId: string;
  path: string;
  before: string | null;
}

export const summarize = ({ id, kind, title, pinned, updatedAt, project }: Session): SessionSummary => ({
  id, kind, title, pinned, updatedAt, project,
});

function searchable(message: Message): string {
  return message.role === 'user' ? message.text : `${message.text}\n${message.reasoning ?? ''}`;
}

export class SessionStore {
  private sessions = new Map<string, Session>();
  private snapshots = new Map<string, Snapshot[]>();
  private timers = new Map<string, NodeJS.Timeout>();
  private writes = new Map<string, Promise<void>>();

  constructor(private readonly dir: string) {}

  private file = (id: string) => path.join(this.dir, `${id}.json`);
  private snapshotFile = (id: string) => path.join(this.dir, 'snapshots', `${id}.json`);

  async load(): Promise<void> {
    await mkdir(this.dir, { recursive: true });
    const names = (await readdir(this.dir)).filter((name) => name.endsWith('.json'));
    await Promise.all(
      names.map(async (name) => {
        try {
          const session = JSON.parse(await readFile(path.join(this.dir, name), 'utf8')) as Session;
          if (session.id !== name.slice(0, -5) || !Array.isArray(session.messages)) return;
          // Anything still in flight was cut off by the previous exit.
          for (const message of session.messages) {
            if (message.role !== 'assistant') continue;
            for (const tool of message.tools ?? []) {
              if (!['done', 'error', 'denied'].includes(tool.status)) {
                Object.assign(tool, { status: 'error', output: 'Interrupted: the app closed before this finished.' });
              }
            }
          }
          this.sessions.set(session.id, session);
        } catch {
          console.error(`Skipped unreadable session file ${name}`);
        }
      }),
    );
  }

  create(kind: SessionKind, project?: string): Session {
    const now = Date.now();
    const session: Session = {
      id: randomUUID(), kind, project, title: kind === 'chat' ? 'New chat' : 'New session',
      pinned: false, createdAt: now, updatedAt: now, mode: 'ask', messages: [], todos: [], usedTokens: 0,
    };
    this.sessions.set(session.id, session);
    return session;
  }

  get(id: string): Session {
    const session = this.sessions.get(id);
    if (!session) throw new Error('This conversation no longer exists.');
    return session;
  }

  /** Conversations with content, for syncing. */
  all(): Session[] {
    return [...this.sessions.values()].filter((s) => s.messages.length > 0);
  }

  /** Adds or replaces a conversation from another device. */
  async adopt(session: Session): Promise<void> {
    this.sessions.set(session.id, session);
    await this.flush(session.id);
  }

  /** Empty sessions are left out: they are drafts nobody has used. */
  list(query = ''): SessionSummary[] {
    const needle = query.trim().toLowerCase();
    return [...this.sessions.values()]
      .filter((s) => s.messages.length > 0)
      .filter((s) => !needle || s.title.toLowerCase().includes(needle) || s.messages.some((m) => searchable(m).toLowerCase().includes(needle)))
      .sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.updatedAt - a.updatedAt)
      .map(summarize);
  }

  /** Searches other conversations of the same kind and project, for the agent. */
  recall(current: Session, query: string): string {
    const words = [...new Set(query.toLowerCase().split(/\s+/).filter(Boolean))];
    const found = this.all()
      .filter((s) => s.id !== current.id && s.kind === current.kind && s.project === current.project)
      .map((session) => {
        const texts = session.messages.map((m) => ({ who: m.role === 'user' ? 'User' : 'Assistant', text: m.text })).filter((m) => m.text);
        const score = (text: string) => words.filter((w) => text.toLowerCase().includes(w)).length;
        const best = texts.map((m) => ({ ...m, score: score(m.text) })).filter((m) => m.score).sort((a, b) => b.score - a.score).slice(0, 3);
        return { session, best, score: score(`${session.title}\n${texts.map((m) => m.text).join('\n')}`) };
      })
      .filter((f) => !words.length || f.score)
      .sort((a, b) => b.score - a.score || b.session.updatedAt - a.session.updatedAt)
      .slice(0, words.length ? 6 : 15);
    if (!found.length) return 'No earlier conversations match.';
    return found.map(({ session, best }) => [
      `## ${session.title} (${new Date(session.updatedAt).toISOString().slice(0, 10)})`,
      ...best.map(({ who, text }) => {
        const at = Math.min(...words.map((w) => text.toLowerCase().indexOf(w)).filter((i) => i >= 0));
        const from = Math.max(0, at - 200);
        return `${who}: ${from ? '…' : ''}${text.slice(from, from + 700)}${text.length > from + 700 ? '…' : ''}`;
      }),
    ].join('\n')).join('\n\n');
  }

  /** Saves soon; repeated calls while streaming are merged. */
  touch(session: Session): void {
    session.updatedAt = Date.now();
    if (this.timers.has(session.id)) return;
    this.timers.set(session.id, setTimeout(() => {
      this.flush(session.id).catch((error) => console.error('Saving a conversation failed:', error.message));
    }, 800));
  }

  async flush(id: string): Promise<void> {
    clearTimeout(this.timers.get(id));
    this.timers.delete(id);
    const previous = this.writes.get(id) ?? Promise.resolve();
    const write = previous.catch(() => {}).then(async () => {
      const session = this.sessions.get(id);
      if (session?.messages.length) await writeAtomic(this.file(id), JSON.stringify(session));
      // Rewound to nothing: an old copy must not come back after a restart.
      else await rm(this.file(id), { force: true });
    });
    this.writes.set(id, write);
    await write;
  }

  async flushAll(): Promise<void> {
    await Promise.all([...new Set([...this.timers.keys(), ...this.writes.keys()])].map((id) => this.flush(id)));
  }

  async delete(id: string): Promise<void> {
    clearTimeout(this.timers.get(id));
    this.timers.delete(id);
    this.sessions.delete(id);
    this.snapshots.delete(id);
    await this.writes.get(id)?.catch(() => {});
    this.writes.delete(id);
    await Promise.all([rm(this.file(id), { force: true }), rm(this.snapshotFile(id), { force: true })]);
  }

  async getSnapshots(id: string): Promise<Snapshot[]> {
    const cached = this.snapshots.get(id);
    if (cached) return cached;
    let loaded: Snapshot[] = [];
    try {
      loaded = JSON.parse(await readFile(this.snapshotFile(id), 'utf8'));
    } catch (error) {
      if (!isMissing(error)) throw error;
    }
    this.snapshots.set(id, loaded);
    return loaded;
  }

  async setSnapshots(id: string, snapshots: Snapshot[]): Promise<void> {
    this.snapshots.set(id, snapshots);
    await writeAtomic(this.snapshotFile(id), JSON.stringify(snapshots));
  }
}

export function toMarkdown(session: Session): string {
  const parts = [`# ${session.title}`];
  for (const message of session.messages) {
    if (message.role === 'user') {
      parts.push('## You', message.text);
      for (const a of message.attachments ?? []) parts.push(`*Attached: ${a.name}*`);
    } else {
      parts.push(`## ${message.model.split('/').pop()}`);
      if (message.text) parts.push(message.text);
      for (const tool of message.tools ?? []) parts.push(`- \`${tool.name}\` (${tool.status}): \`${tool.args.slice(0, 200).replaceAll('`', "'")}\``);
    }
  }
  return parts.join('\n\n') + '\n';
}
