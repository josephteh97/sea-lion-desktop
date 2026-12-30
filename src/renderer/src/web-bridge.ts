import type { AppEvent } from '../../shared/types.ts';

/** Stands in for the Electron bridge when the interface is opened in a browser. */
export function webBridge(): Window['bridge'] {
  const signIn = () => location.replace('/login.html');
  const post = async (method: string, args: unknown[]) => {
    const response = await fetch('/api', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ method, args }) })
      .catch(() => null);
    if (!response) return { error: 'The computer running SEA-LION cannot be reached.' };
    if (response.status === 401) signIn();
    return response.json();
  };
  return {
    platform: 'web',
    async call(method, args) {
      if (method === 'pickFolder') return { ok: prompt('Full path of the project folder on the computer running SEA-LION:')?.trim() || null };
      if (method === 'openExternal') {
        const url = new URL(String(args[0]));
        if (/^https?:$/.test(url.protocol)) window.open(url, '_blank', 'noopener,noreferrer');
        return { ok: null };
      }
      const result = await post(method, args);
      if (method === 'exportSession' && typeof result.ok === 'string') {
        const link = document.createElement('a');
        const [, name, body] = /name=([^,]*),([\s\S]*)$/.exec(result.ok) ?? [];
        link.href = URL.createObjectURL(new Blob([decodeURIComponent(body)], { type: 'text/markdown' }));
        link.download = decodeURIComponent(name);
        link.click();
        return { ok: null };
      }
      return result;
    },
    onEvent(listener) {
      const source = new EventSource('/events');
      let dropped = false;
      source.onmessage = (message) => listener(JSON.parse(message.data) as AppEvent);
      source.onerror = () => (dropped = true);
      source.onopen = () => {
        // Phones drop the connection in the background, so catch up on what was missed.
        if (dropped) listener({ type: 'reload', sessionId: '*' });
        dropped = false;
      };
      return () => source.close();
    },
  };
}
