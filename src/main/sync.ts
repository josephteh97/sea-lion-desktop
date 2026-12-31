import { createCipheriv, createDecipheriv, randomBytes, randomUUID, scrypt } from 'node:crypto';
import { readdir, readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { gunzipSync, gzipSync } from 'node:zlib';
import type { Session, SyncStatus } from '../shared/types.ts';
import { hash, isMissing, writeAtomic } from './files.ts';
import type { Memory } from './memory.ts';
import type { SessionStore } from './store.ts';

const HEADER = 'sealion-sync.json';
const EXTENSION = '.sealion';
const MEMORY = 'memory';
const ID = /^[0-9a-f-]{36}$/;

const deriveKey = promisify<string, Buffer, number, object, Buffer>(scrypt);
const makeKey = (passphrase: string, salt: Buffer) => deriveKey(passphrase.normalize('NFKC'), salt, 32, { N: 2 ** 16, r: 8, p: 1, maxmem: 2 ** 27 });

export function seal(key: Buffer, name: string, data: Buffer): Buffer {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv).setAAD(Buffer.from(name));
  return Buffer.concat([iv, cipher.update(data), cipher.final(), cipher.getAuthTag()]);
}

export function unseal(key: Buffer, name: string, data: Buffer): Buffer {
  const decipher = createDecipheriv('aes-256-gcm', key, data.subarray(0, 12), { authTagLength: 16 }).setAAD(Buffer.from(name));
  decipher.setAuthTag(data.subarray(-16));
  return Buffer.concat([decipher.update(data.subarray(12, -16)), decipher.final()]);
}

const versionOf = (session: Session) => hash(JSON.stringify(session));

interface Options {
  store: SessionStore;
  memory: Memory;
  /** Records the version of each conversation last seen in both places. */
  stateFile: string;
  isBusy(id: string): boolean;
  onChange(id: string): void;
}

export class Sync {
  private key?: Buffer;
  private folder = '';
  private base: Record<string, string> = {};
  /** Avoids decrypting files that have not changed. */
  private seen = new Map<string, { stamp: string; version: string | null }>();
  private running?: Promise<void>;
  private timer?: NodeJS.Timeout;
  private state: SyncStatus = { state: 'off' };

  constructor(private readonly options: Options) {}

  status = (): SyncStatus => this.state;

  async start(folder: string, passphrase: string): Promise<void> {
    this.stop();
    if (!folder || !passphrase) return;
    try {
      this.key = await this.unlock(folder, passphrase);
      this.folder = folder;
      const saved = JSON.parse(await readFile(this.options.stateFile, 'utf8').catch(() => '{}'));
      // A different folder has a different history.
      this.base = saved.folder === folder ? saved.base : {};
      this.seen.clear();
      this.state = { state: 'on' };
      await this.now();
      this.timer = setInterval(() => void this.now(), 60_000);
      this.timer.unref();
    } catch (error) {
      this.key = undefined;
      this.state = { state: 'error', error: (error as Error).message };
      throw error;
    }
  }

  stop(): void {
    clearInterval(this.timer);
    this.key = undefined;
    this.state = { state: 'off' };
  }

  private async unlock(folder: string, passphrase: string): Promise<Buffer> {
    if (!path.isAbsolute(folder) || !(await stat(folder).catch(() => null))?.isDirectory()) throw new Error('The sync folder does not exist.');
    const file = path.join(folder, HEADER);
    let header: { salt: string; check: string };
    try {
      header = JSON.parse(await readFile(file, 'utf8'));
    } catch (error) {
      if (!isMissing(error)) throw new Error('The sync folder has a damaged header file.');
      if ((await readdir(folder)).some((name) => name.endsWith(EXTENSION))) throw new Error('The sync folder is incomplete. Wait for it to finish downloading.');
      if (passphrase.length < 10) throw new Error('Choose a passphrase of at least 10 characters.');
      const salt = randomBytes(16);
      const key = await makeKey(passphrase, salt);
      await writeAtomic(file, JSON.stringify({ version: 1, salt: salt.toString('base64'), check: seal(key, HEADER, Buffer.from('ok')).toString('base64') }));
      return key;
    }
    const key = await makeKey(passphrase, Buffer.from(header.salt, 'base64'));
    try {
      unseal(key, HEADER, Buffer.from(header.check, 'base64'));
    } catch {
      throw new Error('The passphrase does not match this sync folder.');
    }
    return key;
  }

  /** Runs a pass; overlapping calls share one. */
  now(): Promise<void> {
    if (!this.key) return Promise.resolve();
    return (this.running ??= this.pass(this.key)
      .then(
        () => void (this.key && (this.state = { state: 'on', lastSync: Date.now() })),
        (error: Error) => void (this.key && (this.state = { state: 'error', error: error.message })),
      )
      .finally(() => (this.running = undefined)));
  }

  private file = (id: string) => path.join(this.folder, id + EXTENSION);

  /** Returns null for a deletion marker, and undefined for a file that is missing or still arriving. */
  private async read(key: Buffer, id: string): Promise<{ version: string | null; session: Session | null } | undefined> {
    try {
      const session = JSON.parse(gunzipSync(unseal(key, id, await readFile(this.file(id)))).toString('utf8')) as Session | null;
      return { session, version: session && versionOf(session) };
    } catch {
      return undefined;
    }
  }

  private async write(key: Buffer, id: string, session: Session | null): Promise<void> {
    await writeAtomic(this.file(id), seal(key, id, gzipSync(JSON.stringify(session))));
  }

  /** Entries carry their own times, so both sides are simply merged. */
  private async syncMemory(key: Buffer): Promise<void> {
    const { memory } = this.options;
    let theirs = '[]';
    try {
      theirs = gunzipSync(unseal(key, MEMORY, await readFile(this.file(MEMORY)))).toString('utf8');
    } catch (error) {
      // Damaged or still arriving: leave it alone until it can be read.
      if (!isMissing(error)) return;
    }
    await memory.merge(JSON.parse(theirs));
    const ours = JSON.stringify(memory.snapshot());
    if (ours !== theirs) await writeAtomic(this.file(MEMORY), seal(key, MEMORY, gzipSync(ours)));
  }

  private async pass(key: Buffer): Promise<void> {
    await this.syncMemory(key);
    const { store, isBusy, onChange } = this.options;
    const present = new Set((await readdir(this.folder)).filter((n) => n.endsWith(EXTENSION)).map((n) => n.slice(0, -EXTENSION.length)).filter((id) => ID.test(id)));
    const local = new Map(store.all().map((s) => [s.id, s]));
    for (const id of new Set([...present, ...local.keys(), ...Object.keys(this.base)])) {
      if (isBusy(id)) continue;
      const mine = local.get(id);
      const myVersion = mine ? versionOf(mine) : null;
      const known = this.base[id];

      let theirs: { version: string | null } | undefined;
      let session: Session | null | undefined;
      if (present.has(id)) {
        const info = await stat(this.file(id)).catch(() => null);
        const stamp = info ? `${info.mtimeMs}:${info.size}` : '';
        const cached = this.seen.get(id);
        if (cached?.stamp === stamp) theirs = cached;
        else {
          const read = await this.read(key, id);
          if (!read) continue;
          theirs = read;
          session = read.session;
          this.seen.set(id, { stamp, version: read.version });
        }
      }
      const load = async () => (session !== undefined ? session : (await this.read(key, id))?.session);
      const upload = async (value: Session | null, version: string | null) => {
        await this.write(key, id, value);
        this.seen.delete(id);
        if (version) this.base[id] = version;
        else delete this.base[id];
      };
      const adopt = async () => {
        const incoming = await load();
        if (!incoming || incoming.id !== id || !Array.isArray(incoming.messages)) return;
        await store.adopt(incoming);
        this.base[id] = versionOf(incoming);
        onChange(id);
      };

      if (!theirs) {
        if (mine) await upload(mine, myVersion);
        else delete this.base[id];
      } else if (theirs.version === myVersion) {
        if (myVersion) this.base[id] = myVersion;
        else delete this.base[id];
      } else if (!mine) {
        // Deleted here since the last sync, unless it changed there meanwhile.
        if (known && theirs.version === known) await upload(null, null);
        else await adopt();
      } else if (theirs.version === null) {
        if (known === myVersion) {
          await store.delete(id);
          delete this.base[id];
          onChange(id);
        } else await upload(mine, myVersion);
      } else if (theirs.version === known) await upload(mine, myVersion);
      else if (known === myVersion) await adopt();
      else {
        // Both changed: the shared version keeps its place and ours becomes a copy.
        await store.adopt({ ...structuredClone(mine), id: randomUUID(), title: `${mine.title} (copy)` });
        await adopt();
      }
    }
    await writeAtomic(this.options.stateFile, JSON.stringify({ folder: this.folder, base: this.base }));
  }
}
