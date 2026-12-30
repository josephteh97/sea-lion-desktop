import { app, BrowserWindow, dialog, ipcMain, Menu, nativeTheme, net, protocol, safeStorage, session, shell } from 'electron';
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { API_METHODS, type Api, type Settings } from '../shared/types.ts';
import { createApi, webDesktop, type Services } from './api.ts';
import { createCore } from './core.ts';
import { writeAtomic } from './files.ts';
import { appCsp, ARTIFACT_CSP, ARTIFACT_PRELUDE, readAsset, RemoteServer } from './remote.ts';
import type { Vault } from './settings.ts';
import { Terminals } from './terminal.ts';

const DEV_URL = app.isPackaged ? undefined : process.env.ELECTRON_RENDERER_URL;
const APP_ORIGIN = DEV_URL ? new URL(DEV_URL).origin : 'app://bundle';
const RENDERER_DIR = path.join(import.meta.dirname, '../renderer');

// Lets tests, and people who want separate profiles, choose where data is kept.
if (process.env.SEALION_DATA_DIR) app.setPath('userData', path.resolve(process.env.SEALION_DATA_DIR));

protocol.registerSchemesAsPrivileged([
  { scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true } },
  { scheme: 'sealion-artifact', privileges: { standard: true, secure: true } },
]);

const isAppUrl = (url: string) => {
  try {
    const { protocol: scheme, host } = new URL(url);
    return `${scheme}//${host}` === APP_ORIGIN;
  } catch {
    return false;
  }
};

async function openExternal(url: string): Promise<void> {
  const { protocol: scheme } = new URL(url);
  if (scheme !== 'https:' && scheme !== 'http:') throw new Error('Only web links can be opened.');
  await shell.openExternal(url);
}

function serve(artifacts: Map<string, string>): void {
  const headers = { 'Content-Security-Policy': appCsp('sealion-artifact:'), 'X-Content-Type-Options': 'nosniff' };
  protocol.handle('app', async (request) => {
    const asset = await readAsset(RENDERER_DIR, new URL(request.url).pathname);
    if (!asset) return new Response('Not found', { status: 404 });
    return new Response(new Uint8Array(asset.body), { headers: { 'Content-Type': asset.type, ...headers } });
  });
  protocol.handle('sealion-artifact', (request) => {
    const html = artifacts.get(new URL(request.url).hostname);
    if (html === undefined) return new Response('Not found', { status: 404 });
    return new Response(ARTIFACT_PRELUDE + html, { headers: { 'Content-Type': 'text/html; charset=utf-8', 'Content-Security-Policy': ARTIFACT_CSP } });
  });
}

function createWindow(): BrowserWindow {
  const window = new BrowserWindow({
    width: 1280, height: 840, minWidth: 720, minHeight: 480, show: false, title: 'SEA-LION Desktop',
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#12181b' : '#f6f8f7',
    icon: path.join(import.meta.dirname, '../../build/icon.png'),
    webPreferences: {
      preload: path.join(import.meta.dirname, '../preload/index.cjs'),
      sandbox: true, contextIsolation: true, nodeIntegration: false, spellcheck: true,
    },
  });
  // Second barrier for previews: no direct peer-to-peer traffic from this window at all.
  window.webContents.setWebRTCIPHandlingPolicy('disable_non_proxied_udp');
  window.once('ready-to-show', () => window.show());
  window.webContents.setWindowOpenHandler(({ url }) => {
    openExternal(url).catch(() => {});
    return { action: 'deny' };
  });
  window.webContents.on('will-frame-navigate', (event) => {
    const allowed = event.isMainFrame ? isAppUrl(event.url) : event.url.startsWith('sealion-artifact://');
    if (!allowed) event.preventDefault();
  });
  window.webContents.on('context-menu', (_event, params) => {
    const items: Electron.MenuItemConstructorOptions[] = [];
    if (params.isEditable) items.push({ role: 'cut' }, { role: 'copy' }, { role: 'paste' }, { role: 'selectAll' });
    else if (params.selectionText.trim()) items.push({ role: 'copy' });
    if (items.length) Menu.buildFromTemplate(items).popup({ window });
  });
  void window.loadURL(DEV_URL ?? `${APP_ORIGIN}/index.html`);
  return window;
}

async function main(): Promise<void> {
  if (!app.requestSingleInstanceLock()) return app.quit();
  await app.whenReady();
  app.setAppUserModelId('org.sealion.desktop');
  // The menu bar is hidden, but its roles provide the standard editing and zoom shortcuts.
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    { role: 'editMenu' },
    { label: 'View', submenu: [
      { role: 'zoomIn' }, { role: 'zoomOut' }, { role: 'resetZoom' }, { role: 'togglefullscreen' },
      ...(app.isPackaged ? [] : [{ role: 'toggleDevTools' as const }]),
    ] },
  ]));
  session.defaultSession.setPermissionRequestHandler((_contents, permission, callback, details) => {
    const microphone = permission === 'media' && 'mediaTypes' in details && details.mediaTypes?.every((type) => type === 'audio');
    callback((permission === 'clipboard-sanitized-write' || !!microphone) && details.isMainFrame && isAppUrl(details.requestingUrl));
  });

  let window: BrowserWindow | undefined;
  const data = app.getPath('userData');
  // On Linux without a keyring, Electron falls back to a fixed password: treat that as no encryption.
  const vault: Vault = {
    kind: 'os',
    isEncryptionAvailable: () =>
      safeStorage.isEncryptionAvailable() && (process.platform !== 'linux' || safeStorage.getSelectedStorageBackend() !== 'basic_text'),
    encryptString: (text) => safeStorage.encryptString(text),
    decryptString: (bytes) => safeStorage.decryptString(bytes),
  };
  const core = await createCore({
    dataDir: data, vault,
    // Chromium's network stack honours the system proxy and certificates.
    fetch: ((url: string, init: RequestInit) => net.fetch(url, init)) as typeof fetch,
    sandboxHelper: app.isPackaged ? path.join(process.resourcesPath, 'sealion-sandbox.exe') : path.join(import.meta.dirname, '../../build/bin/sealion-sandbox.exe'),
  });
  const { settings } = core;
  core.subscribe((event) => {
    if (window && !window.isDestroyed()) window.webContents.send('event', event);
  });
  const applyTheme = (theme: Settings['theme']) => {
    nativeTheme.themeSource = theme;
  };
  applyTheme(settings.get().theme);
  const terminals = new Terminals(core.emit);
  const artifacts = new Map<string, string>();
  serve(artifacts);

  const remoteFile = path.join(data, 'remote.json');
  const services: Omit<Services, 'desktop' | 'artifactUrl'> = {
    core, terminals, artifacts,
    remote: () => ({ server: remote, save: (on, lan) => writeAtomic(remoteFile, JSON.stringify({ on, lan })) }),
  };
  const api = createApi({
    ...services,
    artifactUrl: (key) => `sealion-artifact://${key}/`,
    desktop: {
      applyTheme, openExternal,
      async pickFolder() {
        const result = await dialog.showOpenDialog(window!, { properties: ['openDirectory', 'createDirectory'] });
        return result.canceled ? null : result.filePaths[0];
      },
      async saveText(name, text) {
        const result = await dialog.showSaveDialog(window!, { defaultPath: name, filters: [{ name: 'Markdown', extensions: ['md'] }] });
        if (result.canceled || !result.filePath) return null;
        await writeFile(result.filePath, text);
        return result.filePath;
      },
    },
  });
  const remote: RemoteServer = new RemoteServer({
    api: createApi({ ...services, artifactUrl: (key) => `/artifact/${key}`, desktop: webDesktop(applyTheme) }),
    rendererDir: RENDERER_DIR, artifacts, tokenFile: path.join(data, 'remote-token'), subscribe: core.subscribe,
  });
  ipcMain.handle('api', async (event, method: keyof Api, args: unknown[]) => {
    const frame = event.senderFrame;
    if (!frame || frame !== event.sender.mainFrame || !isAppUrl(frame.url)) throw new Error('Refused.');
    if (!API_METHODS.includes(method)) throw new Error('Unknown method.');
    try {
      return { ok: await (api[method] as (...a: unknown[]) => Promise<unknown>)(...args) };
    } catch (error) {
      return { error: error instanceof Error ? error.message : String(error) };
    }
  });

  window = createWindow();
  core.start();
  const saved = JSON.parse(await readFile(remoteFile, 'utf8').catch(() => '{}'));
  if (saved.on) remote.start(saved.lan ? '0.0.0.0' : '127.0.0.1', 8722).catch(() => {});
  app.on('second-instance', () => {
    if (window?.isMinimized()) window.restore();
    window?.focus();
  });
  app.on('window-all-closed', () => app.quit());

  let cleaned = false;
  app.on('before-quit', (event) => {
    if (cleaned) return;
    event.preventDefault();
    cleaned = true;
    terminals.closeAll();
    const work = Promise.allSettled([core.close(), remote.stop()]);
    void Promise.race([work, new Promise((resolve) => setTimeout(resolve, 4000))]).then(() => app.quit());
  });
}

main().catch((error) => {
  console.error(error);
  app.exit(1);
});
