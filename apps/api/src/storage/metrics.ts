// Counters for the storage monitor, kept in memory per instance: calls in the
// last five minutes with their duration and outcome, and totals since start.

const WINDOW_MS = 5 * 60_000;

export type Outcome = 'ok' | 'error' | 'timeout' | 'not_found';

interface Sample {
  at: number;
  ms: number;
  outcome: Outcome;
}

export interface StorageCounts {
  ok: number;
  error: number;
  timeout: number;
  errors5m: number;
  calls5m: number;
  p50Ms5m: number;
  p95Ms5m: number;
}

export class StorageMetrics {
  private samples: Sample[] = [];
  private totals = { ok: 0, error: 0, timeout: 0 };
  private readonly now: () => number;
  constructor(now: () => number = Date.now) {
    this.now = now;
  }

  record(ms: number, outcome: Outcome): void {
    const at = this.now();
    this.samples.push({ at, ms, outcome });
    if (outcome === 'timeout') this.totals.timeout++;
    else if (outcome === 'error') this.totals.error++;
    else this.totals.ok++;
    this.prune(at);
  }

  private prune(at: number): void {
    const from = at - WINDOW_MS;
    let i = 0;
    while (i < this.samples.length && (this.samples[i]?.at ?? 0) < from) i++;
    if (i) this.samples.splice(0, i);
  }

  counts(): StorageCounts {
    this.prune(this.now());
    const ms = this.samples.map((s) => s.ms).sort((a, b) => a - b);
    const pick = (q: number) =>
      ms.length ? (ms[Math.min(ms.length - 1, Math.ceil(q * ms.length) - 1)] ?? 0) : 0;
    return {
      ...this.totals,
      errors5m: this.samples.filter((s) => s.outcome === 'error' || s.outcome === 'timeout').length,
      calls5m: this.samples.length,
      p50Ms5m: Math.round(pick(0.5)),
      p95Ms5m: Math.round(pick(0.95)),
    };
  }
}
