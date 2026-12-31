import { execFileSync } from 'node:child_process';
import { mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseHooks, runHooks } from '../../src/main/hooks.ts';
import { DEFAULTS } from '../../src/main/settings.ts';
import { transcribe, webSearch } from '../../src/main/services.ts';
import type { Settings } from '../../src/shared/types.ts';
import { fakeApi, onCleanup, tempDir, testCore, type Reply } from './helpers.ts';

async function files(root: string, contents: Record<string, string>): Promise<void> {
  for (const [name, text] of Object.entries(contents)) {
    await mkdir(path.dirname(path.join(root, name)), { recursive: true });
    await writeFile(path.join(root, name), text);
  }
}
/** A hook written in Node behaves the same in PowerShell and bash. */
const script = 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const e=JSON.parse(s);';

describe('hooks', () => {
  it('reads both formats and matches tools by either name', async () => {
    const root = await tempDir();
    await files(root, {
      'log.cjs': `${script}require("fs").appendFileSync("log",e.tool_name+":"+e.tool_input.command+";")})`,
    });
    const hooks = parseHooks({
      PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: 'node log.cjs' }] }, { matcher: 'Edit|Write', command: 'node log.cjs' }],
    });
    await runHooks(hooks, 'PreToolUse', root, { tool_name: 'Shell', tool_input: { command: 'สวัสดี' } });
    await runHooks(hooks, 'PreToolUse', root, { tool_name: 'Read', tool_input: { command: 'no' } });
    expect(await readFile(path.join(root, 'log'), 'utf8')).toBe('Shell:สวัสดี;');
  });

  async function session(replies: Reply[], settings: Partial<Settings> = {}) {
    const root = await tempDir();
    const api = await fakeApi(replies);
    const core = await testCore({ baseUrl: api.baseUrl, ...settings });
    const chat = core.store.create('code', root);
    chat.mode = 'full';
    const say = async (text: string) => {
      const idle = new Promise<void>((resolve) => {
        const off = core.subscribe((e) => e.type === 'state' && e.state === 'idle' && (off(), resolve()));
      });
      await core.runner.send(chat.id, text, []);
      await idle;
    };
    return { root, api, core, chat, say };
  }

  it('blocks a tool even in Full access, and adds context to prompts', async () => {
    const t = await session([{ tools: [{ name: 'Write', args: { path: 'a.txt', content: 'x' } }] }, { text: 'ok' }], {
      hooks: {
        PreToolUse: [{ matcher: 'Write', command: 'node block.cjs' }],
        UserPromptSubmit: [{ command: 'node context.cjs' }],
      },
    });
    await files(t.root, { 'block.cjs': 'console.error("no writing today");process.exitCode=2', 'context.cjs': `${script}console.log("ticket 42 for "+e.prompt)})` });
    await t.say('go');
    await expect(stat(path.join(t.root, 'a.txt'))).rejects.toThrow();
    expect(t.api.requests[0].messages.at(-1).content).toContain('ticket 42 for go');
    expect(t.api.requests[1].messages.at(-1).content).toContain('no writing today');
  });

  it('can send the agent back to work once when it stops', async () => {
    const t = await session([{ text: 'done' }, { text: 'now tested' }, { text: 'never' }], { hooks: { Stop: [{ command: 'node stop.cjs' }] } });
    await files(t.root, { 'stop.cjs': 'console.error("run the tests");process.exitCode=2' });
    await t.say('go');
    expect(t.api.requests).toHaveLength(2);
    expect(t.api.requests[1].messages.at(-1).content).toBe('[Hook] run the tests');
  });

  it('ignores project hooks until trusted, and again after they change', async () => {
    const t = await session([]);
    const write = (word: string) => files(t.root, { '.sealion/hooks.json': JSON.stringify({ UserPromptSubmit: [{ command: `echo ${word}` }] }) });
    await write('one');
    await t.say('a');
    expect(t.api.requests[0].messages.at(-1).content).toBe('a');
    const shown = await t.core.trust.read(t.root);
    expect(shown).toMatchObject({ trusted: false, hooks: [{ command: 'echo one' }] });
    await write('two');
    await t.core.trust.trust(t.root, shown.version);
    expect((await t.core.trust.read(t.root)).trusted).toBe(false);
    await write('one');
    await t.say('b');
    expect(t.api.requests[1].messages.at(-1).content).toContain('one');
  });

  it('loads a skill only when asked', async () => {
    const t = await session([{ tools: [{ name: 'Skill', args: { name: 'deploy' } }] }, { text: 'ok' }]);
    await files(t.root, { '.sealion/skills/deploy/SKILL.md': '---\nname: deploy\ndescription: How to deploy\n---\nSECRET STEPS' });
    await t.say('go');
    expect(t.api.requests[0].messages[0].content).toContain('deploy: How to deploy');
    expect(JSON.stringify(t.api.requests[0].messages)).not.toContain('SECRET STEPS');
    expect(t.api.requests[1].messages.at(-1).content).toContain('SECRET STEPS');
  });
});

describe('plugins', () => {
  const plugin = {
    '.claude-plugin/plugin.json': '{"name":"demo","version":"1.2","description":"A demo"}',
    'commands/hello.md': 'Say hello',
    'skills/greet/SKILL.md': '---\ndescription: "Greets people"\n---\nWave.',
    'hooks/hooks.json': '{"hooks":{"PostToolUse":[{"matcher":"Write","hooks":[{"type":"command","command":"node ${CLAUDE_PLUGIN_ROOT}/x.js"}]}]}}',
    '.mcp.json': '{"mcpServers":{"calc":{"command":"calc-server","args":["${CLAUDE_PLUGIN_ROOT}/s.js"]}}}',
  };

  it('installs disabled, lists what it runs, and can be enabled, updated and removed', async () => {
    const source = await tempDir();
    await files(source, plugin);
    const { plugins } = await testCore();
    expect(await plugins.install(source)).toEqual(['demo']);
    const [info] = plugins.list();
    expect(info).toMatchObject({ name: 'demo', version: '1.2', enabled: false, commands: ['hello'], skills: ['demo:greet'] });
    expect(info.runs).toEqual([expect.stringMatching(/^PostToolUse: node .*demo\/x\.js$/), expect.stringMatching(/^MCP server: calc-server .*demo\/s\.js$/)]);
    expect([plugins.hooks(), plugins.skills(), plugins.servers(), plugins.commandDirs()]).toEqual([[], [], [], []]);
    await plugins.setEnabled('demo', true);
    expect(plugins.skills()).toMatchObject([{ name: 'demo:greet', description: 'Greets people' }]);
    expect(plugins.servers()).toMatchObject([{ name: 'demo-calc' }]);
    await plugins.install(source);
    expect(plugins.list()[0].enabled).toBe(false);
    await plugins.remove('demo');
    expect(plugins.list()).toEqual([]);
  });

  it('installs from a catalogue but not from outside it', async () => {
    const source = await tempDir();
    await files(source, {
      '.claude-plugin/marketplace.json': JSON.stringify({ plugins: [{ name: 'one', source: './plugins/one' }, { name: 'evil', source: '../..' }] }),
      'plugins/one/plugin.json': '{"name":"one"}',
    });
    expect(await (await testCore()).plugins.install(source)).toEqual(['one']);
  });

  it('rejects bad names and unsafe addresses', async () => {
    const source = await tempDir();
    await files(source, { 'plugin.json': '{"name":"../../evil"}' });
    const { plugins, dataDir } = await testCore();
    await expect(plugins.install(source)).rejects.toThrow('not a valid plugin name');
    for (const bad of ['ext::sh -c touch% pwned', 'http://example.com/x.git', '--upload-pack=x', 'relative/path']) await expect(plugins.install(bad)).rejects.toThrow('full path');
    expect(execFileSync('git', ['--version']).toString()).toContain('git');
    await rm(dataDir, { recursive: true, force: true });
  });
});

describe('services', () => {
  async function capture(reply: unknown, status = 200) {
    const calls: { url: string; headers: http.IncomingHttpHeaders; body: Buffer }[] = [];
    const server = http.createServer(async (request, response) => {
      const chunks: Buffer[] = [];
      for await (const chunk of request) chunks.push(chunk);
      calls.push({ url: request.url!, headers: request.headers, body: Buffer.concat(chunks) });
      response.writeHead(status, { 'Content-Type': 'application/json' }).end(JSON.stringify(reply));
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    onCleanup(() => server.close());
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    // Sends requests for the real services to the fake one.
    const fetcher = ((url: string, init: RequestInit) => fetch(base + new URL(url).pathname + new URL(url).search, init)) as typeof fetch;
    return { calls, base, fetcher };
  }
  const signal = new AbortController().signal;
  const hit = { title: 'T <b>x</b>', url: 'https://a.example' };

  it.each([
    ['tavily', { results: [{ ...hit, content: 'body' }] }, (c: any) => [c.headers.authorization, JSON.parse(c.body).query], ['Bearer K', 'q & r']],
    ['brave', { web: { results: [{ ...hit, description: 'body' }] } }, (c: any) => [c.headers['x-subscription-token'], new URL(c.url, 'http://x').searchParams.get('q')], ['K', 'q & r']],
    ['searxng', { results: [{ ...hit, content: 'body' }] }, (c: any) => [c.url.startsWith('/search?'), new URL(c.url, 'http://x').searchParams.get('q')], [true, 'q & r']],
  ] as const)('searches with %s', async (provider, reply, sent, expected) => {
    const fake = await capture(reply);
    const result = await webSearch({ ...DEFAULTS, searchProvider: provider, searchUrl: fake.base }, 'K', 'q & r', fake.fetcher, signal);
    expect(result).toBe('1. T x\nhttps://a.example\nbody');
    expect(sent(fake.calls[0])).toEqual(expected);
  });

  it('offers search only when it is set up', async () => {
    const api = await fakeApi([{ text: 'a' }, { text: 'b' }]);
    const core = await testCore({ baseUrl: api.baseUrl, searchProvider: 'tavily', memory: false });
    const chat = core.store.create('chat');
    const say = async () => {
      const idle = new Promise<void>((resolve) => {
        const off = core.subscribe((e) => e.type === 'state' && e.state === 'idle' && (off(), resolve()));
      });
      await core.runner.send(chat.id, 'x', []);
      await idle;
    };
    await say();
    await core.settings.setSecret('search', 'K');
    await say();
    const names = api.requests.map((r) => r.tools.map((t: any) => t.function.name));
    expect(names).toEqual([['WebFetch'], ['WebFetch', 'WebSearch']]);
  });

  it('sends recordings for transcription', async () => {
    const fake = await capture({ text: ' selamat pagi ' });
    const settings = { ...DEFAULTS, voiceUrl: `${fake.base}/v1` };
    expect(await transcribe(settings, 'V', Buffer.from('AUDIO'), 'audio/webm;codecs=opus', fetch)).toBe('selamat pagi');
    expect(fake.calls[0]).toMatchObject({ url: '/v1/audio/transcriptions', headers: { authorization: 'Bearer V' } });
    expect(fake.calls[0].body.toString()).toMatch(/filename="speech.webm"[\s\S]*AUDIO[\s\S]*whisper-1/);
    await expect(transcribe(DEFAULTS, '', Buffer.from(''), 'audio/webm', fetch)).rejects.toThrow('Set up');
  });
});
