import { lookup as dnsLookup, type LookupAddress } from 'node:dns';
import http from 'node:http';
import https from 'node:https';
import { BlockList, isIP } from 'node:net';

const blocked = new BlockList();
for (const [address, prefix] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24],
  ['192.168.0.0', 16], ['198.18.0.0', 15], ['224.0.0.0', 4], ['240.0.0.0', 4],
] as const) blocked.addSubnet(address, prefix, 'ipv4');
const publicV6 = new BlockList();
publicV6.addSubnet('2000::', 3, 'ipv6');
const embeddedV4 = new BlockList();
// 6to4, Teredo and NAT64 can wrap a private IPv4 address.
for (const [address, prefix] of [['2002::', 16], ['2001::', 32]] as const) embeddedV4.addSubnet(address, prefix, 'ipv6');

export function isPublicAddress(address: string): boolean {
  if (isIP(address) === 4) return !blocked.check(address, 'ipv4');
  return isIP(address) === 6 && publicV6.check(address, 'ipv6') && !embeddedV4.check(address, 'ipv6');
}

const refusal = () => new Error('Refused: this address is on a private or local network.');

/** Checks the addresses that the socket will actually use, so DNS cannot change between check and use. */
const guardedLookup: typeof dnsLookup = ((host: string, options: any, callback: any) => {
  dnsLookup(host, { ...options, all: true }, (error, addresses) => {
    if (error) return callback(error);
    const list = addresses as unknown as LookupAddress[];
    if (!list.length || !list.every((a) => isPublicAddress(a.address))) return callback(refusal());
    if (options.all) callback(null, list);
    else callback(null, list[0].address, list[0].family);
  });
}) as any;

const MAX_BYTES = 2_000_000;

function get(url: URL, signal: AbortSignal): Promise<{ status: number; location?: string; type: string; body: Buffer }> {
  const host = url.hostname.replace(/^\[|\]$/g, '');
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return Promise.reject(new Error('Only http and https addresses can be fetched.'));
  if (isIP(host) && !isPublicAddress(host)) return Promise.reject(refusal());
  return new Promise((resolve, reject) => {
    const client = url.protocol === 'https:' ? https : http;
    const request = client.get(
      url,
      { lookup: guardedLookup, signal, headers: { 'User-Agent': 'Mozilla/5.0 (compatible; desktop-agent)', Accept: 'text/html,text/*,application/json' } },
      (response) => {
        const chunks: Buffer[] = [];
        let size = 0;
        const done = () => resolve({
          status: response.statusCode ?? 0, location: response.headers.location,
          type: response.headers['content-type'] ?? '', body: Buffer.concat(chunks),
        });
        response.on('data', (chunk: Buffer) => {
          chunks.push(chunk);
          if ((size += chunk.length) > MAX_BYTES) {
            done();
            request.destroy();
          }
        });
        response.on('end', done);
        response.on('error', reject);
      },
    );
    request.on('error', reject);
  });
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };

export function htmlToText(html: string): string {
  return html
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<(script|style|noscript|svg|head)\b[\s\S]*?<\/\1\s*>/gi, '')
    .replace(/<a\b[^>]*\bhref="(https?:[^"]+)"[^>]*>([\s\S]*?)<\/a>/gi, '$2 ($1)')
    .replace(/<h([1-6])\b[^>]*>/gi, (_, level) => `\n\n${'#'.repeat(Number(level))} `)
    .replace(/<li\b[^>]*>/gi, '\n- ')
    .replace(/<(br|\/p|\/div|\/tr|\/h[1-6]|\/section|\/pre)\b[^>]*>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&(#x?[\da-f]+|\w+);/gi, (whole, name: string) => {
      if (!name.startsWith('#')) return ENTITIES[name.toLowerCase()] ?? whole;
      const code = /^#x/i.test(name) ? parseInt(name.slice(2), 16) : Number(name.slice(1));
      return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole;
    })
    .replace(/[ \t]+/g, ' ')
    .replace(/ ?\n ?/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export async function fetchPage(address: string, signal: AbortSignal): Promise<string> {
  let url = new URL(address);
  const limit = AbortSignal.any([signal, AbortSignal.timeout(30_000)]);
  for (let hop = 0; hop <= 5; hop++) {
    const { status, location, type, body } = await get(url, limit);
    if (status >= 300 && status < 400 && location) {
      const next = new URL(location, url);
      // Permission was given for one site, so a redirect elsewhere needs its own request.
      if (next.hostname !== url.hostname) return `Redirected to another site: ${next.href}\nFetch that address if it is what you need.`;
      url = next;
      continue;
    }
    if (body.subarray(0, 8_192).includes(0)) throw new Error(`The address returned a binary file (${type || 'unknown type'}).`);
    const text = body.toString('utf8');
    return `HTTP ${status} ${url.href}\n\n${/html/i.test(type) ? htmlToText(text) : text}`;
  }
  throw new Error('Too many redirects.');
}
