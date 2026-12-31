import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { SettingsStore } from '../../src/main/settings.ts';
import { SessionStore, toMarkdown } from '../../src/main/store.ts';
import { tempDir, testVault as vault } from './helpers.ts';

describe('SettingsStore', () => {
  it('keeps the key out of the file and the renderer view, and restores it', async () => {
    const file = path.join(await tempDir(), 'settings.json');
    const store = new SettingsStore(file, vault());
    const view = await store.setSecret('api', ' sk-secret ');
    expect(view.hasKey).toBe(true);
    expect(JSON.stringify(view)).not.toContain('sk-secret');
    expect(await readFile(file, 'utf8')).not.toContain('sk-secret');
    const reopened = new SettingsStore(file, vault());
    await reopened.load();
    expect(reopened.apiKey()).toBe('sk-secret');
  });

  it('carries over the earlier thinking switch', async () => {
    for (const [thinking, effort] of [[false, 'off'], [true, 'high']] as const) {
      const file = path.join(await tempDir(), 'settings.json');
      await writeFile(file, JSON.stringify({ settings: { thinking } }));
      const store = new SettingsStore(file, vault());
      await store.load();
      expect(store.get()).toMatchObject({ effort });
      expect(store.get()).not.toHaveProperty('thinking');
    }
  });

  it('keeps the key in memory only without encryption', async () => {
    const file = path.join(await tempDir(), 'settings.json');
    const store = new SettingsStore(file, vault(false));
    expect(await store.setSecret('api', 'sk-secret')).toMatchObject({ hasKey: true, keyStorage: 'memory' });
    const reopened = new SettingsStore(file, vault(false));
    await reopened.load();
    expect(reopened.apiKey()).toBe('');
  });

  it('never offers one endpoint the key of another', async () => {
    const store = new SettingsStore(path.join(await tempDir(), 's.json'), vault());
    await store.setSecret('api', 'sk-secret');
    await store.save({ baseUrl: 'https://other.example/v1/' });
    expect(store.apiKey()).toBe('');
    expect(store.get().baseUrl).toBe('https://other.example/v1');
  });

  it('keeps every kind of secret out of the renderer view', async () => {
    const store = new SettingsStore(path.join(await tempDir(), 's.json'), vault());
    await store.save({ searchProvider: 'tavily', voiceUrl: 'https://voice.example/v1' });
    for (const name of ['search', 'voice', 'sync'] as const) await store.setSecret(name, `secret-${name}`);
    expect(store.view()).toMatchObject({ hasKey: false, hasSearchKey: true, hasVoiceKey: true, hasSyncPassphrase: true });
    expect(JSON.stringify(store.view())).not.toContain('secret-');
    await store.save({ searchProvider: 'brave' });
    expect(store.view().hasSearchKey).toBe(false);
  });

  it('refuses plain http except on this computer', async () => {
    const store = new SettingsStore(path.join(await tempDir(), 's.json'), vault());
    await expect(store.save({ baseUrl: 'http://example.com/v1' })).rejects.toThrow('https');
    await expect(store.save({ baseUrl: 'http://localhost:8000/v1' })).resolves.toBeTruthy();
  });
});

describe('SessionStore', () => {
  it('saves, searches, pins and deletes', async () => {
    const dir = await tempDir();
    const store = new SessionStore(dir);
    await store.load();
    const a = store.create('chat');
    const b = store.create('chat');
    expect(store.list()).toEqual([]);
    a.messages.push({ id: '1', role: 'user', ts: 1, text: 'Rendang recipe' });
    b.messages.push({ id: '2', role: 'user', ts: 1, text: 'Hello' });
    a.pinned = true;
    store.touch(a);
    store.touch(b);
    await store.flushAll();

    const reopened = new SessionStore(dir);
    await reopened.load();
    expect(reopened.list().map((s) => s.id)).toEqual([a.id, b.id]);
    expect(reopened.list('rendang').map((s) => s.id)).toEqual([a.id]);
    await reopened.delete(a.id);
    const again = new SessionStore(dir);
    await again.load();
    expect(again.list().map((s) => s.id)).toEqual([b.id]);
  });

  it('does not bring back a conversation that was rewound to nothing', async () => {
    const dir = await tempDir();
    const store = new SessionStore(dir);
    await store.load();
    const s = store.create('chat');
    s.messages.push({ id: '1', role: 'user', ts: 1, text: 'x' });
    await store.flush(s.id);
    s.messages.length = 0;
    await store.flush(s.id);
    const reopened = new SessionStore(dir);
    await reopened.load();
    expect(() => reopened.get(s.id)).toThrow('no longer exists');
  });

  it('marks work cut off by a crash and skips damaged files', async () => {
    const dir = await tempDir();
    const store = new SessionStore(dir);
    await store.load();
    const s = store.create('code');
    s.messages.push({ id: '1', role: 'assistant', ts: 1, text: '', model: 'm', tools: [{ id: 't', name: 'Shell', args: '{}', status: 'running' }] });
    await store.flush(s.id);
    await writeFile(path.join(dir, 'broken.json'), '{');
    const reopened = new SessionStore(dir);
    await reopened.load();
    expect(reopened.get(s.id).messages[0]).toMatchObject({ tools: [{ status: 'error' }] });
  });

  it('exports Markdown', () => {
    const s = new SessionStore('unused').create('chat');
    s.messages.push({ id: '1', role: 'user', ts: 1, text: 'Q' }, { id: '2', role: 'assistant', ts: 1, text: 'A', model: 'org/Model' });
    expect(toMarkdown(s)).toBe('# New chat\n\n## You\n\nQ\n\n## Model\n\nA\n');
  });
});
