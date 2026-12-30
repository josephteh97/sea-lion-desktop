import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import type { McpServerConfig, McpStatus } from '../shared/types.ts';
import { clip } from './agent/shell.ts';
import type { WireTool } from './llm.ts';

interface Connection {
  config: string;
  client?: Client;
  status: McpStatus;
  tools: Map<string, { name: string; wire: WireTool }>;
}

export const wireName = (server: string, tool: string) => `mcp__${server}__${tool}`.replace(/[^\w-]/g, '_').slice(0, 64);

export class McpManager {
  private connections = new Map<string, Connection>();

  constructor(private readonly onChange: (servers: McpStatus[]) => void) {}

  status(): McpStatus[] {
    return [...this.connections.values()].map((c) => c.status);
  }

  /** Starts, restarts and stops servers to match the configuration. */
  async sync(configs: McpServerConfig[]): Promise<void> {
    const wanted = new Map(configs.map((c) => [c.name, JSON.stringify(c)]));
    const closing: Promise<void>[] = [];
    for (const [name, connection] of this.connections) {
      if (wanted.get(name) === connection.config) continue;
      this.connections.delete(name);
      closing.push(connection.client?.close().catch(() => {}) ?? Promise.resolve());
    }
    await Promise.all(closing);
    const added = configs.filter((c) => !this.connections.has(c.name));
    const connecting = added.map((config) => this.connect(config));
    this.onChange(this.status());
    await Promise.all(connecting);
  }

  private async connect(config: McpServerConfig): Promise<void> {
    const status: McpStatus = { name: config.name, state: config.enabled ? 'connecting' : 'disabled', tools: [] };
    const connection: Connection = { config: JSON.stringify(config), status, tools: new Map() };
    this.connections.set(config.name, connection);
    if (!config.enabled) return;
    const client = new Client({ name: 'sea-lion-desktop', version: '0.1.0' });
    connection.client = client;
    try {
      const transport = config.url
        ? new StreamableHTTPClientTransport(new URL(config.url), { requestInit: { headers: config.headers } })
        : new StdioClientTransport({ command: config.command ?? '', args: config.args, env: { ...inheritedEnv(), ...config.env }, stderr: 'ignore' });
      await client.connect(transport, { timeout: 60_000 });
      const { tools } = await client.listTools();
      for (const tool of tools) {
        const name = wireName(config.name, tool.name);
        connection.tools.set(name, {
          name: tool.name,
          wire: { type: 'function', function: { name, description: (tool.description ?? tool.name).slice(0, 2000), parameters: tool.inputSchema } },
        });
      }
      Object.assign(status, { state: 'connected', tools: tools.map((t) => t.name) });
      client.onclose = () => {
        if (this.connections.get(config.name) !== connection) return;
        connection.tools.clear();
        Object.assign(status, { state: 'error', tools: [], error: 'The server disconnected.' });
        this.onChange(this.status());
      };
    } catch (error) {
      await client.close().catch(() => {});
      Object.assign(status, { state: 'error', error: (error as Error).message });
    }
    if (this.connections.get(config.name) === connection) this.onChange(this.status());
  }

  toolSchemas(): WireTool[] {
    return [...this.connections.values()].flatMap((c) => [...c.tools.values()].map((t) => t.wire));
  }

  find(name: string): { server: string; tool: string; call(args: unknown, signal: AbortSignal): Promise<string> } | null {
    for (const [server, { tools, client }] of this.connections) {
      const tool = tools.get(name);
      if (!tool || !client) continue;
      return {
        server,
        tool: tool.name,
        async call(args, signal) {
          const result = await client.callTool({ name: tool.name, arguments: args as Record<string, unknown> }, undefined, { signal, timeout: 300_000 });
          const text = (result.content as { type: string; text?: string }[] | undefined ?? [])
            .map((part) => (part.type === 'text' ? part.text : `[${part.type} content]`)).join('\n');
          if (result.isError) throw new Error(text || 'The tool reported an error.');
          return clip(text || '(no output)');
        },
      };
    }
    return null;
  }

  async close(): Promise<void> {
    await this.sync([]);
  }
}

const inheritedEnv = () => Object.fromEntries(Object.entries(process.env).filter((e): e is [string, string] => e[1] !== undefined));
