import type { Settings } from '../shared/types.ts';

type Fetch = typeof fetch;

async function readJson(response: Response, service: string): Promise<any> {
  const body = await response.text();
  if (!response.ok) throw new Error(`${service} answered ${response.status}: ${body.slice(0, 200)}`);
  try {
    return JSON.parse(body);
  } catch {
    throw new Error(`${service} did not answer with JSON.`);
  }
}

interface Hit {
  title: string;
  url: string;
  text: string;
}

export async function webSearch(settings: Settings, key: string, query: string, fetcher: Fetch, signal: AbortSignal): Promise<string> {
  const limit = AbortSignal.any([signal, AbortSignal.timeout(30_000)]);
  let hits: Hit[];
  switch (settings.searchProvider) {
    case 'tavily': {
      const response = await fetcher('https://api.tavily.com/search', {
        method: 'POST', signal: limit, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
        body: JSON.stringify({ query, max_results: 8 }),
      });
      hits = ((await readJson(response, 'Tavily')).results ?? []).map((r: any) => ({ title: r.title, url: r.url, text: r.content }));
      break;
    }
    case 'brave': {
      const response = await fetcher(`https://api.search.brave.com/res/v1/web/search?count=8&q=${encodeURIComponent(query)}`, {
        signal: limit, headers: { Accept: 'application/json', 'X-Subscription-Token': key },
      });
      hits = ((await readJson(response, 'Brave Search')).web?.results ?? []).map((r: any) => ({ title: r.title, url: r.url, text: r.description }));
      break;
    }
    case 'searxng': {
      const response = await fetcher(`${settings.searchUrl.replace(/\/+$/, '')}/search?format=json&q=${encodeURIComponent(query)}`, { signal: limit });
      hits = ((await readJson(response, 'SearXNG')).results ?? []).slice(0, 8).map((r: any) => ({ title: r.title, url: r.url, text: r.content }));
      break;
    }
    default:
      throw new Error('Web search is not set up.');
  }
  if (!hits.length) return 'No results.';
  const clean = (text: unknown) => String(text ?? '').replace(/<[^>]+>/g, '').slice(0, 800);
  return hits.map((h, i) => `${i + 1}. ${clean(h.title)}\n${h.url}\n${clean(h.text)}`).join('\n\n');
}

export async function transcribe(settings: Settings, key: string, audio: Buffer, type: string, fetcher: Fetch): Promise<string> {
  if (!settings.voiceUrl) throw new Error('Set up a transcription service in Settings first.');
  const form = new FormData();
  form.append('file', new Blob([new Uint8Array(audio)], { type }), `speech.${/ogg/.test(type) ? 'ogg' : /mp4/.test(type) ? 'mp4' : 'webm'}`);
  form.append('model', settings.voiceModel);
  const response = await fetcher(`${settings.voiceUrl.replace(/\/+$/, '')}/audio/transcriptions`, {
    method: 'POST', body: form, signal: AbortSignal.timeout(120_000), headers: key ? { Authorization: `Bearer ${key}` } : {},
  });
  return String((await readJson(response, 'The transcription service')).text ?? '').trim();
}
