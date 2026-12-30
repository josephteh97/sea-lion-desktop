import { existsSync } from 'node:fs';
import path from 'node:path';

export function onPath(name: string): string | null {
  for (const dir of (process.env.PATH ?? '').split(path.delimiter)) {
    if (dir && path.isAbsolute(dir) && existsSync(path.join(dir, name))) return path.join(dir, name);
  }
  return null;
}

const windowsPowerShell = () =>
  path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');

export const agentShell = (): { file: string; name: string } => {
  if (process.platform === 'win32') {
    const pwsh = onPath('pwsh.exe');
    return pwsh ? { file: pwsh, name: 'PowerShell 7' } : { file: windowsPowerShell(), name: 'Windows PowerShell 5.1' };
  }
  return existsSync('/bin/bash') ? { file: '/bin/bash', name: 'bash' } : { file: '/bin/sh', name: 'sh' };
};
