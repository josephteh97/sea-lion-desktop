import http from 'node:http';
import type { AddressInfo } from 'node:net';

export interface Reply {
  text?: string;
  reasoning?: string;
  tools?: { name: string; args: unknown }[];
  tokens?: number;
  status?: number;
  headers?: Record<string, string>;
  /** Keeps the connection open after sending the text. */
  hang?: boolean;
  /** Message sent with a failing status. */
  message?: string;
}

/** Twenty tokens written, the rest read. */
const usage = (total: number) => ({ prompt_tokens: total - 20, completion_tokens: 20, total_tokens: total });

export interface FakeApi {
  baseUrl: string;
  requests: any[];
  close(): void;
}

/** A small stand-in for the SEA-LION API that answers with scripted replies. */
export async function startFakeApi(
  script: Reply[] | ((body: any, index: number) => Reply), models: (string | { id: string; max_model_len: number })[] = ['aisingapore/Qwen-SEA-LION-v5-397B-A17B-Plus'],
  /** Answers requests for a conversation's name. */
  titles?: (body: any) => string,
): Promise<FakeApi> {
  const requests: any[] = [];
  const server = http.createServer(async (request, response) => {
    if (request.url === '/v1/models') {
      response.setHeader('Content-Type', 'application/json');
      return void response.end(JSON.stringify({ data: models.map((m) => (typeof m === 'string' ? { id: m } : m)) }));
    }
    let raw = '';
    for await (const chunk of request) raw += chunk;
    const body = JSON.parse(raw);
    const index = requests.push(body) - 1;
    const reply = /^You name conversations/.test(body.messages[0].content) && titles ? { text: titles(body) } : typeof script === 'function' ? script(body, index) : (script[index] ?? { text: 'done' });
    if (reply.status) {
      response.writeHead(reply.status, { 'Content-Type': 'application/json', ...reply.headers });
      return void response.end(JSON.stringify({ error: { message: reply.message ?? 'scripted failure' } }));
    }
    response.writeHead(200, { 'Content-Type': 'text/event-stream' });
    const send = (delta: unknown, finish_reason: string | null = null) =>
      response.write(`data: ${JSON.stringify({ choices: [{ index: 0, delta, finish_reason }] })}\n\n`);
    if (reply.reasoning) send({ reasoning_content: reply.reasoning });
    if (reply.text) send({ content: reply.text });
    if (reply.hang) return;
    reply.tools?.forEach((tool, i) => {
      const args = typeof tool.args === 'string' ? tool.args : JSON.stringify(tool.args);
      send({ tool_calls: [{ index: i, id: `call_${index}_${i}`, type: 'function', function: { name: tool.name, arguments: '' } }] });
      const middle = Math.floor(args.length / 2);
      send({ tool_calls: [{ index: i, function: { arguments: args.slice(0, middle) } }] });
      send({ tool_calls: [{ index: i, function: { arguments: args.slice(middle) } }] });
    });
    send({}, reply.tools ? 'tool_calls' : 'stop');
    response.write(`data: ${JSON.stringify({ choices: [], usage: usage(reply.tokens ?? 100) })}\n\n`);
    response.end('data: [DONE]\n\n');
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const close = () => {
    server.closeAllConnections();
    server.close();
  };
  return { close, baseUrl: `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`, requests };
}
