import { memo } from 'react';

/** Renders a unified diff. File headers are dropped, since the caller names the file. */
export const DiffView = memo(function DiffView({ diff, headers }: { diff: string; headers?: boolean }) {
  const rows: { kind: string; text: string; before?: number; after?: number }[] = [];
  let before = 0;
  let after = 0;
  let inHunk = false;
  for (const line of diff.split('\n')) {
    const hunk = /^@@ -(\d+)(?:,\d+)? \+(\d+)/.exec(line);
    if (hunk) {
      before = Number(hunk[1]);
      after = Number(hunk[2]);
      inHunk = true;
      if (rows.length) rows.push({ kind: 'gap', text: '···' });
    } else if (line.startsWith('diff --git')) {
      inHunk = false;
      if (headers) rows.push({ kind: 'file', text: line.replace(/^diff --git a\/.* b\//, '') });
    } else if (!inHunk || line.startsWith('\\')) continue;
    else if (line.startsWith('+')) rows.push({ kind: 'add', text: line.slice(1), after: after++ });
    else if (line.startsWith('-')) rows.push({ kind: 'del', text: line.slice(1), before: before++ });
    else if (line.startsWith(' ')) rows.push({ kind: 'same', text: line.slice(1), before: before++, after: after++ });
  }
  if (!rows.length) return <p className="quiet">No text changes.</p>;
  const shown = rows.slice(0, 3000);
  return (
    <div className="diff" role="table" aria-label="Changes">
      {shown.map((row, i) => (
        <div key={i} role="row" data-kind={row.kind}>
          <span role="cell">{row.kind === 'add' ? row.after : row.before}</span>
          <span role="cell" aria-label={row.kind === 'add' ? 'added' : row.kind === 'del' ? 'removed' : undefined}>{row.kind === 'add' ? '+' : row.kind === 'del' ? '−' : ''}</span>
          <code role="cell">{row.text || ' '}</code>
        </div>
      ))}
      {rows.length > shown.length && <p className="quiet">{rows.length - shown.length} more lines are not shown.</p>}
    </div>
  );
});
