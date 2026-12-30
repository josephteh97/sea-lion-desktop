import { createHash, randomUUID } from 'node:crypto';
import { mkdir, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';

export const hash = (data: string | Buffer) => createHash('sha256').update(data).digest('hex');

export const isMissing = (error: unknown) => (error as NodeJS.ErrnoException)?.code === 'ENOENT';

/** Writes through a temporary file so a crash never leaves a half-written file. */
export async function writeAtomic(file: string, data: string | Buffer): Promise<void> {
  await mkdir(path.dirname(file), { recursive: true });
  const temp = `${file}.${randomUUID().slice(0, 8)}.tmp`;
  try {
    await writeFile(temp, data, { mode: 0o600 });
    for (let tries = 0; ; tries++) {
      try {
        await rename(temp, file);
        return;
      } catch (error) {
        // Windows virus scanners and indexers can hold the target open briefly.
        const code = (error as NodeJS.ErrnoException).code;
        if (tries >= 5 || (code !== 'EPERM' && code !== 'EBUSY' && code !== 'EACCES')) throw error;
        await new Promise((resolve) => setTimeout(resolve, 20 * 2 ** tries));
      }
    }
  } catch (error) {
    await rm(temp, { force: true });
    throw error;
  }
}
