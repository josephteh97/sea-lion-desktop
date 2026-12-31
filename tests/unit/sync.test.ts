import { readdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { Core } from '../../src/main/core.ts';
import { tempDir, testCore } from './helpers.ts';

const PASS = 'correct horse battery';

async function device(folder: string, passphrase = PASS) {
  const core = await testCore();
  await core.sync.start(folder, passphrase);
  return core;
}
async function write(core: Core, text: string) {
  const session = core.store.create('chat');
  session.title = text;
  session.messages.push({ id: '1', role: 'user', ts: 1, text });
  await core.sync.now();
  return session.id;
}
const titles = (core: Core) => core.store.list().map((s) => s.title).sort();

describe('sync', () => {
  it('carries conversations, changes and deletions between devices, encrypted', async () => {
    const folder = await tempDir();
    const [a, b] = [await device(folder), await device(folder)];
    const id = await write(a, 'Rahsia besar');
    await b.sync.now();
    expect(titles(b)).toEqual(['Rahsia besar']);

    b.store.get(id).title = 'Renamed';
    await b.sync.now();
    await a.sync.now();
    expect(titles(a)).toEqual(['Renamed']);

    for (const name of await readdir(folder)) expect((await readFile(path.join(folder, name))).toString('latin1')).not.toMatch(/Rahsia|Renamed/);

    await a.store.delete(id);
    await a.sync.now();
    await b.sync.now();
    expect(titles(b)).toEqual([]);
    await a.sync.now();
    expect(titles(a)).toEqual([]);
  });

  it('merges memory in both directions, including changes and deletions', async () => {
    const folder = await tempDir();
    const [a, b] = [await device(folder), await device(folder)];
    const [one] = [await a.memory.save('Lives in Medan'), await b.memory.save('Prefers tabs')];
    const settle = async () => { for (const core of [a, b, a]) await core.sync.now(); };
    const texts = (core: Core) => core.memory.list().map((m) => m.text).sort();
    await settle();
    expect([texts(a), texts(b)]).toEqual([['Lives in Medan', 'Prefers tabs'], ['Lives in Medan', 'Prefers tabs']]);
    await b.memory.save('Lives in Jakarta', { id: one.id });
    await settle();
    expect(texts(a)).toEqual(['Lives in Jakarta', 'Prefers tabs']);
    await a.memory.remove(one.id);
    await settle();
    expect([texts(a), texts(b)]).toEqual([['Prefers tabs'], ['Prefers tabs']]);
    for (const name of await readdir(folder)) expect((await readFile(path.join(folder, name))).toString('latin1')).not.toContain('Prefers');
  });

  it('keeps both versions after a conflict', async () => {
    const folder = await tempDir();
    const [a, b] = [await device(folder), await device(folder)];
    const id = await write(a, 'base');
    await b.sync.now();
    a.store.get(id).title = 'from A';
    b.store.get(id).title = 'from B';
    await a.sync.now();
    await b.sync.now();
    expect(titles(b)).toEqual(['from A', 'from B (copy)']);
    await b.sync.now();
    await a.sync.now();
    expect(titles(a)).toEqual(['from A', 'from B (copy)']);
  });

  it('keeps a conversation that was changed on one device and deleted on another', async () => {
    const folder = await tempDir();
    const [a, b] = [await device(folder), await device(folder)];
    const id = await write(a, 'base');
    await b.sync.now();
    await a.store.delete(id);
    b.store.get(id).title = 'still needed';
    await a.sync.now();
    await b.sync.now();
    await a.sync.now();
    expect([titles(a), titles(b)]).toEqual([['still needed'], ['still needed']]);
  });

  it('touches nothing with a wrong passphrase, and skips damaged files', async () => {
    const folder = await tempDir();
    const a = await device(folder);
    const id = await write(a, 'x');
    const before = await readFile(path.join(folder, `${id}.sealion`));
    const other = await testCore();
    await write(other, 'mine');
    await expect(other.sync.start(folder, 'wrong passphrase')).rejects.toThrow('does not match');
    expect(other.sync.status().state).toBe('error');
    expect((await readdir(folder)).length).toBe(2);
    expect(await readFile(path.join(folder, `${id}.sealion`))).toEqual(before);

    // A file moved to another name, or cut short, must not be accepted.
    const forged = '00000000-0000-4000-8000-000000000000';
    await writeFile(path.join(folder, `${forged}.sealion`), before);
    await writeFile(path.join(folder, `${id}.sealion`), before.subarray(0, 40));
    const late = await device(folder);
    expect(titles(late)).toEqual([]);
  });
});
