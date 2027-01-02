import { mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { contextUsed, type AppEvent, type AssistantMessage, type Decision, type Mode, type Settings } from '../../src/shared/types.ts';
import { fakeApi, tempDir, testCore, until, type Reply } from './helpers.ts';

async function setup(script: Reply[] | ((body: any, index: number) => Reply), options: { mode?: Mode; answer?: Decision; settings?: Partial<Settings>; models?: Parameters<typeof fakeApi>[1] } = {}) {
  const root = await tempDir();
  const api = await fakeApi(script, options.models);
  const core = await testCore({ baseUrl: api.baseUrl, ...options.settings });
  const { store, mcp, runner } = core;
  const events: AppEvent[] = [];
  core.subscribe((event) => {
    events.push(event);
    if (event.type === 'approval' && options.answer) setImmediate(() => runner.respond(event.approval.id, options.answer!));
  });
  const session = store.create('code', root);
  session.mode = options.mode ?? 'ask';
  const idle = () => until(() => runner.state(session.id).state === 'idle');
  const say = async (text: string) => {
    await runner.send(session.id, text, []);
    await idle();
  };
  const tools = () => session.messages.flatMap((m) => (m.role === 'assistant' ? (m.tools ?? []) : []));
  const approvals = () => events.flatMap((e) => (e.type === 'approval' ? [e.approval] : []));
  return { root, api, core, runner, session, store, mcp, events, idle, say, tools, approvals };
}

const write = (file: string, content: string): Reply => ({ tools: [{ name: 'Write', args: { path: file, content } }] });

describe('Runner', () => {
  it('runs tools until the model answers, sending results back', async () => {
    const t = await setup([{ reasoning: 'look first', tools: [{ name: 'Read', args: { path: 'a.txt' } }] }, { text: 'It says hello.' }]);
    await writeFile(path.join(t.root, 'a.txt'), 'hello');
    await t.say('What does a.txt say?');
    expect(t.api.requests).toHaveLength(2);
    const sent = t.api.requests[1].messages;
    expect(sent.at(-1)).toMatchObject({ role: 'tool', content: '1\thello' });
    expect(sent.at(-2)).toMatchObject({ role: 'assistant', reasoning_content: 'look first' });
    expect(t.session.messages.at(-1)).toMatchObject({ text: 'It says hello.' });
    expect(t.session.title).toBe('What does a.txt say?');
  });

  it('switches models between messages and respects the size each one reports', async () => {
    const t = await setup([{ text: 'a' }, { text: 'b' }], { models: ['x/Qwen-SEA-LION-v5-397B-A17B-Plus', { id: 'x/Small', max_model_len: 16_000 }, 'x/SEA-Guard'] });
    await t.say('one');
    await t.core.settings.save({ model: 'x/Small' });
    await t.say('two');
    expect(t.api.requests.map((r) => [r.model, r.max_completion_tokens])).toEqual([['x/Qwen-SEA-LION-v5-397B-A17B-Plus', 32_768], ['x/Small', 8_000]]);
    expect(t.session.messages.at(-1)).toMatchObject({ model: 'x/Small' });
    expect(t.session.spent).toEqual({ input: 160, output: 40 });
    expect(await t.runner.window('x/Small')).toBe(16_000);
    expect(contextUsed(80, 16_000)).toBe('<1% of context used');
    expect(contextUsed(4_000, 16_000)).toBe('25% of context used');
  });

  it('asks before an edit and shows the diff', async () => {
    const t = await setup([write('a.txt', 'new'), { text: 'ok' }], { answer: { action: 'once' } });
    await t.say('go');
    expect(t.approvals()).toHaveLength(1);
    expect(t.approvals()[0].diff).toContain('+new');
    expect(await readFile(path.join(t.root, 'a.txt'), 'utf8')).toBe('new');
  });

  it('passes on the reason for a denial and does nothing', async () => {
    const t = await setup([write('a.txt', 'new'), { text: 'ok' }], { answer: { action: 'deny', feedback: 'use b.txt' } });
    await t.say('go');
    await expect(stat(path.join(t.root, 'a.txt'))).rejects.toThrow();
    expect(t.api.requests[1].messages.at(-1).content).toContain('use b.txt');
  });

  it('remembers a session approval', async () => {
    const t = await setup([write('a.txt', '1'), write('b.txt', '2'), { text: 'ok' }], { answer: { action: 'session' } });
    await t.say('go');
    expect(t.approvals()).toHaveLength(1);
    expect(await readFile(path.join(t.root, 'b.txt'), 'utf8')).toBe('2');
  });

  it('refuses changes in Plan mode without asking', async () => {
    const t = await setup([{ tools: [{ name: 'Shell', args: { command: 'echo hi > x' } }] }, { text: 'plan' }], { mode: 'plan' });
    await t.say('go');
    expect(t.approvals()).toHaveLength(0);
    expect(t.tools()[0]).toMatchObject({ status: 'denied' });
    expect(t.api.requests[1].messages.at(-1).content).toContain('Plan mode');
  });

  it('reports a malformed call to the model and carries on', async () => {
    const t = await setup([{ tools: [{ name: 'Read', args: '{"path":' }] }, { text: 'sorry' }]);
    await t.say('go');
    const [call, result] = t.api.requests[1].messages.slice(-2);
    expect(call.tool_calls[0].function.arguments).toBe('{}');
    expect(result.content).toContain('not valid JSON');
    expect(t.session.messages.at(-1)).toMatchObject({ text: 'sorry' });
  });

  it('stops a reply, keeps the partial text, and can continue', async () => {
    const t = await setup((_, i) => (i === 0 ? { text: 'partial', hang: true } : { text: 'again' }));
    await t.runner.send(t.session.id, 'go', []);
    await until(() => (t.session.messages.at(-1) as AssistantMessage).text === 'partial');
    t.runner.stop(t.session.id);
    await t.idle();
    expect(t.session.messages.at(-1)).toMatchObject({ text: 'partial', note: 'Stopped' });
    await t.say('continue');
    expect(t.session.messages.at(-1)).toMatchObject({ text: 'again' });
  });

  it('stops while waiting for approval, without running the action', async () => {
    const t = await setup([write('a.txt', 'new')]);
    await t.runner.send(t.session.id, 'go', []);
    await until(() => t.approvals().length);
    t.runner.stop(t.session.id);
    await t.idle();
    await expect(stat(path.join(t.root, 'a.txt'))).rejects.toThrow();
    expect(t.api.requests).toHaveLength(1);
  });

  it('picks up a message sent while it is working', async () => {
    const t = await setup([write('a.txt', 'new'), { text: 'both done' }]);
    await t.runner.send(t.session.id, 'first', []);
    await until(() => t.approvals().length);
    await t.runner.send(t.session.id, 'second', []);
    t.runner.respond(t.approvals()[0].id, { action: 'once' });
    await t.idle();
    expect(t.api.requests[1].messages.slice(-2).map((m: any) => m.role)).toEqual(['tool', 'user']);
    expect(t.api.requests).toHaveLength(2);
  });

  it('includes project instructions and mentioned files, but not files outside', async () => {
    const t = await setup([{ text: 'ok' }]);
    await writeFile(path.join(t.root, 'SEALION.md'), 'Use tabs.');
    await writeFile(path.join(t.root, 'a.ts'), 'const a = 1;');
    await writeFile(path.join(t.root, '..', 'sealion-outside.txt'), 'private');
    await t.say('explain @a.ts and @../sealion-outside.txt');
    const [system, user] = t.api.requests[0].messages;
    expect(system.content).toContain('Use tabs.');
    expect(user.content).toContain('const a = 1;');
    expect(user.content).not.toContain('private');
    expect(t.session.messages[0]).toMatchObject({ text: 'explain @a.ts and @../sealion-outside.txt' });
  });

  it('explains when the 397B model is not available', async () => {
    const t = await setup([], { models: ['aisingapore/Qwen-SEA-LION-v5-27B'] });
    await t.say('go');
    expect((t.session.messages.at(-1) as AssistantMessage).error).toMatch(/not available.*v5-27B/);
    expect(t.api.requests).toHaveLength(0);
  });

  it('summarises old messages near the limit and keeps the visible history', async () => {
    const t = await setup(
      (body) => (JSON.stringify(body.messages.at(-1)).includes('Summarise this conversation') ? { text: 'SUMMARY' } : { text: 'reply', tokens: 9_000 }),
      { settings: { contextWindow: 10_000 } },
    );
    await t.say('first');
    await t.say('second');
    expect(t.session.messages.filter((m) => m.role === 'user')).toHaveLength(2);
    const last = JSON.stringify(t.api.requests.at(-1).messages);
    expect(last).toContain('SUMMARY');
    expect(last).toContain('second');
    expect(last).not.toContain('first');
  });

  it('rewinds edited and created files', async () => {
    const t = await setup([
      { tools: [{ name: 'Read', args: { path: 'a.txt' } }] }, write('a.txt', 'one'), { text: 'ok' },
      write('a.txt', 'two'), write('sub/new.txt', 'x'), { text: 'ok' },
    ], { mode: 'edits' });
    const file = path.join(t.root, 'a.txt');
    await writeFile(file, 'zero');
    await t.say('first');
    await t.say('second');
    expect(await readFile(file, 'utf8')).toBe('two');
    expect((await t.runner.changes(t.session.id)).map((c) => [c.path, c.status])).toEqual(expect.arrayContaining([['a.txt', 'modified'], ['sub/new.txt', 'added']]));
    const second = t.session.messages.findLast((m) => m.role === 'user')!;
    expect(await t.runner.previewRewind(t.session.id, second.id)).toEqual({ files: expect.arrayContaining(['a.txt', 'sub/new.txt']), ranCommands: false });
    expect(await t.runner.rewind(t.session.id, second.id, true)).toBe('second');
    expect(await readFile(file, 'utf8')).toBe('one');
    await expect(stat(path.join(t.root, 'sub/new.txt'))).rejects.toThrow();
    await t.runner.rewind(t.session.id, t.session.messages[0].id, true);
    expect(await readFile(file, 'utf8')).toBe('zero');
    expect(await t.runner.changes(t.session.id)).toEqual([]);
  });

  it('keeps file history when only the conversation is rewound', async () => {
    const t = await setup([write('a.txt', 'one'), { text: 'ok' }], { mode: 'edits' });
    await t.say('first');
    await t.runner.rewind(t.session.id, t.session.messages[0].id, false);
    expect(await readFile(path.join(t.root, 'a.txt'), 'utf8')).toBe('one');
    expect(await t.runner.changes(t.session.id)).toHaveLength(1);
  });

  it('gives the research helper read-only access inside the project', async () => {
    const t = await setup((body, i) => {
      if (i === 0) return { tools: [{ name: 'Research', args: { task: 'look' } }] };
      if (i === 1) return { tools: [{ name: 'Shell', args: { command: 'echo' } }, { name: 'Read', args: { path: '../x' } }, { name: 'Read', args: { path: 'a.txt' } }] };
      if (i === 2) return { text: body.messages.slice(-3).map((m: any) => m.content).join('|') };
      return { text: 'done' };
    }, { mode: 'full' });
    await writeFile(path.join(t.root, 'a.txt'), 'A');
    await t.say('go');
    expect(t.api.requests[1].tools.map((x: any) => x.function.name)).toEqual(['Read', 'List', 'Glob', 'Grep']);
    expect(t.tools()[0].output).toBe('Error: There is no tool named Shell.|Error: Outside the project folder.|1\tA');
  });

  it('uses tools from an MCP server, with approval', async () => {
    const t = await setup([{ tools: [{ name: 'mcp__demo__add', args: { a: 2, b: 3 } }] }, { text: 'five' }], { answer: { action: 'once' } });
    await mkdir(path.join(t.root, 'x'));
    await t.mcp.sync([
      { name: 'demo', enabled: true, command: process.execPath, args: [path.resolve('tests/unit/mcp-server.mjs')] },
      { name: 'broken', enabled: true, command: 'sealion-no-such-command' },
    ]);
    expect(t.mcp.status()).toMatchObject([{ name: 'demo', state: 'connected', tools: ['add'] }, { name: 'broken', state: 'error' }]);
    await t.say('add');
    expect(t.approvals()[0]).toMatchObject({ title: 'Use add from demo', detail: JSON.stringify({ a: 2, b: 3 }, null, 2) });
    expect(t.tools()[0]).toMatchObject({ status: 'done', output: '5' });
  });
});
