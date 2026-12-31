// Drives the built app against a fake API. Run with `npm run test:e2e`.
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { _electron as electron } from 'playwright';
import { startFakeApi } from '../fake-api.ts';

const shots = path.resolve('test-results');
const temp = await mkdtemp(path.join(os.tmpdir(), 'sealion-e2e-'));
const project = path.join(temp, 'demo project');
await mkdir(project);
await mkdir(shots, { recursive: true });
await writeFile(path.join(project, 'greet.js'), "export const greet = () => 'hello';\n");

const PAGE = '<!doctype html><h1 id="t">static</h1><script>document.getElementById("t").textContent="script ran";fetch("https://example.com").then(()=>document.title="leaked",()=>document.title="blocked")</script>';
const api = await startFakeApi((body) => {
  const last = body.messages.at(-1);
  const text = JSON.stringify(last.content);
  if (last.role === 'tool') {
    return text.includes('1\\thttp') || text.includes('export const')
      ? { tools: [{ name: 'Edit', args: { path: 'greet.js', old_text: "'hello'", new_text: "'selamat pagi'" } }] }
      : { text: 'Done. `greet` now answers in Malay.' };
  }
  if (text.includes('Change the greeting')) return { reasoning: 'I should read the file.', text: 'Reading the file first.', tools: [{ name: 'Read', args: { path: 'greet.js' } }] };
  if (text.includes('page')) return { reasoning: 'A small page will do.', text: `Here is a page.\n\n\`\`\`html\n${PAGE}\n\`\`\`\n\n<img src=x onerror="window.pwned=1"><script>window.pwned=1</script>\n\n| Kota | Negara |\n|---|---|\n| Medan | Indonesia |` };
  if (text.includes('Plan a trip')) return { text: '1. Choose dates\n2. Book the ferry' };
  if (text.includes('Go ahead with the plan')) return { text: 'The ferry is booked.' };
  if (text.includes('Remember that')) return { tools: [{ name: 'Remember', args: { text: 'Lives in Medan' } }] };
  return { text: 'Halo! Ada yang bisa saya bantu?' };
}, undefined, (body) => {
  const text = body.messages[1].content;
  return text.includes('Make a page') ? 'City Table Page' : text.includes('telefon') ? 'Sapaan Telefon' : text.includes('trip') ? 'Island Trip Plan' : 'Other Topic';
});

const args = process.platform === 'linux' && process.env.CI ? ['--no-sandbox', '--disable-gpu'] : [];
const executablePath = process.env.SEALION_EXECUTABLE;
const launch = () => electron.launch({
  ...(executablePath ? { executablePath, args } : { args: ['.', ...args] }),
  env: { ...process.env, SEALION_DATA_DIR: path.join(temp, 'data') },
});
let current = '';
const step = async (name, work) => {
  const start = Date.now();
  current = name;
  await work();
  console.log(`ok   ${name} (${Date.now() - start} ms)`);
};

let app = await launch();
let page = await app.firstWindow();
page.setDefaultTimeout(15_000);
const errors = [];
const watch = () => page.on('console', (m) => m.type() === 'error' && errors.push(m.text())).on('pageerror', (e) => errors.push(String(e)));
watch();
// Pictures are for people to look at. A machine that cannot take them can still run every check.
const shot = (name, target = page) =>
  target.screenshot({ path: path.join(shots, `${name}.png`), timeout: 5_000 }).catch((error) => console.log(`no picture of ${name}: ${error.message.split('\n')[0]}`));
const box = () => page.getByRole('textbox', { name: 'Message' });

let failed = false;
try {
  await step('the interface has no access to Node', async () => {
    await page.getByRole('heading', { name: 'What can I help with?' }).waitFor();
    assert.deepEqual(await page.evaluate(() => [typeof window.require, typeof window.process, Object.keys(window.bridge).sort()]), ['undefined', 'undefined', ['call', 'onEvent', 'platform']]);
    await shot('1-welcome');
  });

  await step('settings connect and find the 397B model', async () => {
    await page.getByRole('button', { name: 'Add your key' }).click();
    await page.getByLabel('Endpoint', { exact: true }).fill(api.baseUrl);
    await page.getByLabel('API key', { exact: true }).fill('sk-e2e-secret');
    await page.getByRole('button', { name: 'Save and test' }).click();
    await page.getByText('Connected. Using aisingapore/Qwen-SEA-LION-v5-397B-A17B-Plus.').waitFor();
    await shot('2-settings');
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    const saved = await readFile(path.join(temp, 'data', 'settings.json'), 'utf8');
    assert(!saved.includes('sk-e2e-secret'), 'the key must not be stored in plain text');
  });

  await step('chat streams, attaches an image and renders safely', async () => {
    const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
    await page.locator('input[type=file]').setInputFiles({ name: 'dot.png', mimeType: 'image/png', buffer: png });
    await page.getByText('dot.png').waitFor();
    await box().fill('Make a page');
    await box().press('Enter');
    await page.getByText('Thought process').waitFor();
    await page.getByRole('cell', { name: 'Medan' }).waitFor();
    assert.equal(api.requests[0].messages.at(-1).content[0].type, 'image_url');
    assert.equal(await page.evaluate(() => window.pwned), undefined);
    await page.getByRole('button', { name: 'City Table Page', exact: true }).waitFor();
  });

  await step('previews run in isolation', async () => {
    await page.getByRole('button', { name: 'Preview' }).click();
    const frame = page.frameLocator('iframe[title=Preview]');
    await frame.getByText('script ran').waitFor();
    const inner = page.frames().find((f) => f.url().startsWith('sealion-artifact:'));
    await inner.waitForFunction(() => document.title !== '');
    assert.equal(await inner.title(), 'blocked');
    assert.deepEqual(await inner.evaluate(() => [typeof window.bridge, typeof window.RTCPeerConnection, document.compatMode]), ['undefined', 'undefined', 'CSS1Compat']);
    assert.equal(await inner.evaluate(() => { try { return typeof parent.document; } catch { return 'denied'; } }), 'denied');
    await shot('3-chat');
  });

  await step('chat has modes and effort, and a plan can be carried out', async () => {
    await page.getByRole('button', { name: 'New chat' }).click();
    assert.deepEqual(await page.getByLabel('Mode', { exact: true }).locator('option').allInnerTexts(), ['Plan', 'Manual', 'Auto']);
    await page.getByLabel('Mode', { exact: true }).selectOption('plan');
    await page.getByLabel('Effort', { exact: true }).selectOption('low');
    await page.waitForFunction(async () => (await window.bridge.call('getSettings', [])).ok.effort === 'low');
    await box().fill('Plan a trip');
    await box().press('Enter');
    const start = page.getByRole('button', { name: 'Start in Auto' });
    await start.waitFor();
    await page.getByRole('button', { name: 'Island Trip Plan', exact: true }).waitFor();
    await shot('3b-plan');
    await start.click();
    await page.getByText('The ferry is booked.').waitFor();
    assert.equal(await page.getByLabel('Mode', { exact: true }).inputValue(), 'auto');
    const sent = api.requests.filter((r) => /PLAN MODE/.test(r.messages[0].content));
    assert.deepEqual(sent.map((r) => [r.reasoning_effort, r.thinking_token_budget]), [['low', 2048]]);
    await box().press('Shift+Tab');
    await page.waitForFunction(() => document.querySelector('select[aria-label="Mode"]').value === 'plan');
  });

  await step('memories are saved, shown and edited', async () => {
    await page.getByRole('button', { name: 'New chat' }).click();
    assert.equal(await page.getByLabel('Mode', { exact: true }).inputValue(), 'ask', 'planning is for one chat');
    await box().fill('Remember that I live in Medan');
    await box().press('Enter');
    await page.getByText('Ada yang bisa saya bantu?').or(page.getByText('Done.')).first().waitFor();
    await page.getByRole('button', { name: 'Settings' }).click();
    const dialog = page.getByRole('dialog', { name: 'Settings' });
    const entry = dialog.getByLabel('Memory', { exact: true });
    assert.equal(await entry.inputValue(), 'Lives in Medan');
    await entry.fill('Lives in Jakarta');
    await entry.press('Enter');
    await dialog.getByLabel('New memory').fill('Prefers tabs');
    await dialog.getByLabel('New memory').press('Enter');
    await dialog.getByRole('button', { name: 'Delete memory: Prefers tabs' }).waitFor();
    await dialog.getByRole('button', { name: 'Delete memory: Lives in Jakarta' }).waitFor();
    await dialog.getByRole('heading', { name: 'Conversations and memory' }).scrollIntoViewIfNeeded();
    await shot('3c-memory');
    await dialog.getByRole('button', { name: 'Cancel' }).click();
  });

  await step('the agent edits a file only after approval', async () => {
    await app.evaluate(({ dialog }, folder) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [folder] });
    }, project);
    await page.getByRole('button', { name: 'Code', exact: true }).click();
    await page.getByRole('main').getByRole('button', { name: 'Open folder' }).click();
    await box().fill('Change the greeting in @gre');
    await page.getByRole('option', { name: 'greet.js' }).click();
    await box().press('End');
    await box().press('Enter');
    const approval = page.getByRole('region', { name: 'Approval needed' });
    await approval.waitFor();
    assert.match(await readFile(path.join(project, 'greet.js'), 'utf8'), /hello/);
    await shot('4-approval');
    await approval.getByRole('button', { name: 'Allow once' }).click();
    await page.getByText('now answers in Malay').waitFor();
    assert.match(await readFile(path.join(project, 'greet.js'), 'utf8'), /selamat pagi/);
  });

  await step('changes and files can be reviewed and edited', async () => {
    await page.getByRole('button', { name: 'Changes' }).click();
    await page.getByRole('complementary').getByText('modified').waitFor();
    await shot('5-changes');
    await page.getByRole('button', { name: 'Files', exact: true }).click();
    await page.getByRole('complementary').getByRole('button', { name: 'greet.js' }).click();
    const editor = page.locator('.cm-content');
    await editor.getByText('selamat pagi').waitFor();
    await editor.click();
    await page.keyboard.press('Control+End');
    await page.keyboard.type('// note');
    await page.keyboard.press('Control+s');
    await page.getByRole('button', { name: 'Saved' }).waitFor();
    assert.match(await readFile(path.join(project, 'greet.js'), 'utf8'), /\/\/ note$/);
  });

  await step('rewinding restores the file', async () => {
    await page.getByRole('article', { name: 'You' }).hover();
    await page.getByRole('button', { name: 'Rewind to here' }).click();
    await page.getByRole('button', { name: 'Restore files' }).click();
    await page.getByRole('heading', { name: 'What should we build?' }).waitFor();
    assert.equal(await readFile(path.join(project, 'greet.js'), 'utf8'), "export const greet = () => 'hello';\n");
    assert.match(await box().inputValue(), /Change the greeting/);
    await box().fill('');
  });

  await step('the terminal runs a real shell and shares output', async () => {
    await page.getByRole('button', { name: 'Terminal' }).last().click();
    await page.locator('.xterm-helper-textarea').waitFor({ state: 'attached' });
    const rows = page.locator('.xterm-rows');
    await page.waitForFunction(() => document.querySelector('.xterm-rows')?.textContent?.trim());
    await page.locator('.term-host').click();
    await page.keyboard.type('echo "sum-$((40+2))"');
    await page.keyboard.press('Enter');
    await rows.getByText('sum-42', { exact: false }).last().waitFor();
    assert.match(await rows.innerText(), /demo.project/);
    await shot('6-terminal');
    await page.getByRole('button', { name: 'Add to prompt' }).click();
    assert.match(await box().inputValue(), /sum-42/);
    await box().fill('');
  });

  await step('a phone-sized browser can take over a conversation', async () => {
    const { links } = (await page.evaluate(async () => (await window.bridge.call('setRemote', [true, false])).ok));
    // Electron doubles as the browser, so the test needs no other download.
    const id = await app.evaluate(({ BrowserWindow }, link) => {
      const phone = new BrowserWindow({ width: 390, height: 780, useContentSize: true, webPreferences: { partition: 'phone', sandbox: true } });
      void phone.loadURL(link);
      return phone.id;
    }, links[0]);
    assert(id);
    const phone = app.windows().find((w) => w !== page) ?? (await app.waitForEvent('window'));
    phone.setDefaultTimeout(15_000);
    await phone.getByRole('heading', { name: 'What can I help with?' }).waitFor();
    assert.equal(new URL(phone.url()).hash, '', 'the code must not stay in the address');
    assert.equal(await phone.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, 'the page must fit the screen');
    await phone.getByLabel('Mode', { exact: true }).selectOption('auto');
    await phone.getByLabel('Effort', { exact: true }).selectOption('medium');
    // The computer follows a change made on the phone.
    await page.waitForFunction(() => document.querySelector('#effort')?.value === 'medium');
    await phone.getByRole('textbox', { name: 'Message' }).fill('Halo dari telefon');
    await phone.getByRole('button', { name: 'Send' }).click();
    await phone.getByText('Ada yang bisa saya bantu?').waitFor();
    assert.equal(await phone.getByLabel('Mode', { exact: true }).inputValue(), 'auto');
    assert.equal(await phone.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, 'the controls must fit the screen');
    await shot('8-phone', phone);
    await phone.getByRole('button', { name: 'Open menu' }).click();
    await phone.getByRole('button', { name: 'City Table Page', exact: true }).click();
    await phone.getByRole('button', { name: 'Preview' }).click();
    await phone.frameLocator('iframe[title=Preview]').getByText('script ran').waitFor();
    await page.getByRole('button', { name: 'Chat', exact: true }).click();
    await page.getByRole('button', { name: 'Sapaan Telefon', exact: true }).waitFor();
    await app.evaluate(({ BrowserWindow }, phoneId) => BrowserWindow.fromId(phoneId)?.destroy(), id);
    await page.evaluate(() => window.bridge.call('setRemote', [false, false]));
    await assert.rejects(fetch(links[0]));
  });

  await step('new settings are kept, and search can be turned on', async () => {
    await page.getByRole('button', { name: 'Settings' }).click();
    const dialog = page.getByRole('dialog', { name: 'Settings' });
    await dialog.getByLabel('Provider').selectOption('tavily');
    await dialog.getByLabel('Search API key').fill('sk-search-secret');
    await dialog.getByLabel('Commands to run on events').fill('{"Stop":[{"command":"echo hi"}]}');
    await dialog.getByRole('heading', { name: 'Command sandbox' }).scrollIntoViewIfNeeded();
    if (process.platform === 'win32') await dialog.getByText('can change only the project folder').waitFor();
    await shot('9-settings-more');
    await dialog.getByRole('button', { name: 'Save', exact: true }).click();
    await dialog.waitFor({ state: 'detached' });
    const settings = await page.evaluate(async () => (await window.bridge.call('getSettings', [])).ok);
    assert.equal(settings.hasSearchKey, true);
    assert.deepEqual(settings.hooks, { Stop: [{ command: 'echo hi' }] });
    assert(!JSON.stringify(settings).includes('sk-search-secret'));
  });

  await step('closing a terminal stops what runs in it', async () => {
    const beat = path.join(temp, 'beat');
    await writeFile(path.join(project, 'beat.cjs'), `setInterval(() => require('fs').writeFileSync(${JSON.stringify(beat)}, String(Date.now())), 50)`);
    await page.locator('.term-host').click();
    await page.keyboard.type('node beat.cjs');
    await page.keyboard.press('Enter');
    const read = () => readFile(beat, 'utf8').catch(() => '');
    const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
    for (let i = 0; i < 100 && !(await read()); i++) await pause(100);
    assert(await read(), 'the program should have started');
    await page.getByRole('button', { name: 'Close terminal 1' }).click();
    await pause(2000);
    const before = await read();
    await pause(500);
    assert.equal(await read(), before, 'the program should have stopped');
  });

  await step('history and the key survive a restart', async () => {
    await box().fill('Halo');
    await box().press('Enter');
    await page.getByText('Ada yang bisa saya bantu?').waitFor();
    // Leave a terminal open, since quitting has to close it.
    await page.keyboard.press('Control+Backquote');
    await page.waitForFunction(() => document.querySelector('.xterm-rows')?.textContent?.trim());
    await app.close();
    app = await launch();
    page = await app.firstWindow();
    page.setDefaultTimeout(15_000);
    watch();
    await page.getByRole('button', { name: 'City Table Page', exact: true }).click();
    await page.getByRole('cell', { name: 'Medan' }).waitFor();
    // CI machines have no keyring, so there the key is kept in memory only.
    const { hasKey, keyStorage } = await page.evaluate(async () => (await window.bridge.call('getSettings', [])).ok);
    assert.equal(hasKey, keyStorage === 'os');
    await page.emulateMedia({ colorScheme: 'dark' });
    await shot('7-dark');
  });

  const unexpected = errors.filter((e) => !/example\.com|sealion-artifact|Refused to|violates the following/.test(e));
  assert.deepEqual(unexpected, [], 'the interface logged errors');
} catch (error) {
  failed = true;
  console.error('FAIL', error);
  console.error('console errors:', errors);
  if (process.env.GITHUB_ACTIONS) {
    const visible = await page.evaluate(() => document.body.innerText).catch(() => '(no page)');
    const report = `${error.message}\n--- on screen ---\n${visible.slice(0, 1500)}`;
    console.log(`::error title=End-to-end: ${current}::${report.replaceAll('%', '%25').replaceAll('\r', '').replaceAll('\n', '%0A')}`);
  }
  await shot('failure');
} finally {
  await app.close().catch(() => {});
  api.close();
  await rm(temp, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }).catch(() => {});
}
await stat(shots);
console.log(failed ? 'End-to-end test failed.' : 'End-to-end test passed.');
process.exit(failed ? 1 : 0);
