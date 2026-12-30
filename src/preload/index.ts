import { contextBridge, ipcRenderer } from 'electron';
import type { AppEvent } from '../shared/types.ts';

contextBridge.exposeInMainWorld('bridge', {
  platform: process.platform,
  call: (method: string, args: unknown[]) => ipcRenderer.invoke('api', method, args),
  onEvent(listener: (event: AppEvent) => void) {
    const handler = (_: unknown, event: AppEvent) => listener(event);
    ipcRenderer.on('event', handler);
    return () => ipcRenderer.removeListener('event', handler);
  },
});
