// Builds an npm package of the terminal client from the compiled app. Install it with `npm install -g <file>`.
import { execFileSync } from 'node:child_process';
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const root = path.join(import.meta.dirname, '..');
const app = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8'));
const release = path.join(root, 'release');
const stage = path.join(release, 'cli');
rmSync(stage, { recursive: true, force: true });
mkdirSync(path.join(stage, 'bin'), { recursive: true });
cpSync(path.join(root, 'out/main'), path.join(stage, 'out/main'), { recursive: true, filter: (file) => path.basename(file) !== 'index.js' });
cpSync(path.join(root, 'out/renderer'), path.join(stage, 'out/renderer'), { recursive: true });
for (const file of ['LICENSE', 'README.md']) cpSync(path.join(root, file), path.join(stage, file));
writeFileSync(path.join(stage, 'bin/sealion.js'), "#!/usr/bin/env node\nimport '../out/main/cli.js';\n");
writeFileSync(path.join(stage, 'package.json'), `${JSON.stringify({
  name: 'sea-lion-cli', version: app.version, description: 'Terminal coding agent for SEA-LION', license: app.license, type: 'module',
  bin: { sealion: 'bin/sealion.js' }, engines: app.engines, dependencies: app.dependencies,
}, null, 2)}\n`);
const npm = process.env.npm_execpath;
execFileSync(npm ? process.execPath : 'npm', [...(npm ? [npm] : []), 'pack', '--pack-destination', release, '--silent'], { cwd: stage, stdio: 'inherit' });
rmSync(stage, { recursive: true, force: true });
