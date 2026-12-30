import { Check, ChevronRight, CircleAlert, Copy, Eye, Pencil, RotateCcw } from 'lucide-react';
import { memo, useRef, useState, type ComponentProps } from 'react';
import ReactMarkdown from 'react-markdown';
import rehypeHighlight from 'rehype-highlight';
import remarkGfm from 'remark-gfm';
import type { Message, ToolRun } from '../../../shared/types.ts';
import { api } from '../bridge.ts';
import { attempt, get, set, showPreview, useApp } from '../state.ts';
import { DiffView } from './Diff.tsx';
import { ReadAloudButton } from './Voice.tsx';

export function CopyButton({ text, label = 'Copy' }: { text: () => string; label?: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      className="icon" title={label} aria-label={copied ? 'Copied' : label}
      onClick={() => void attempt(navigator.clipboard.writeText(text()).then(() => {
        setCopied(true);
        setTimeout(() => setCopied(false), 1500);
      }))}
    >
      {copied ? <Check size={14} /> : <Copy size={14} />}
    </button>
  );
}

function CodeBlock({ children, node: _, ...props }: ComponentProps<'pre'> & { node?: unknown }) {
  const ref = useRef<HTMLPreElement>(null);
  const className = (children as { props?: { className?: string } } | undefined)?.props?.className ?? '';
  const language = /language-([\w+#-]+)/.exec(className)?.[1] ?? '';
  const text = () => ref.current?.textContent ?? '';
  return (
    <div className="code-block">
      <div className="code-head">
        <span>{language || 'text'}</span>
        {(language === 'html' || language === 'svg') && (
          <button className="link" onClick={() => void attempt(showPreview(text(), language))}><Eye size={14} /> Preview</button>
        )}
        <CopyButton text={text} label="Copy code" />
      </div>
      <pre ref={ref} {...props}>{children}</pre>
    </div>
  );
}

function Link({ href, children }: ComponentProps<'a'>) {
  const web = /^https?:\/\//i.test(href ?? '');
  return web
    ? <a href={href} title={href} onClick={(e) => { e.preventDefault(); void attempt(api.openExternal(href!)); }}>{children}</a>
    : <span title={href}>{children}</span>;
}

const COMPONENTS = { pre: CodeBlock, a: Link };
const REMARK = [remarkGfm];
const REHYPE = [[rehypeHighlight, { detect: false, aliases: { xml: ['svg'] } }]] as ComponentProps<typeof ReactMarkdown>['rehypePlugins'];

export const Markdown = memo(({ text }: { text: string }) => (
  <div className="prose"><ReactMarkdown remarkPlugins={REMARK} rehypePlugins={REHYPE} components={COMPONENTS}>{text}</ReactMarkdown></div>
));

function summary(tool: ToolRun): string {
  if (tool.path) return tool.path;
  try {
    const args = JSON.parse(tool.args || '{}');
    if (tool.name === 'Todo') return `${args.items?.length ?? 0} items`;
    return String(args.description ?? args.command ?? args.pattern ?? args.path ?? args.query ?? args.name ?? args.url ?? args.task ?? args.id ?? '');
  } catch {
    return '';
  }
}
function command(tool: ToolRun): string | null {
  try {
    return tool.name === 'Shell' ? JSON.parse(tool.args).command : null;
  } catch {
    return null;
  }
}
const STATUS: Record<ToolRun['status'], string> = {
  pending: 'Queued', approval: 'Needs approval', running: 'Running', done: 'Done', error: 'Failed', denied: 'Not run',
};

function ToolCard({ tool }: { tool: ToolRun }) {
  const [choice, setChoice] = useState<boolean | null>(null);
  const live = tool.status === 'running' && !!tool.output;
  const open = choice ?? (live || (!!tool.diff && tool.status === 'done'));
  const run = command(tool);
  const [, server, name] = /^mcp__(.+?)__(.+)$/.exec(tool.name) ?? [];
  return (
    <div className="tool" data-status={tool.status}>
      <button className="tool-head" aria-expanded={open} onClick={() => setChoice(!open)}>
        <ChevronRight size={14} className="chevron" />
        <strong>{name ?? tool.name}</strong>
        <span className="tool-summary">{server ?? summary(tool)}</span>
        <span className="tool-status">{STATUS[tool.status]}</span>
      </button>
      {open && (
        <div className="tool-body">
          {run && <pre className="command">{run}</pre>}
          {tool.name.startsWith('mcp__') && <pre className="command">{tool.args}</pre>}
          {tool.diff && <DiffView diff={tool.diff} />}
          {tool.output && !(tool.diff && tool.status === 'done') && <pre>{tool.output}</pre>}
        </div>
      )}
    </div>
  );
}

interface Props {
  message: Message;
  code: boolean;
  last: boolean;
  busy: boolean;
}

export const MessageView = memo(function MessageView({ message, code, last, busy }: Props) {
  const streaming = useApp((s) => last && s.run[s.session?.id ?? '']?.state === 'running');
  if (message.role === 'user') {
    return (
      <article className="message user" aria-label="You">
        {!!message.attachments?.length && (
          <div className="attachments">
            {message.attachments.map((a, i) => a.kind === 'image' ? <img key={i} src={a.data} alt={a.name} /> : <span key={i} className="chip">{a.name}</span>)}
          </div>
        )}
        {message.text && <div className="bubble">{message.text}</div>}
        <div className="actions">
          <CopyButton text={() => message.text} />
          <button className="icon" disabled={busy} title={code ? 'Rewind to here' : 'Edit'} aria-label={code ? 'Rewind to here' : 'Edit'} onClick={() => set({ rewindTo: message.id })}>
            {code ? <RotateCcw size={14} /> : <Pencil size={14} />}
          </button>
        </div>
      </article>
    );
  }
  const thinking = streaming && !message.text && !message.tools?.length;
  return (
    <article className="message assistant" aria-label="SEA-LION">
      {message.reasoning && (
        <details className="reasoning" key={String(thinking)} open={thinking}>
          <summary>{thinking ? 'Thinking' : 'Thought process'}</summary>
          <div>{message.reasoning}</div>
        </details>
      )}
      {message.text && <Markdown text={message.text} />}
      {message.tools?.map((tool) => <ToolCard key={tool.id} tool={tool} />)}
      {message.note && <p className="note">{message.note}</p>}
      {message.error && (
        <p className="error" role="alert">
          <CircleAlert size={15} /> <span>{message.error}</span>
          {/key|settings/i.test(message.error) && <button className="link" onClick={() => set({ dialog: 'settings' })}>Open Settings</button>}
        </p>
      )}
      {last && !busy && (
        <div className="actions">
          {message.text && <CopyButton text={() => message.text} />}
          {message.text && <ReadAloudButton text={message.text} />}
          <button className="icon" title="Try again" aria-label="Try again" onClick={() => {
            const { session } = get();
            if (!session) return;
            const index = session.messages.findLastIndex((m) => m.role === 'user');
            set({ session: { ...session, messages: session.messages.slice(0, index + 1) } });
            void attempt(api.regenerate(session.id));
          }}><RotateCcw size={14} /></button>
        </div>
      )}
    </article>
  );
});
