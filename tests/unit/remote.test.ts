import path from 'node:path';
import { mkdir, writeFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';
import { createApi, webDesktop } from '../../src/main/api.ts';
import { RemoteServer } from '../../src/main/remote.ts';
import { fakeApi, onCleanup, tempDir, testCore } from './helpers.ts';

async function setup() {
  const upstream = await fakeApi([{ text: 'Halo dari server' }]);
  const core = await testCore({ baseUrl: upstream.baseUrl });
  const rendererDir = await tempDir();
  await mkdir(path.join(rendererDir, 'assets'));
  for (const name of ['index.html', 'login.html', 'assets/app.js']) await writeFile(path.join(rendererDir, name), name);
  await writeFile(path.join(rendererDir, '..', 'sealion-private.txt'), 'private');
  const artifacts = new Map<string, string>();
  const none = () => { throw new Error('none'); };
  const api = createApi({
    core, artifacts, artifactUrl: (key) => `/artifact/${key}`, desktop: webDesktop(),
    terminals: { shells: () => [], open: none, write: none, resize: none, close: none },
  });
  const server = new RemoteServer({ api, artifacts, rendererDir, tokenFile: path.join(core.dataDir, 'token'), subscribe: core.subscribe });
  await server.start('127.0.0.1', 0);
  onCleanup(() => server.stop());
  const { port, links } = server.status();
  const base = `http://localhost:${port}`;
  const token = links[0].split('#')[1];
  const post = (route: string, body: unknown, headers: Record<string, string> = {}) =>
    fetch(base + route, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: base, ...headers }, body: JSON.stringify(body) });
  const signIn = async () => (await post('/login', { token })).headers.get('set-cookie')!;
  const call = async (cookie: string, method: string, ...args: unknown[]) => (await post('/api', { method, args }, { Cookie: cookie })).json();
  return { core, base, token, post, signIn, call };
}

describe('remote access', () => {
  it('gives nothing away without signing in', async () => {
    const t = await setup();
    expect((await fetch(t.base, { redirect: 'manual' })).status).toBe(302);
    for (const route of ['/index.html', '/assets/app.js', '/events', '/artifact/x']) expect((await fetch(t.base + route)).status, route).toBe(401);
    expect((await t.post('/api', { method: 'getSettings', args: [] })).status).toBe(401);
    expect((await t.post('/api', { method: 'getSettings', args: [] }, { Cookie: `sealion=${t.token}` })).status).toBe(401);
    const wrong = await t.post('/login', { token: 'guess' });
    expect([wrong.status, wrong.headers.get('set-cookie')]).toEqual([401, null]);
  });

  it('refuses requests from other sites and unknown methods', async () => {
    const t = await setup();
    const cookie = await t.signIn();
    expect(cookie).toMatch(/HttpOnly; SameSite=Strict/);
    const request = { method: 'getSettings', args: [] };
    expect((await t.post('/api', request, { Cookie: cookie, Origin: 'https://evil.example' })).status).toBe(403);
    expect((await t.post('/api', request, { Cookie: cookie, Origin: 'null' })).status).toBe(403);
    expect((await t.post('/api', request, { Cookie: cookie, 'Content-Type': 'text/plain' })).status).toBe(403);
    expect((await t.post('/api', { method: 'constructor', args: [] }, { Cookie: cookie })).status).toBe(400);
    expect((await t.call(cookie, 'getSettings')).ok).toMatchObject({ hasKey: false });
  });

  it('serves only its own files', async () => {
    const t = await setup();
    const headers = { Cookie: await t.signIn() };
    expect(await (await fetch(`${t.base}/assets/app.js`, { headers })).text()).toBe('assets/app.js');
    for (const route of ['/..%2fsealion-private.txt', '/%2e%2e/sealion-private.txt', '/..%5csealion-private.txt', '/%00']) {
      expect((await fetch(t.base + route, { headers })).status, route).toBe(404);
    }
  });

  it('streams a conversation and isolates previews', async () => {
    const t = await setup();
    const cookie = await t.signIn();
    const events = await fetch(`${t.base}/events`, { headers: { Cookie: cookie } });
    const { ok: session } = await t.call(cookie, 'createSession', 'chat');
    await t.call(cookie, 'send', session.id, 'Halo', []);
    let text = '';
    for await (const chunk of events.body!) {
      text += new TextDecoder().decode(chunk);
      if (text.includes('Halo dari server') && text.includes('"idle"')) break;
    }
    const { ok: url } = await t.call(cookie, 'putArtifact', '<h1>x</h1>');
    const page = await fetch(t.base + url, { headers: { Cookie: cookie } });
    expect(page.headers.get('content-security-policy')).toMatch(/default-src 'none'.*sandbox allow-scripts$/);
  });
});
