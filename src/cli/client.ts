import readline from 'node:readline';
import type { Readable, Writable } from 'node:stream';
import { canChat, contextUsed, EFFORT_NAMES, type AppEvent, type Approval, type AssistantMessage, type Effort, type Mode, type Session, type ToolRun } from '../shared/types.ts';
import { commandDir, listCommands } from '../main/agent/project.ts';
import type { Core } from '../main/core.ts';

/** Removes anything that could move the cursor, change the title or otherwise control the terminal. */
export function plain(text: string): string {
  return text
    .replace(/\r\n/g, '\n')
    .replace(/\x1b\][\s\S]*?(?:\x07|\x1b\\)|\x1b\[[0-?]*[ -/]*[@-~]|\x9b[0-?]*[ -/]*[@-~]/g, '')
    .replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/g, '');
}

/** What people type for each mode. */
const MODES: Record<string, Mode> = { plan: 'plan', manual: 'ask', edits: 'edits', auto: 'auto', full: 'full' };
export const MODE_LIST = Object.keys(MODES).join(', ');
const modeWord = (mode: Mode) => (mode === 'ask' ? 'manual' : mode);
export const EFFORTS = Object.keys(EFFORT_NAMES) as Effort[];

export function parseMode(word: string): Mode {
  const mode = MODES[word === 'ask' ? 'manual' : word];
  if (!mode) throw new Error(`There is no mode "${plain(word)}". Choose from ${MODE_LIST}.`);
  return mode;
}
export function parseEffort(word: string): Effort {
  const effort = EFFORTS.find((e) => e === word);
  if (!effort) throw new Error(`There is no effort "${plain(word)}". Choose from ${EFFORTS.join(', ')}.`);
  return effort;
}
const HELP = `Commands
  /plan        plan without changing anything
  /manual      ask before each edit and command
  /auto        edit files and run sandboxed commands, asking only for risky ones
  /mode [plan|manual|edits|auto|full]  show or change the mode
  /effort [off|low|medium|high]  show or change how long the model thinks
  /memory      show what is remembered (/memory add <text>, /memory forget <id>)
  /diff        show the files changed in this session
  /rewind      undo the last message and the file edits after it
  /compact     summarise earlier messages to free up space
  /clear       start a new session
  /resume      list and reopen earlier sessions in this folder
  /model       choose a model with the arrow keys and Enter (or /model <name>)
  /init        write SEALION.md for this project
  /exit        leave
Mention files with @path. End a line with \\ to continue on the next. Ctrl+C stops the agent.`;

export interface Terminal {
  input: Readable;
  output: Writable;
  color: boolean;
  /** Whether the input is a real terminal with line editing. */
  tty: boolean;
}

/** The interactive terminal client. */
export class Client {
  private session: Session;
  private shown = new Map<string, { text: number; reasoning: number; tools: Set<string> }>();
  private lines: string[] = [];
  private waiting?: { resolve(line: string | null): void };
  private closed = false;
  private atLineStart = true;
  private idle?: () => void;
  private reader?: readline.Interface;

  constructor(private readonly core: Core, private readonly terminal: Terminal, private readonly root: string, session?: Session, mode: Mode = 'ask') {
    this.session = session ?? this.fresh(mode);
  }

  private fresh(mode: Mode): Session {
    const session = this.core.store.create('code', this.root);
    session.mode = mode;
    return session;
  }

  // ---- Output ----

  private style = (code: number, text: string) => (this.terminal.color ? `\x1b[${code}m${text}\x1b[0m` : text);
  private dim = (text: string) => this.style(2, text);

  private write(text: string): void {
    if (!text) return;
    this.terminal.output.write(text);
    this.atLineStart = text.endsWith('\n');
  }
  private line(text = ''): void {
    this.write(`${this.atLineStart ? '' : '\n'}${text}\n`);
  }

  private diff(text: string): void {
    let inHunk = false;
    for (const line of plain(text).split('\n')) {
      if (line.startsWith('@@')) inHunk = true;
      else if (!inHunk) continue;
      this.line(line.startsWith('+') ? this.style(32, line) : line.startsWith('-') ? this.style(31, line) : this.dim(line));
    }
  }

  onEvent = (event: AppEvent): void => {
    if (!('sessionId' in event) && event.type !== 'approval') return;
    if (event.type === 'approval') {
      if (event.approval.sessionId === this.session.id) void this.approve(event.approval);
    } else if (event.sessionId !== this.session.id) return;
    else if (event.type === 'message' && event.message.role === 'assistant') this.show(event.message);
    else if (event.type === 'state') {
      if (event.detail) this.line(this.dim(event.detail));
      if (event.state === 'idle') this.idle?.();
    }
  };

  private show(message: AssistantMessage): void {
    let seen = this.shown.get(message.id);
    if (!seen) this.shown.set(message.id, (seen = { text: 0, reasoning: 0, tools: new Set() }));
    const reasoning = message.reasoning ?? '';
    if (reasoning.length > seen.reasoning) {
      this.write(this.dim(plain(reasoning.slice(seen.reasoning))));
      seen.reasoning = reasoning.length;
    }
    if (message.text.length > seen.text) {
      if (!seen.text && seen.reasoning) this.line('\n');
      this.write(plain(message.text.slice(seen.text)));
      seen.text = message.text.length;
    }
    for (const tool of message.tools ?? []) this.showTool(tool, seen.tools);
    for (const extra of [message.note, message.error]) {
      if (!extra || seen.tools.has(extra)) continue;
      seen.tools.add(extra);
      this.line(extra === message.error ? this.style(31, plain(extra)) : this.dim(plain(extra)));
    }
  }

  private showTool(tool: ToolRun, seen: Set<string>): void {
    if (['pending', 'approval'].includes(tool.status)) return;
    if (!seen.has(tool.id)) {
      seen.add(tool.id);
      this.line(`${this.style(36, '●')} ${tool.name} ${this.dim(plain(summary(tool)))}`);
    }
    const end = `${tool.id}:end`;
    if (tool.status === 'running' || seen.has(end)) return;
    seen.add(end);
    if (tool.diff && tool.status === 'done') return this.diff(tool.diff);
    const output = plain(tool.output ?? '').trimEnd().split('\n');
    const limit = tool.name === 'Shell' ? 15 : tool.status === 'done' ? 1 : 5;
    for (const line of output.slice(0, limit)) this.line(this.dim(`  ${line.slice(0, 200)}`));
    if (output.length > limit) this.line(this.dim(`  … ${output.length - limit} more lines`));
  }

  // ---- Input ----

  /** Asks for a line. Null means the input has ended or the question was interrupted. */
  private ask(prompt: string): Promise<string | null> {
    const queued = this.lines.shift();
    if (queued !== undefined) return Promise.resolve(queued);
    if (this.closed) return Promise.resolve(null);
    if (!this.atLineStart) this.line();
    this.reader?.setPrompt(prompt);
    if (this.reader) this.reader.prompt();
    return new Promise((resolve) => (this.waiting = { resolve }));
  }

  private answer(line: string | null): void {
    const { waiting } = this;
    this.waiting = undefined;
    this.atLineStart = true;
    if (waiting) waiting.resolve(line);
    else if (line !== null) this.lines.push(line);
  }

  /** Lets the user move through a list with the arrow keys. Undefined means nothing was chosen. */
  private pick(title: string, items: string[], start: number): Promise<number | undefined> {
    const { input, output } = this.terminal;
    const { columns = 80, rows = 24 } = output as Partial<NodeJS.WriteStream>;
    // Longer lists scroll, because lines that have left the screen cannot be redrawn.
    const height = Math.max(1, Math.min(items.length, rows - 3));
    let at = Math.max(0, start);
    let top = 0;
    const draw = () => {
      top = Math.min(Math.max(top, at - height + 1), at);
      for (let i = top; i < top + height; i++) {
        const text = `${i === at ? '›' : ' '} ${items[i]}`.slice(0, columns - 1);
        this.write(`\x1b[2K${i === at ? this.style(36, text) : text}\n`);
      }
    };
    this.line(this.dim(title));
    draw();
    // Readline would put the same keys into the message being typed.
    const editing = input.listeners('keypress') as ((...args: unknown[]) => void)[];
    input.removeAllListeners('keypress');
    return new Promise((resolve) => {
      const finish = (choice?: number) => {
        input.removeListener('keypress', press);
        for (const listener of editing) input.on('keypress', listener);
        this.waiting = undefined;
        this.write(`\x1b[${height + 1}A\x1b[J`);
        resolve(choice);
      };
      const press = (_: string | undefined, key: readline.Key) => {
        const step = key.name === 'down' ? 1 : key.name === 'up' ? -1 : 0;
        if (step) {
          at = (at + step + items.length) % items.length;
          this.write(`\x1b[${height}A`);
          draw();
        } else if (key.name === 'return' || key.name === 'enter') finish(at);
        else if (key.name === 'escape' || (key.ctrl && (key.name === 'c' || key.name === 'd'))) finish();
      };
      input.on('keypress', press);
      // The input may end while the list is open.
      this.waiting = { resolve: () => finish() };
    });
  }

  private async approve(approval: Approval): Promise<void> {
    // Anything typed earlier was not an answer to this question.
    this.lines.length = 0;
    this.line(this.style(33, `\n${plain(approval.title)}`));
    if (approval.reason) this.line(this.style(33, plain(approval.reason)));
    if (approval.diff) this.diff(approval.diff);
    else this.line(plain(approval.detail));
    const reply = (await this.ask(`Allow? [y]es${approval.sessionLabel ? ' / [a]lways this session' : ''} / [n]o, or say what to do instead: `))?.trim() ?? '';
    const word = reply.toLowerCase();
    const { runner } = this.core;
    if (word === 'y' || word === 'yes') runner.respond(approval.id, { action: 'once' });
    else if (approval.sessionLabel && (word === 'a' || word === 'always')) runner.respond(approval.id, { action: 'session' });
    else runner.respond(approval.id, { action: 'deny', feedback: ['', 'n', 'no'].includes(word) ? undefined : reply });
  }

  /** Ctrl+C: stops the agent if it is working, and otherwise leaves. */
  interrupt(): void {
    if (this.core.runner.state(this.session.id).state !== 'idle') {
      this.core.runner.stop(this.session.id);
      this.line(this.dim('Stopped'));
      if (this.waiting) this.answer(null);
    } else this.reader?.close();
  }

  private async send(text: string): Promise<void> {
    const done = new Promise<void>((resolve) => (this.idle = resolve));
    const before = this.session.spent ?? { input: 0, output: 0 };
    try {
      await this.core.runner.send(this.session.id, text, []);
      await done;
      const model = await this.core.runner.model();
      this.line(this.dim(`${contextUsed(this.session.usedTokens, await this.core.runner.window(model))} · ${plain(model.split('/').pop()!)}`));
      const { spent } = this.session;
      const count = (n: number) => n.toLocaleString('en');
      if (spent) this.line(this.dim(`Tokens: ${count(spent.input - before.input)} input, ${count(spent.output - before.output)} output. This session: ${count(spent.input)} input, ${count(spent.output)} output`));
    } catch (error) {
      this.line(this.style(31, plain((error as Error).message)));
    } finally {
      this.idle = undefined;
    }
    this.line();
  }

  async run(): Promise<void> {
    const off = this.core.subscribe(this.onEvent);
    this.reader = readline.createInterface({ input: this.terminal.input, output: this.terminal.output, terminal: this.terminal.tty, historySize: 200 });
    this.reader.on('line', (line) => this.answer(line));
    this.reader.on('SIGINT', () => this.interrupt());
    this.reader.on('close', () => {
      this.closed = true;
      this.core.runner.stop(this.session.id);
      this.answer(null);
    });
    this.line(`${this.style(1, 'SEA-LION')} v${__APP_VERSION__} in ${plain(this.root)}`);
    this.line(this.dim('/help for commands, Ctrl+C to stop, /exit to leave'));
    const { sandbox } = this.core;
    const contained = await sandbox.status();
    if (this.core.settings.get().sandbox && contained.kind === 'none') this.line(this.style(33, `No sandbox: ${contained.detail} You will be asked before every command.`));
    await this.offerHooks();
    while (!this.closed) {
      let text = '';
      for (;;) {
        const line = await this.ask(text ? '… ' : `${this.session.mode === 'ask' ? '' : `${modeWord(this.session.mode)} `}> `);
        if (line === null) break;
        text += line;
        if (!text.endsWith('\\')) break;
        text = `${text.slice(0, -1)}\n`;
      }
      if (this.closed && !text.trim()) break;
      if (!text.trim()) continue;
      if (!(await this.command(text.trim()))) await this.send(text);
      else if (this.closed) break;
    }
    off();
    await this.core.store.flush(this.session.id);
  }

  private async offerHooks(): Promise<void> {
    const project = await this.core.trust.read(this.root);
    if (project.trusted) return;
    if (project.error) return this.line(this.style(33, `.sealion/hooks.json is not valid: ${plain(project.error)}`));
    this.line(this.style(33, 'This project wants to run these commands automatically:'));
    for (const hook of project.hooks) this.line(`  ${hook.event}: ${plain(hook.command)}`);
    const reply = await this.ask('Trust them? [y]es / [n]o: ');
    if (/^y(es)?$/i.test(reply?.trim() ?? '')) await this.core.trust.trust(this.root, project.version);
  }

  /** Runs a built-in command. Returns false if the text should go to the agent. */
  private async command(text: string): Promise<boolean> {
    const [name, ...rest] = text.split(/\s+/);
    const argument = rest.join(' ');
    const { store, runner, settings } = this.core;
    switch (name) {
      case '/help': {
        this.line(HELP);
        for (const c of await listCommands([commandDir(this.root), ...this.core.plugins.commandDirs()])) this.line(`  /${c.name}  ${plain(c.description)}`);
        return true;
      }
      case '/exit':
      case '/quit':
        this.reader?.close();
        return true;
      case '/clear':
        this.session = this.fresh(this.session.mode === 'full' ? 'ask' : this.session.mode);
        this.line(this.dim('New session'));
        return true;
      case '/effort':
        try {
          if (argument) await settings.save({ effort: parseEffort(argument) });
          this.line(`Effort: ${settings.get().effort}. Choose from ${EFFORTS.join(', ')}.`);
        } catch (error) {
          this.line((error as Error).message);
        }
        return true;
      case '/memory': {
        const { memory } = this.core;
        const detail = rest.slice(1).join(' ');
        try {
          if (rest[0] === 'add') await memory.save(detail);
          else if (rest[0] === 'forget') await memory.remove(detail);
        } catch (error) {
          this.line(plain((error as Error).message));
          return true;
        }
        const entries = memory.for(this.root);
        if (!settings.get().memory) this.line('Memory is turned off.');
        if (!entries.length) this.line('Nothing is remembered yet.');
        for (const entry of entries) this.line(`${plain(entry.id)}  ${plain(entry.text)}${entry.project ? this.dim(' (this project)') : ''}`);
        return true;
      }
      case '/plan':
      case '/manual':
      case '/auto':
      case '/mode': {
        const word = name === '/mode' ? argument : name.slice(1);
        if (!word) this.line(`Mode: ${modeWord(this.session.mode)}. Choose from ${MODE_LIST}.`);
        else {
          let mode: Mode;
          try {
            mode = parseMode(word);
          } catch (error) {
            this.line((error as Error).message);
            return true;
          }
          if (mode === 'full') {
            const reply = await this.ask('The agent will edit files and run commands without asking. Type yes to confirm: ');
            if (reply?.trim().toLowerCase() !== 'yes') return true;
          }
          this.session.mode = mode;
          store.touch(this.session);
        }
        return true;
      }
      case '/diff': {
        const changes = await runner.changes(this.session.id);
        if (!changes.length) this.line('No files changed yet.');
        for (const change of changes) {
          this.line(this.style(1, `${plain(change.path)} (${change.status})`));
          this.diff(change.diff);
        }
        return true;
      }
      case '/rewind': {
        const last = this.session.messages.findLast((m) => m.role === 'user');
        if (!last) return true;
        const { files, ranCommands } = await runner.previewRewind(this.session.id, last.id);
        if (files.length) this.line(`Files to restore: ${files.map(plain).join(', ')}`);
        if (ranCommands) this.line('Commands also ran. Their effects stay.');
        if (/^y(es)?$/i.test((await this.ask('Rewind the last message? [y]es / [n]o: '))?.trim() ?? '')) {
          await runner.rewind(this.session.id, last.id, true);
          this.line(this.dim('Rewound'));
        }
        return true;
      }
      case '/compact':
        if (this.session.messages.length > 1) await runner.compact(this.session.id);
        this.line(this.dim('Summarised'));
        return true;
      case '/resume': {
        const past = store.list().filter((s) => s.project === this.root && s.id !== this.session.id).slice(0, 15);
        if (!past.length) return this.line('There are no earlier sessions in this folder.'), true;
        past.forEach((s, i) => this.line(`${String(i + 1).padStart(3)}  ${new Date(s.updatedAt).toLocaleString()}  ${plain(s.title)}`));
        const choice = past[Number(await this.ask('Number to open: ')) - 1];
        if (choice) this.open(store.get(choice.id));
        return true;
      }
      case '/model':
        try {
          const models = (await runner.models()).map((m) => m.id).filter(canChat);
          const current = await runner.model();
          if (!argument && this.terminal.tty && models.length) {
            const names = models.map((m) => `${plain(m).replace(/\s+/g, ' ')}${m === current ? ' (current)' : ''}`);
            const chosen = await this.pick('Choose a model: up and down to move, Enter to select, Esc to cancel', names, models.indexOf(current));
            if (chosen !== undefined && models[chosen] !== current) await settings.save({ model: models[chosen] });
          } else if (argument) {
            const choice = argument === 'auto' ? argument : (models[Number(argument) - 1] ?? models.find((m) => m === argument || m.split('/').pop() === argument));
            if (!choice) throw new Error(`There is no model "${argument}".`);
            await settings.save({ model: choice });
          } else models.forEach((m, i) => this.line(`${String(i + 1).padStart(3)}  ${plain(m)}${m === current ? ' (current)' : ''}`));
          this.line(`Model: ${plain(await runner.model())}`);
        } catch (error) {
          this.line(plain((error as Error).message));
        }
        return true;
      default:
        return false;
    }
  }

  private open(session: Session): void {
    this.session = session;
    this.line(this.style(1, plain(session.title)));
    for (const message of session.messages.slice(-4)) {
      if (message.role === 'user') this.line(this.dim(`> ${plain(message.text)}`));
      else this.show(message);
    }
  }
}

function summary(tool: ToolRun): string {
  if (tool.path) return tool.path;
  try {
    const args = JSON.parse(tool.args || '{}');
    return String(args.command ?? args.pattern ?? args.path ?? args.url ?? args.query ?? args.task ?? args.name ?? args.id ?? '').split('\n')[0].slice(0, 160);
  } catch {
    return '';
  }
}

/** Runs one prompt without interaction. Anything that would need approval is refused. */
export async function runOnce(core: Core, root: string, prompt: string, mode: Mode, output: Writable, session?: Session): Promise<number> {
  core.runner.names = false;
  const target = session ?? core.store.create('code', root);
  target.mode = mode;
  const done = new Promise<void>((resolve) => {
    core.subscribe((event) => {
      if (event.type === 'approval' && event.approval.sessionId === target.id) {
        setImmediate(() => core.runner.respond(event.approval.id, {
          action: 'deny', feedback: 'Nobody is available to approve this in scripted use. Continue without it, or explain what is needed.',
        }));
      }
      if (event.type === 'state' && event.sessionId === target.id && event.state === 'idle') resolve();
    });
  });
  await core.runner.send(target.id, prompt, []);
  await done;
  const last = target.messages.findLast((m) => m.role === 'assistant');
  if (last?.text) output.write(`${plain(last.text).trimEnd()}\n`);
  if (last?.error) console.error(plain(last.error));
  return last && !last.error && !last.note ? 0 : 1;
}

