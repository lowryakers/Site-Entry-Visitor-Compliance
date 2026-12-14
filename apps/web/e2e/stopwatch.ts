// The stopwatch for the ten-minute evals (decision 0073). The budgets count a
// person's actions and screens; this times what the app makes them wait for.
//
// Every step is timed, and each is one of:
// - `load`: the app is working and the person waits: a page load, a redirect
//   (Checkout's return, the sign-in link), a submit, until the next screen is
//   showing. Counted.
// - `mail`: the emailed sign-in link arriving in the test mailbox
//   (mailbox.ts), from the moment the email is due. Counted.
// - `typing`: the person filling a field, choosing an option or a file. Not
//   counted: a script types in milliseconds and a person types at their own
//   pace, so neither says anything about the app.
//
// A counted step ends when its next screen is visibly there (the step's own
// check). The ten-minute eval then waits for the page to go quiet before
// recording the screen; that wait is Playwright's own (half a second without
// a request), so it is shown in the wall time but never counted.
import type { TestInfo } from '@playwright/test';

/** The waits the app causes, added up over one eval, may not exceed this. */
export const APP_WAIT_LIMIT_MS = 60_000;

export type StepKind = 'load' | 'mail' | 'typing';

export interface TimedStep {
  who: string;
  step: string;
  kind: StepKind;
  /** The step as a whole, including Playwright's own wait for a quiet page. */
  wallMs: number;
  /** What counts toward the limit: the wait until the next screen showed; 0 for typing. */
  countedMs: number;
}

export class Stopwatch {
  readonly steps: TimedStep[] = [];

  /**
   * Times one step. `work` is what the person does, `until` (optional) the
   * check that the app has answered; together they are the counted wait for
   * `load` and `mail`. `settle` (optional) runs after and is wall time alone.
   */
  async step(
    who: string,
    step: string,
    kind: StepKind,
    work: () => Promise<unknown>,
    until?: () => Promise<unknown>,
    settle?: () => Promise<unknown>,
  ): Promise<void> {
    const start = performance.now();
    await work();
    if (until) await until();
    const answered = performance.now();
    if (settle) await settle();
    const end = performance.now();
    this.steps.push({
      who,
      step,
      kind,
      wallMs: Math.round(end - start),
      countedMs: kind === 'typing' ? 0 : Math.round(answered - start),
    });
  }

  get countedMs(): number {
    return this.steps.reduce((sum, s) => sum + s.countedMs, 0);
  }

  /** The table, one row a step, with totals: printed and attached to the report. */
  table(device: string): string {
    const rows = this.steps.map((s) => [
      s.who,
      s.step,
      s.kind,
      String(s.wallMs),
      s.kind === 'typing' ? '-' : String(s.countedMs),
    ]);
    const typing = this.steps.filter((s) => s.kind === 'typing');
    rows.push(['', 'counted (load + mail)', '', '', String(this.countedMs)]);
    rows.push([
      '',
      `not counted (${typing.length} typing steps)`,
      '',
      String(typing.reduce((sum, s) => sum + s.wallMs, 0)),
      '-',
    ]);
    const head = ['who', 'step', 'kind', 'wall ms', 'counted ms'];
    const widths = head.map((h, i) => Math.max(h.length, ...rows.map((r) => r[i]?.length ?? 0)));
    const line = (r: string[]) =>
      `| ${r.map((c, i) => (i >= 3 ? c.padStart(widths[i] ?? 0) : c.padEnd(widths[i] ?? 0))).join(' | ')} |`;
    return [
      `Stopwatch, ${device} (limit ${APP_WAIT_LIMIT_MS} ms counted)`,
      line(head),
      `|${widths.map((w, i) => (i >= 3 ? `${'-'.repeat(w + 1)}:` : '-'.repeat(w + 2))).join('|')}|`,
      ...rows.map(line),
    ].join('\n');
  }

  /** Prints the table, attaches it and the rows to the report. */
  async report(info: TestInfo, name: string): Promise<void> {
    const table = this.table(info.project.name);
    console.log(`\n${table}\n`);
    await info.attach(`${name}.md`, { body: table, contentType: 'text/markdown' });
    await info.attach(`${name}.json`, {
      body: JSON.stringify({ device: info.project.name, steps: this.steps }, null, 2),
      contentType: 'application/json',
    });
  }
}
