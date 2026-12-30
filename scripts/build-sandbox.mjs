// Compiles the Windows sandbox helper with the C# compiler included in Windows.
import { execFileSync } from 'node:child_process';
import { mkdirSync, statSync } from 'node:fs';
import path from 'node:path';

if (process.platform !== 'win32') process.exit(0);
const root = path.join(import.meta.dirname, '..');
const source = path.join(root, 'src/sandbox-windows/Program.cs');
const target = path.join(root, 'build/bin/sealion-sandbox.exe');
const age = (file) => statSync(file, { throwIfNoEntry: false })?.mtimeMs ?? 0;
if (age(target) > age(source)) process.exit(0);
mkdirSync(path.dirname(target), { recursive: true });
const compiler = path.join(process.env.SystemRoot ?? 'C:\\Windows', 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe');
execFileSync(compiler, ['/nologo', '/optimize', '/platform:x64', '/target:exe', '/warnaserror', `/out:${target}`, source], { stdio: 'inherit' });
console.log('Built build/bin/sealion-sandbox.exe');
