import { useState } from 'react';
import type { Approval, Decision } from '../../../shared/types.ts';
import { api } from '../bridge.ts';
import { attempt } from '../state.ts';
import { DiffView } from './Diff.tsx';

export function ApprovalCard({ approval }: { approval: Approval }) {
  const [feedback, setFeedback] = useState('');
  const answer = (decision: Decision) => void attempt(api.respond(approval.id, decision));
  return (
    <section className="approval" aria-label="Approval needed">
      <h2>{approval.title}</h2>
      {approval.reason && <p className="warning">{approval.reason}</p>}
      {approval.diff ? <DiffView diff={approval.diff} /> : <pre>{approval.detail}</pre>}
      <div className="approval-actions">
        <button className="primary" onClick={() => answer({ action: 'once' })}>Allow once</button>
        {approval.sessionLabel && <button onClick={() => answer({ action: 'session' })}>{approval.sessionLabel}</button>}
        <form onSubmit={(e) => { e.preventDefault(); answer({ action: 'deny', feedback: feedback.trim() || undefined }); }}>
          <input value={feedback} onChange={(e) => setFeedback(e.target.value)} placeholder="What to do instead (optional)" aria-label="What to do instead" />
          <button type="submit">Deny</button>
        </form>
      </div>
    </section>
  );
}
