import { ArrowDown, FileDiff, FolderOpen, FolderTree } from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { contextUsed, type Spent } from '../../../shared/types.ts';
import { api } from '../bridge.ts';
import { attempt, contextWindow, get, openProject, sendPrompt, set, setMode, useApp, type Panel } from '../state.ts';
import { ApprovalCard } from './Approval.tsx';
import { HooksBanner } from './Extensions.tsx';
import { Composer } from './Composer.tsx';
import { MessageView } from './Message.tsx';
import { Mark } from './Sidebar.tsx';

export function SessionView() {
  const session = useApp((s) => s.session);
  const view = useApp((s) => s.view);
  const hasKey = useApp((s) => s.settings?.hasKey);

  if (!session && view === 'code') return <CodeHome />;
  return (
    <section className="session">
      {session && <Header />}
      {session?.messages.length ? <Transcript key={session.id} /> : (
        <div className="home">
          <Mark size={44} />
          <h1>{session ? 'What should we build?' : 'What can I help with?'}</h1>
          {!hasKey && (
            <p>
              You need a SEA-LION API key to begin. <button className="link" onClick={() => set({ dialog: 'settings' })}>Add your key</button>
            </p>
          )}
          {hasKey && session && <p>Try <code>/init</code> to teach the agent about this project, or mention files with <code>@</code>.</p>}
        </div>
      )}
      {session?.project && <HooksBanner key={session.id} id={session.id} />}
      <Footer />
    </section>
  );
}

function CodeHome() {
  const sessions = useApp((s) => s.sessions);
  const recent = [...new Set(sessions.flatMap((s) => s.project ?? []))].slice(0, 6);
  return (
    <section className="session">
      <div className="home">
        <Mark size={44} />
        <h1>Open a project folder</h1>
        <p>The agent can read the folder you choose. It asks before changing files or running commands.</p>
        <button className="primary" onClick={() => void attempt(openProject())}><FolderOpen size={16} /> Open folder</button>
        {recent.length > 0 && (
          <div className="recent">
            <h2>Recent</h2>
            {recent.map((project) => <button key={project} onClick={() => void attempt(openProject(project))}>{project}</button>)}
          </div>
        )}
      </div>
    </section>
  );
}

/** A ring that fills as the conversation grows. Pointing at it, or tapping it, shows the numbers. */
function ContextMeter({ used, spent, window }: { used: number; spent?: Spent; window: number }) {
  const label = contextUsed(used, window);
  const percent = Math.min(100, (used / window) * 100);
  return (
    <button type="button" className="context" aria-label={label} aria-describedby="context-detail">
      <svg width="22" height="22" viewBox="0 0 22 22" aria-hidden="true">
        <circle cx="11" cy="11" r="8" />
        <circle className="used" cx="11" cy="11" r="8" pathLength="100" strokeDasharray={`${percent} 100`} transform="rotate(-90 11 11)" />
      </svg>
      <span className="context-card">
        <strong>{label}</strong>
        <span className="bar"><span style={{ width: `${percent}%` }} /></span>
        <span id="context-detail">About {used.toLocaleString()} of {window.toLocaleString()} tokens. Earlier messages are summarised at 75%.</span>
        {spent && (
          <span className="spent">
            <strong>Tokens used in total</strong>
            <span>Input (read by the model)</span> <b>{spent.input.toLocaleString()}</b>
            <span>Output (written by the model)</span> <b>{spent.output.toLocaleString()}</b>
          </span>
        )}
      </span>
    </button>
  );
}

function Header() {
  const session = useApp((s) => s.session)!;
  const panel = useApp((s) => s.panel);
  const window = useApp(contextWindow);
  const toggle = (next: Panel) => set({ panel: panel === next ? null : next });
  return (
    <header className="session-head">
      <div className="session-title">
        <strong>{session.title}</strong>
        {session.project && <span title={session.project}>{session.project}</span>}
      </div>
      <ContextMeter used={session.usedTokens} spent={session.spent} window={window} />
      {session.kind === 'code' && (
        <div className="toolbar">
          <button aria-pressed={panel === 'files'} onClick={() => toggle('files')}><FolderTree size={15} /> Files</button>
          <button aria-pressed={panel === 'changes'} onClick={() => toggle('changes')}><FileDiff size={15} /> Changes</button>
        </div>
      )}
    </header>
  );
}

function Transcript() {
  const session = useApp((s) => s.session)!;
  const run = useApp((s) => s.run[session.id]);
  const scroller = useRef<HTMLDivElement>(null);
  const pinned = useRef(true);
  const [away, setAway] = useState(false);
  const toEnd = () => scroller.current?.scrollTo({ top: scroller.current.scrollHeight });

  // Follow new text only while the reader is already at the end.
  useLayoutEffect(() => {
    if (pinned.current) toEnd();
  });
  useEffect(() => {
    const observer = new ResizeObserver(() => pinned.current && toEnd());
    if (scroller.current) observer.observe(scroller.current);
    return () => observer.disconnect();
  }, []);

  const busy = run && run.state !== 'idle';
  return (
    <div className="scroll-wrap">
      <div
        className="transcript" ref={scroller}
        onScroll={(e) => {
          const { scrollHeight, scrollTop, clientHeight } = e.currentTarget;
          pinned.current = scrollHeight - scrollTop - clientHeight < 60;
          setAway(!pinned.current);
        }}
      >
        <div className="column">
          {session.messages.map((message, index) => (
            <MessageView
              key={message.id} message={message} code={session.kind === 'code'}
              last={index === session.messages.length - 1} busy={!!busy}
            />
          ))}
          {run?.state === 'running' && <p className="working" role="status"><span className="dot" data-state="running" /> {run.detail ?? 'Working'}</p>}
        </div>
      </div>
      {away && <button className="to-end" onClick={() => { pinned.current = true; toEnd(); }} aria-label="Go to the latest message"><ArrowDown size={16} /></button>}
    </div>
  );
}

function Footer() {
  const session = useApp((s) => s.session);
  const approvals = useApp((s) => s.approvals);
  const waiting = approvals.find((a) => a.sessionId === session?.id);
  const todos = session?.todos ?? [];
  const open = todos.some((t) => t.status !== 'done');
  return (
    <div className="footer column">
      {open && (
        <details className="todos" open>
          <summary>Tasks, {todos.filter((t) => t.status === 'done').length} of {todos.length} done</summary>
          <ul>{todos.map((t, i) => <li key={i} data-status={t.status}>{t.text}</li>)}</ul>
        </details>
      )}
      <PlanBar />
      {waiting && <ApprovalCard key={waiting.id} approval={waiting} />}
      <Composer key={session?.id ?? 'new'} />
    </div>
  );
}

/** Offered under a finished plan, so that carrying it out takes one click. */
function PlanBar() {
  const session = useApp((s) => s.session);
  const state = useApp((s) => s.run[s.session?.id ?? '']?.state ?? 'idle');
  const last = session?.messages.at(-1);
  if (session?.mode !== 'plan' || state !== 'idle' || last?.role !== 'assistant' || !last.text || last.error || last.note) return null;
  const go = (mode: 'auto' | 'ask') => () => void attempt(setMode(mode).then(() => sendPrompt('Go ahead with the plan.', [])));
  return (
    <section className="plan-bar" aria-label="Carry out the plan">
      <span>Ready to carry out this plan?</span>
      <button className="primary" onClick={go('auto')}>Start in Auto</button>
      <button onClick={go('ask')}>Start in Manual</button>
    </section>
  );
}

export const stopCurrent = () => {
  const { session } = get();
  if (session) void attempt(api.stop(session.id));
};
