// The comparison the restore job prints (scripts/restore-job.ts): production's
// read-only baseline against the restored copy, counts and timestamps only.
// A difference is for a person to read, not a failure: retention purges and
// migrations after the backup can make the two differ honestly.
import type { RestoreCheckResult } from './restore-check.ts';

export interface ComparisonLine {
  status: 'INFO' | 'WARN';
  text: string;
}

export function compareRestore(
  baseline: RestoreCheckResult | null,
  restored: RestoreCheckResult | null,
): ComparisonLine[] {
  if (!baseline || Object.keys(baseline.counts).length === 0)
    return [
      { status: 'INFO', text: 'no comparison: the production check did not count its tables' },
    ];
  if (!restored || Object.keys(restored.counts).length === 0)
    return [{ status: 'INFO', text: 'no comparison: the restored check did not count its tables' }];

  const lines: ComparisonLine[] = [];
  const names = [...new Set([...Object.keys(baseline.counts), ...Object.keys(restored.counts)])];
  for (const name of names.sort()) {
    const before = baseline.counts[name];
    const after = restored.counts[name];
    if (before === undefined)
      lines.push({ status: 'WARN', text: `${name}: only in the restored copy` });
    else if (after === undefined)
      lines.push({ status: 'WARN', text: `${name}: only in production` });
    else {
      const diff = after - before;
      const shown = diff === 0 ? 'same' : diff > 0 ? `+${String(diff)}` : String(diff);
      lines.push(
        diff > 0
          ? {
              status: 'WARN',
              text: `${name}: baseline ${String(before)}, restored ${String(after)} (${shown}): the copy has more rows than production`,
            }
          : {
              status: 'INFO',
              text: `${name}: baseline ${String(before)}, restored ${String(after)} (${shown})`,
            },
      );
    }
  }
  for (const label of Object.keys(baseline.latest))
    lines.push({
      status: 'INFO',
      text: `${label}: baseline ${baseline.latest[label] ?? 'none'}, restored ${restored.latest[label] ?? 'none'}`,
    });
  return lines;
}
