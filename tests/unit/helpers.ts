import { mkdtemp, realpath, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach } from 'vitest';
import { createCore, type Core } from '../../src/main/core.ts';
import type { Vault } from '../../src/main/settings.ts';
import type { Settings } from '../../src/shared/types.ts';
import { startFakeApi, type FakeApi } from '../fake-api.ts';

export type { Reply } from '../fake-api.ts';

const cleanups: (() => unknown)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});
export const onCleanup = (cleanup: () => unknown) => void cleanups.push(cleanup);

export async function tempDir(): Promise<string> {
  const dir = await realpath(await mkdtemp(path.join(os.tmpdir(), 'sealion-test-')));
  onCleanup(() => rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));
  return dir;
}

export async function fakeApi(...args: Parameters<typeof startFakeApi>): Promise<FakeApi> {
  const api = await startFakeApi(...args);
  onCleanup(api.close);
  return api;
}

export async function until(check: () => unknown, timeout = 15_000): Promise<void> {
  const end = Date.now() + timeout;
  while (!(await check())) {
    if (Date.now() > end) throw new Error('Timed out waiting for a condition.');
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

export const testVault = (available = true): Vault => ({
  kind: 'os',
  isEncryptionAvailable: () => available,
  encryptString: (text) => Buffer.from([...Buffer.from(text)].map((b) => b ^ 0x5a)),
  decryptString: (data) => Buffer.from([...data].map((b) => b ^ 0x5a)).toString(),
});

export const sandboxHelper = path.resolve('build/bin/sealion-sandbox.exe');

export async function testCore(settings: Partial<Settings> = {}): Promise<Core & { dataDir: string }> {
  const dataDir = await tempDir();
  const core = await createCore({ dataDir, vault: testVault(), fetch, sandboxHelper });
  // Naming sends requests of its own, which would mix with a test's scripted replies.
  await core.settings.save({ autoTitle: false, ...settings });
  onCleanup(() => core.close());
  return Object.assign(core, { dataDir });
}
