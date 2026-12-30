import type { Api, AppEvent } from '../../shared/types.ts';
import { webBridge } from './web-bridge.ts';

declare global {
  interface Window {
    bridge: {
      platform: string;
      call(method: string, args: unknown[]): Promise<{ ok: unknown } | { error: string }>;
      onEvent(listener: (event: AppEvent) => void): () => void;
    };
  }
}

if (!window.bridge) window.bridge = webBridge();

export const api = new Proxy({} as Api, {
  get: (_, method: string) => async (...args: unknown[]) => {
    const result = await window.bridge.call(method, args);
    if ('error' in result) throw new Error(result.error);
    return result.ok;
  },
});
