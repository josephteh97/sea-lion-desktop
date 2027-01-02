import { describe, expect, it } from 'vitest';
import { chat, listModels, resolveFlagship, sseData, type ChatRequest } from '../../src/main/llm.ts';
import { fakeApi } from './helpers.ts';

const request = (extra: Partial<ChatRequest> = {}): ChatRequest => ({
  model: 'm', messages: [{ role: 'user', content: 'hi' }], effort: 'high', maxTokens: 100, signal: new AbortController().signal, ...extra,
});
const endpoint = (baseUrl: string) => ({ baseUrl, apiKey: 'k', fetch });

describe('resolveFlagship', () => {
  const id = (suffix: string) => `aisingapore/Qwen-SEA-LION-v5-397B-A17B${suffix}`;
  it.each([
    ['prefers -IT', [id('-Plus'), id('-IT'), id('-Plus-NVFP4')], id('-IT')],
    ['accepts -Plus', ['aisingapore/Qwen-SEA-LION-v5-27B', id('-Plus-NVFP4'), id('-Plus')], id('-Plus')],
    ['accepts the bare name', [id('-Plus-FP8'), id('')], id('')],
    ['accepts a quantised build', [id('-Plus-NVFP4')], id('-Plus-NVFP4')],
    ['ignores the speculative decoder', [id('-Plus-SpecDecoder')], null],
    ['never falls back to a smaller model', ['aisingapore/Qwen-SEA-LION-v5-27B'], null],
  ])('%s', (_, models, expected) => expect(resolveFlagship(models)).toBe(expected));
});

describe('sseData', () => {
  it('reassembles events and characters split across chunks', async () => {
    const bytes = new TextEncoder().encode('data: {"a":"สวัสดี"}\r\n\r\n: comment\ndata: [DONE]');
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        for (const byte of bytes) controller.enqueue(new Uint8Array([byte]));
        controller.close();
      },
    });
    expect(await Array.fromAsync(sseData(body))).toEqual(['{"a":"สวัสดี"}', '[DONE]']);
  });

  it('gives up on a silent server', async () => {
    const silent = new ReadableStream<Uint8Array>({});
    await expect(Array.fromAsync(sseData(silent, 20))).rejects.toThrow('stopped responding');
  });
});

describe('chat', () => {
  it('separates reasoning from text and joins tool-call fragments', async () => {
    const api = await fakeApi([{ reasoning: 'hmm', text: 'ok', tools: [{ name: 'A', args: { x: 1 } }, { name: 'B', args: { y: 'é' } }], tokens: 42 }]);
    let text = '';
    let reasoning = '';
    const result = await chat(endpoint(api.baseUrl), request({ onText: (d) => (text += d), onReasoning: (d) => (reasoning += d) }));
    expect({ text, reasoning }).toEqual({ text: 'ok', reasoning: 'hmm' });
    expect(result.toolCalls.map((c) => [c.name, JSON.parse(c.args)])).toEqual([['A', { x: 1 }], ['B', { y: 'é' }]]);
    expect(result.usedTokens).toBe(42);
    expect(result.spent).toEqual({ input: 22, output: 20 });
  });

  it('drops the thinking budget at once when the server fails with 500 because of it', async () => {
    const api = await fakeApi((body) => (body.thinking_token_budget ? { status: 500, message: 'thinking_token_budget is set but reasoning_config is not configured' } : { text: 'ok' }));
    for (let i = 0; i < 2; i++) await chat(endpoint(api.baseUrl), request({ effort: 'low', attempts: 1 }));
    expect(api.requests.map((r) => 'thinking_token_budget' in r)).toEqual([true, false, false]);
  });

  it('drops the thinking budget for a server that rejects it, and remembers that', async () => {
    const api = await fakeApi((body) => (body.thinking_token_budget ? { status: 400 } : { text: 'ok' }));
    for (const effort of ['low', 'medium'] as const) await chat(endpoint(api.baseUrl), request({ effort, maxTokens: 30_000 }));
    expect(api.requests.map((r) => r.thinking_token_budget)).toEqual([2048, undefined, undefined]);
  });

  it('answers without tools when a model cannot use them, if that is allowed', async () => {
    const tools = [{ type: 'function' as const, function: { name: 'T', description: '', parameters: {} } }];
    const api = await fakeApi((body) => (body.tools ? { status: 400, message: '"auto" tool choice requires a tool parser' } : { text: 'ok' }));
    for (let i = 0; i < 2; i++) await chat(endpoint(api.baseUrl), request({ tools, toolsOptional: true }));
    expect(api.requests.map((r) => !!r.tools)).toEqual([true, false, false]);
    await expect(chat(endpoint(api.baseUrl), request({ tools }))).rejects.toThrow('tool parser');
  });

  it('does not blame the budget for other bad requests', async () => {
    const api = await fakeApi((_body, index) => (index < 2 ? { status: 400 } : { text: 'ok' }));
    await expect(chat(endpoint(api.baseUrl), request({ effort: 'low' }))).rejects.toThrow('scripted failure');
    await chat(endpoint(api.baseUrl), request({ effort: 'low' }));
    expect(api.requests[2]).toMatchObject({ reasoning_effort: 'low', thinking_token_budget: 50 });
  });

  it('only mentions thinking when it is off', async () => {
    const api = await fakeApi([{ text: 'a' }, { text: 'b' }]);
    await chat(endpoint(api.baseUrl), request());
    await chat(endpoint(api.baseUrl), request({ effort: 'off' }));
    expect(api.requests[0]).not.toHaveProperty('chat_template_kwargs');
    expect(api.requests[1].chat_template_kwargs).toEqual({ enable_thinking: false });
  });

  it('waits as long as the server asks, then retries', async () => {
    const api = await fakeApi([{ status: 429, headers: { 'Retry-After': '0.05' } }, { text: 'ok' }]);
    const waits: [number, string][] = [];
    await chat(endpoint(api.baseUrl), request({ onWait: (...wait) => waits.push(wait) }));
    expect(waits).toEqual([[0.05, 'Rate limit reached']]);
  });

  it('does not retry a rejected key', async () => {
    const api = await fakeApi([{ status: 401 }]);
    await expect(chat(endpoint(api.baseUrl), request())).rejects.toThrow(/API key was rejected/);
    expect(api.requests).toHaveLength(1);
  });

  it('can be aborted while streaming and while waiting', async () => {
    const api = await fakeApi((_, i) => (i === 0 ? { text: 'partial', hang: true } : { status: 429, headers: { 'Retry-After': '60' } }));
    const first = new AbortController();
    await expect(chat(endpoint(api.baseUrl), request({ signal: first.signal, onText: () => first.abort(new Error('Stopped')) }))).rejects.toThrow('Stopped');
    const second = new AbortController();
    await expect(chat(endpoint(api.baseUrl), request({ signal: second.signal, onWait: () => setTimeout(() => second.abort(new Error('Stopped')), 5) }))).rejects.toThrow('Stopped');
  });

  it('lists models', async () => {
    const api = await fakeApi([], ['b', 'a']);
    expect(await listModels(endpoint(api.baseUrl))).toEqual([{ id: 'a' }, { id: 'b' }]);
  });
});
