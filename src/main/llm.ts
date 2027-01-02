import type { Effort, ModelInfo, Spent } from '../shared/types.ts';

export interface WireToolCall {
  id: string;
  type: 'function';
  function: { name: string; arguments: string };
}

export type WirePart = { type: 'text'; text: string } | { type: 'image_url'; image_url: { url: string } };

export interface WireMessage {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string | WirePart[] | null;
  tool_calls?: WireToolCall[];
  tool_call_id?: string;
  reasoning?: string;
  reasoning_content?: string;
}

export interface WireTool {
  type: 'function';
  function: { name: string; description: string; parameters: unknown };
}

export interface Endpoint {
  baseUrl: string;
  apiKey: string;
  fetch: typeof fetch;
}

export interface ChatRequest {
  model: string;
  messages: WireMessage[];
  tools?: WireTool[];
  effort: Effort;
  /** Answer without tools if the model cannot use them, instead of failing. */
  toolsOptional?: boolean;
  /** Tries before giving up on a passing failure. */
  attempts?: number;
  maxTokens: number;
  signal: AbortSignal;
  onText?(delta: string): void;
  onReasoning?(delta: string, field: 'reasoning' | 'reasoning_content'): void;
  onWait?(seconds: number, reason: string): void;
}

export interface ChatResult {
  toolCalls: { id: string; name: string; args: string }[];
  finishReason: string;
  usedTokens: number;
  /** Missing if the server does not say. */
  spent?: Spent;
}

export class ApiError extends Error {
  constructor(message: string, readonly status: number, readonly retryAfter?: number) {
    super(message);
  }
}

const RETRYABLE = new Set([408, 429, 500, 502, 503, 504, 529]);
const MAX_ATTEMPTS = 6;
/** Reasoning models can sit silent for a while before the first token. */
const IDLE_MS = 5 * 60_000;

/** Tokens of thinking allowed. High is left to the model. */
const THINKING_BUDGET: Partial<Record<Effort, number>> = { low: 2_048, medium: 8_192 };
/** Servers and models that cannot use tools. */
const withoutTools = new Set<string>();
/** Servers and models that turned down the budget fields, which not every server knows. */
const withoutBudget = new Set<string>();
const modelKey = (endpoint: Endpoint, request: ChatRequest) => `${endpoint.baseUrl} ${request.model}`;

function effortFields({ effort, maxTokens }: ChatRequest, budget: boolean): object {
  // The model thinks by default, so High needs nothing. This keeps requests valid on endpoints
  // that do not know these parameters.
  if (effort === 'off') return { chat_template_kwargs: { enable_thinking: false } };
  const limit = THINKING_BUDGET[effort];
  return limit && budget ? { reasoning_effort: effort, thinking_token_budget: Math.min(limit, Math.floor(maxTokens / 2)) } : {};
}

const url = (endpoint: Endpoint, path: string) => endpoint.baseUrl.replace(/\/+$/, '') + path;

const headers = (endpoint: Endpoint) => ({
  'Content-Type': 'application/json',
  ...(endpoint.apiKey ? { Authorization: `Bearer ${endpoint.apiKey}` } : {}),
});

function parseRetryAfter(value: string | null): number | undefined {
  if (!value) return undefined;
  const seconds = Number(value);
  if (Number.isFinite(seconds)) return Math.max(0, seconds);
  const date = Date.parse(value);
  return Number.isNaN(date) ? undefined : Math.max(0, (date - Date.now()) / 1000);
}

async function toError(response: Response): Promise<ApiError> {
  const body = await response.text().catch(() => '');
  let message = body.slice(0, 500);
  try {
    const json = JSON.parse(body);
    message = json.error?.message ?? json.detail ?? json.message ?? message;
  } catch {
    // Not JSON: keep the raw body.
  }
  if (response.status === 401 || response.status === 403) {
    message = `The API key was rejected. Check it in Settings. (${message})`;
  }
  return new ApiError(
    typeof message === 'string' && message ? message : `HTTP ${response.status}`,
    response.status,
    parseRetryAfter(response.headers.get('retry-after')),
  );
}

function sleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    signal.throwIfAborted();
    const onAbort = () => {
      clearTimeout(timer);
      reject(signal.reason);
    };
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal.addEventListener('abort', onAbort, { once: true });
  });
}

export async function listModels(endpoint: Endpoint, signal?: AbortSignal): Promise<ModelInfo[]> {
  const response = await endpoint.fetch(url(endpoint, '/models'), {
    headers: headers(endpoint),
    signal: signal ?? AbortSignal.timeout(20_000),
  });
  if (!response.ok) throw await toError(response);
  const json = (await response.json()) as { data?: Record<string, unknown>[] };
  return (json.data ?? []).flatMap((m) => {
    if (typeof m.id !== 'string') return [];
    // vLLM uses the first name; other servers use the rest.
    const window = Number(m.max_model_len ?? m.context_length ?? m.context_window);
    return [{ id: m.id, ...(window > 0 ? { window } : {}) }];
  }).sort((a, b) => (a.id < b.id ? -1 : 1));
}

/**
 * Finds the 397B flagship among the IDs an endpoint serves. Its published name varies
 * (-IT in the docs overview, -Plus on the weights, plus quantised builds).
 */
export function resolveFlagship(models: string[]): string | null {
  const candidates = models.filter((id) => /sea-lion-v5-397b/i.test(id) && !/specdecoder/i.test(id));
  const rank = (id: string) => (/-it$/i.test(id) ? 0 : /-a17b$/i.test(id) ? 1 : /-plus$/i.test(id) ? 2 : 3);
  return candidates.sort((a, b) => rank(a) - rank(b) || a.length - b.length)[0] ?? null;
}

/** Yields the payload of each `data:` event in a server-sent event stream. */
export async function* sseData(body: ReadableStream<Uint8Array>, idleMs = IDLE_MS): AsyncGenerator<string> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  try {
    while (true) {
      let timer: NodeJS.Timeout | undefined;
      const idle = new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new ApiError('The server stopped responding.', 504)), idleMs);
      });
      const { done, value } = await Promise.race([reader.read(), idle]).finally(() => clearTimeout(timer));
      buffer += done ? decoder.decode() + '\n' : decoder.decode(value, { stream: true });
      const lines = buffer.split(/\r?\n/);
      buffer = lines.pop() ?? '';
      for (const line of lines) if (line.startsWith('data:')) yield line.slice(5).trim();
      if (done) return;
    }
  } finally {
    await reader.cancel().catch(() => {});
  }
}

async function attempt(endpoint: Endpoint, request: ChatRequest, budget: boolean, onStart: () => void): Promise<ChatResult> {
  const response = await endpoint.fetch(url(endpoint, '/chat/completions'), {
    method: 'POST',
    headers: headers(endpoint),
    signal: request.signal,
    body: JSON.stringify({
      model: request.model,
      messages: request.messages,
      stream: true,
      stream_options: { include_usage: true },
      max_completion_tokens: request.maxTokens,
      ...(request.tools?.length ? { tools: request.tools, tool_choice: 'auto' } : {}),
      ...effortFields(request, budget),
    }),
  });
  if (!response.ok) throw await toError(response);
  if (!response.body) throw new ApiError('The server sent an empty response.', 502);

  const calls: { id: string; name: string; args: string }[] = [];
  let finishReason = '';
  let usedTokens = 0;
  let spent: Spent | undefined;
  for await (const data of sseData(response.body)) {
    if (data === '[DONE]') break;
    if (!data) continue;
    let event: any;
    try {
      event = JSON.parse(data);
    } catch {
      throw new ApiError('The server sent a malformed stream.', 502);
    }
    if (event.error) throw new ApiError(event.error.message ?? 'The server reported an error.', Number(event.error.code) || 500);
    if (event.usage?.total_tokens) usedTokens = event.usage.total_tokens;
    // Servers that report while streaming send running totals, so the last one counts.
    if (event.usage?.prompt_tokens) spent = { input: event.usage.prompt_tokens, output: event.usage.completion_tokens ?? 0 };
    const choice = event.choices?.[0];
    if (!choice) continue;
    const delta = choice.delta ?? {};
    const field = delta.reasoning ? 'reasoning' : 'reasoning_content';
    if (delta[field]) {
      onStart();
      request.onReasoning?.(delta[field], field);
    }
    if (delta.content) {
      onStart();
      request.onText?.(delta.content);
    }
    for (const part of delta.tool_calls ?? []) {
      onStart();
      const call = (calls[part.index ?? 0] ??= { id: '', name: '', args: '' });
      if (part.id) call.id = part.id;
      if (part.function?.name) call.name = part.function.name;
      if (part.function?.arguments) call.args += part.function.arguments;
    }
    if (choice.finish_reason) finishReason = choice.finish_reason;
  }
  request.signal.throwIfAborted();
  if (!finishReason) throw new ApiError('The connection closed before the response finished.', 502);
  return {
    toolCalls: calls.filter((c) => c?.name).map((c) => ({ ...c, id: c.id || crypto.randomUUID() })),
    finishReason,
    usedTokens,
    spent,
  };
}

/** Streams one completion, retrying transient failures that happen before any output. */
export async function chat(endpoint: Endpoint, request: ChatRequest): Promise<ChatResult> {
  const key = modelKey(endpoint, request);
  if (request.toolsOptional && withoutTools.has(key)) request = { ...request, tools: undefined };
  let budget = !!THINKING_BUDGET[request.effort] && !withoutBudget.has(key);
  let rejected = false;
  for (let tries = 1; ; tries++) {
    let started = false;
    try {
      const result = await attempt(endpoint, request, budget, () => (started = true));
      // Only now is it clear that the budget was the problem, not something else in the request.
      if (rejected) withoutBudget.add(key);
      return result;
    } catch (error) {
      request.signal.throwIfAborted();
      const status = error instanceof ApiError ? error.status : 0;
      // Some SEA-LION models answer 500 instead, naming the field.
      if (budget && !started && (status === 400 || status === 422 || /thinking_token_budget|reasoning_effort/.test((error as Error).message))) {
        budget = false;
        rejected = true;
        tries--;
        continue;
      }
      if (request.toolsOptional && request.tools?.length && !started && (status === 400 || status === 422) && /tool/i.test((error as Error).message)) {
        withoutTools.add(key);
        request = { ...request, tools: undefined };
        tries--;
        continue;
      }
      const retryable = !(error instanceof ApiError) || RETRYABLE.has(status);
      if (started || !retryable || tries >= (request.attempts ?? MAX_ATTEMPTS)) {
        if (error instanceof ApiError) throw error;
        const cause = (error as { cause?: Error }).cause?.message;
        throw new ApiError(`Could not reach the API: ${cause ?? (error as Error).message}`, 0);
      }
      const requested = error instanceof ApiError ? error.retryAfter : undefined;
      const seconds = Math.min(requested ?? 2 ** (tries - 1), 120);
      request.onWait?.(seconds, status === 429 ? 'Rate limit reached' : 'Connection problem');
      await sleep(seconds * 1000, request.signal);
    }
  }
}
