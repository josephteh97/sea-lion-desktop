import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { API_METHODS, type Api, type AppEvent, type RemoteStatus } from '../shared/types.ts';
import { writeAtomic } from './files.ts';

/** Generated pages may run their own inline code, and nothing else. */
export const ARTIFACT_CSP = [
  "default-src 'none'", "script-src 'unsafe-inline'", "style-src 'unsafe-inline'", 'img-src data: blob:', 'font-src data:', 'media-src data: blob:',
  "base-uri 'none'", "form-action 'none'", 'sandbox allow-scripts',
].join('; ');
/** CSP does not cover WebRTC, so remove it before any generated code runs. */
export const ARTIFACT_PRELUDE = `<!doctype html><script>
for (const name of ['RTCPeerConnection', 'webkitRTCPeerConnection', 'WebTransport']) delete window[name];
document.currentScript.remove();
</script>`;

export const appCsp = (frames: string) => [
  "default-src 'self'", "script-src 'self'", "style-src 'self' 'unsafe-inline'", "img-src 'self' data: blob:", "font-src 'self' data:",
  "connect-src 'self'", `frame-src ${frames}`, "object-src 'none'", "base-uri 'none'", "form-action 'none'", "frame-ancestors 'none'",
].join('; ');

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png',
  '.woff': 'font/woff', '.woff2': 'font/woff2', '.ttf': 'font/ttf', '.webmanifest': 'application/manifest+json',
};

/** Reads a file of the built interface, refusing paths that leave its folder. */
export async function readAsset(dir: string, pathname: string): Promise<{ body: Buffer; type: string } | null> {
  try {
    const file = path.join(dir, pathname === '/' ? 'index.html' : decodeURIComponent(pathname));
    if (!file.startsWith(dir + path.sep)) return null;
    return { body: await readFile(file), type: TYPES[path.extname(file)] ?? 'application/octet-stream' };
  } catch {
    return null;
  }
}

const sha = (text: string) => createHash('sha256').update(text).digest();
const MAX_BODY = 60_000_000;
/** Needed before sign-in, and they contain nothing private. */
const PUBLIC = new Set(['/login.html', '/login.js', '/manifest.webmanifest', '/icon.png']);

interface Options {
  api: Api;
  rendererDir: string;
  artifacts: Map<string, string>;
  tokenFile: string;
  subscribe(listener: (event: AppEvent) => void): () => void;
}

/** Serves the interface to browsers. Whoever signs in can do everything the app can, so every route is guarded. */
export class RemoteServer {
  private server?: http.Server;
  private token = '';
  private lan = false;
  private error?: string;

  constructor(private readonly options: Options) {}

  status(): RemoteStatus {
    const address = this.server?.address() as AddressInfo | null | undefined;
    const port = address?.port ?? 0;
    const hosts = this.lan
      ? Object.values(os.networkInterfaces()).flatMap((list) => list ?? []).filter((a) => a.family === 'IPv4' && !a.internal).map((a) => a.address)
      : ['localhost'];
    return { running: !!address, lan: this.lan, port, links: address ? hosts.map((h) => `http://${h}:${port}/login.html#${this.token}`) : [], error: this.error };
  }

  async start(host: string, port: number): Promise<void> {
    await this.stop();
    this.token = await this.loadToken();
    this.lan = !['127.0.0.1', 'localhost', '::1'].includes(host);
    const server = http.createServer((request, response) => {
      this.handle(request, response).catch((error) => {
        console.error('Request failed:', (error as Error).message);
        if (!response.headersSent) response.writeHead(500);
        response.end();
      });
    });
    this.error = undefined;
    try {
      await new Promise<void>((resolve, reject) => {
        server.once('error', reject);
        server.listen(port, host, resolve);
      });
    } catch (error) {
      this.error = (error as NodeJS.ErrnoException).code === 'EADDRINUSE' ? `Port ${port} is already in use.` : (error as Error).message;
      throw new Error(this.error);
    }
    this.server = server;
  }

  async stop(): Promise<void> {
    const { server } = this;
    this.server = undefined;
    if (!server) return;
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }

  private async loadToken(): Promise<string> {
    const saved = (await readFile(this.options.tokenFile, 'utf8').catch(() => '')).trim();
    if (/^[\w-]{43}$/.test(saved)) return saved;
    const token = randomBytes(32).toString('base64url');
    await writeAtomic(this.options.tokenFile, token);
    return token;
  }

  /** The cookie proves knowledge of the token without containing it. */
  private get cookie(): string {
    return sha(`cookie:${this.token}`).toString('base64url');
  }

  private signedIn(request: http.IncomingMessage): boolean {
    const value = /(?:^|;\s*)sealion=([\w-]+)/.exec(request.headers.cookie ?? '')?.[1] ?? '';
    return timingSafeEqual(sha(value), sha(this.cookie));
  }

  private async handle(request: http.IncomingMessage, response: http.ServerResponse): Promise<void> {
    const { pathname } = new URL(request.url ?? '/', 'http://localhost');
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.setHeader('Referrer-Policy', 'no-referrer');
    response.setHeader('Cache-Control', 'no-store');
    const json = (status: number, value: unknown, headers: http.OutgoingHttpHeaders = {}) => {
      response.writeHead(status, { 'Content-Type': 'application/json', ...headers });
      response.end(JSON.stringify(value));
    };

    if (request.method === 'POST') {
      // Browsers always send Origin with a cross-site POST, and scripts cannot forge it.
      const origin = request.headers.origin;
      const sameSite = !!origin && URL.canParse(origin) && new URL(origin).host === request.headers.host;
      if (!sameSite || !request.headers['content-type']?.startsWith('application/json')) return json(403, { error: 'Refused.' });
      if (pathname !== '/login' && !this.signedIn(request)) return json(401, { error: 'Sign in first.' });
      const chunks: Buffer[] = [];
      let size = 0;
      for await (const chunk of request) {
        chunks.push(chunk);
        if ((size += chunk.length) > (pathname === '/login' ? 1_000 : MAX_BODY)) return json(413, { error: 'Too large.' });
      }
      let body: any;
      try {
        body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      } catch {
        return json(400, { error: 'Not valid JSON.' });
      }
      if (pathname === '/login') {
        if (!timingSafeEqual(sha(String(body?.token ?? '')), sha(this.token))) {
          await new Promise((resolve) => setTimeout(resolve, 500));
          return json(401, { error: 'That access code is not correct.' });
        }
        const secure = request.headers['x-forwarded-proto'] === 'https' ? '; Secure' : '';
        return json(200, {}, { 'Set-Cookie': `sealion=${this.cookie}; HttpOnly; SameSite=Strict; Path=/; Max-Age=2592000${secure}` });
      }
      if (pathname !== '/api') return json(404, { error: 'Not found.' });
      const { method, args } = body ?? {};
      if (!API_METHODS.includes(method) || !Array.isArray(args)) return json(400, { error: 'Unknown method.' });
      try {
        const ok = await (this.options.api[method as keyof Api] as (...a: unknown[]) => Promise<unknown>)(...args);
        return json(200, { ok: ok ?? null });
      } catch (error) {
        return json(200, { error: error instanceof Error ? error.message : String(error) });
      }
    }

    if (request.method !== 'GET') return json(405, { error: 'Not allowed.' });
    if (!PUBLIC.has(pathname) && !this.signedIn(request)) {
      if (pathname !== '/') return json(401, { error: 'Sign in first.' });
      response.writeHead(302, { Location: '/login.html' });
      return void response.end();
    }
    if (pathname === '/events') return this.stream(request, response);
    const artifact = /^\/artifact\/([\w-]+)$/.exec(pathname);
    if (artifact) {
      const html = this.options.artifacts.get(artifact[1]);
      if (html === undefined) return json(404, { error: 'Not found.' });
      response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Content-Security-Policy': ARTIFACT_CSP });
      return void response.end(ARTIFACT_PRELUDE + html);
    }
    const asset = await readAsset(this.options.rendererDir, pathname);
    if (!asset) return json(404, { error: 'Not found.' });
    response.writeHead(200, {
      'Content-Type': asset.type, 'Content-Security-Policy': appCsp("'self'"),
      ...(pathname.startsWith('/assets/') ? { 'Cache-Control': 'private, max-age=31536000, immutable' } : {}),
    });
    response.end(asset.body);
  }

  private stream(request: http.IncomingMessage, response: http.ServerResponse): void {
    response.writeHead(200, { 'Content-Type': 'text/event-stream', 'X-Accel-Buffering': 'no' });
    response.write(': connected\n\n');
    const off = this.options.subscribe((event) => response.write(`data: ${JSON.stringify(event)}\n\n`));
    const beat = setInterval(() => response.write(': beat\n\n'), 25_000);
    request.on('close', () => {
      clearInterval(beat);
      off();
    });
  }
}
