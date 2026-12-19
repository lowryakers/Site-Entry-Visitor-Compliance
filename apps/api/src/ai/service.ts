// One AI reading, start to finish (decision 0108). Every AI feature goes
// through readWithAi; nothing else calls a reader.
//
//   1. Off at the demo site, and for a location the caller cannot see.
//   2. The location's caps for the feature, counted in the site's time zone.
//      Over a cap: nothing is sent, a "capped" row is recorded, and the
//      caller gets "manual" exactly as if AI reading did not exist.
//   3. The file: a PDF is sent as it is; an image only once its metadata is
//      removed (strip-metadata.ts); anything else is not sent.
//   4. The reader, with a time limit. A failure, a slow or refused reply, or
//      one the feature cannot parse is "manual": the person enters it.
//   5. One ai_usage row: feature, location, model, outcome, tokens, cost and
//      duration. Never the file, the reply, a name or a value read.
//
// It never throws: whatever goes wrong, the upload or sign-in it belongs to
// carries on. The caller runs it outside any transaction of its own (a
// reading can take many seconds), and shows "manual" the same way it shows a
// feature that is off.
import { sql } from 'kysely';
import type { Database } from '../db/database.ts';
import { withTenant } from '../db/tenant.ts';
import type { AiCaps, AiFeature } from './caps.ts';
import { readingsSoFar, underCap } from './caps.ts';
import { estimateCostUsd } from './models.ts';
import type { AiFile, AiReader } from './reader.ts';
import { stripImageMetadata } from './strip-metadata.ts';

export type AiOutcome = 'read' | 'failed' | 'capped';

/** What the feature gets back: what was read (for a person to confirm), or "enter it yourself". */
export type AiResult<T> = { status: 'read'; value: T } | { status: 'manual' };

export interface AiReading<T> {
  orgId: string;
  locationId: string;
  feature: AiFeature;
  /** The file as uploaded. Its own first bytes decide what it is. */
  file: Buffer;
  /** The feature's rules; must include AI_FILE_IS_DATA. */
  system: string;
  /** Fixed text after the file. */
  instruction: string;
  maxTokens: number;
  /** The reply's text to the feature's value, or undefined when it is not usable. */
  parse: (text: string) => T | undefined;
  /** The caller gave up (the request closed): the reading stops too. */
  signal?: AbortSignal;
}

/** Only these fields are ever logged for a reading. */
export interface AiLogLine {
  feature: AiFeature;
  locationId: string;
  model: string;
  outcome: AiOutcome;
  inputTokens: number;
  outputTokens: number;
  durationMs: number;
}

export interface AiLog {
  info: (data: { ai: AiLogLine }, message: string) => void;
  warn: (data: { ai: Partial<AiLogLine>; error?: string }, message: string) => void;
}

export interface AiService {
  readonly provider: AiReader['provider'];
  readonly model: string;
  readonly caps: AiCaps;
  read<T>(db: Database, reading: AiReading<T>): Promise<AiResult<T>>;
}

export interface AiServiceOptions {
  reader: AiReader;
  caps: AiCaps;
  timeoutMs: number;
  log?: AiLog;
  /** The clock the caps read (tests move it). Absent: the real one. */
  now?: () => Date;
}

const MANUAL = { status: 'manual' } as const;

/** The file ready to send, or null when it cannot be sent safely. */
export function prepareFile(data: Buffer): AiFile | null {
  if (data.length >= 5 && data.toString('latin1', 0, 5) === '%PDF-') return { kind: 'pdf', data };
  try {
    const image = stripImageMetadata(data);
    return { kind: 'image', ...image };
  } catch {
    return null;
  }
}

export function createAiService(options: AiServiceOptions): AiService {
  const { reader, caps, timeoutMs } = options;
  const now = options.now ?? (() => new Date());
  const log: AiLog = options.log ?? { info: () => undefined, warn: () => undefined };

  async function record(
    db: Database,
    reading: AiReading<unknown>,
    line: Omit<AiLogLine, 'feature' | 'locationId' | 'model'>,
    at: Date,
  ): Promise<void> {
    const full: AiLogLine = {
      feature: reading.feature,
      locationId: reading.locationId,
      model: reader.model,
      ...line,
    };
    try {
      await withTenant(db, reading.orgId, (tx) =>
        tx
          .insertInto('ai_usage')
          .values({
            org_id: reading.orgId,
            location_id: reading.locationId,
            feature: reading.feature,
            model: reader.model,
            input_tokens: line.inputTokens,
            output_tokens: line.outputTokens,
            estimated_cost_usd: estimateCostUsd(
              reader.model,
              line.inputTokens,
              line.outputTokens,
            ).toFixed(6),
            outcome: line.outcome,
            duration_ms: line.durationMs,
            created_at: at,
          })
          .execute(),
      );
    } catch (err) {
      log.warn(
        { ai: full, error: err instanceof Error ? err.name : 'unknown' },
        'ai reading not recorded',
      );
    }
    log.info({ ai: full }, 'ai reading');
  }

  return {
    provider: reader.provider,
    model: reader.model,
    caps,
    read: async <T>(db: Database, reading: AiReading<T>): Promise<AiResult<T>> => {
      const at = now();
      // 1 and 2: the demo site, the location, the caps.
      let gate: 'go' | 'off' | 'capped';
      try {
        gate = await withTenant(db, reading.orgId, async (tx) => {
          const { rows } = await sql<{ is_demo: boolean }>`
            SELECT o.is_demo FROM locations l JOIN organizations o ON o.id = l.org_id
             WHERE l.id = ${reading.locationId}`.execute(tx);
          const site = rows[0];
          if (!site || site.is_demo) return 'off';
          const so = await readingsSoFar(tx, reading.locationId, reading.feature, at);
          return underCap(caps[reading.feature], so) ? 'go' : 'capped';
        });
      } catch (err) {
        log.warn(
          {
            ai: { feature: reading.feature, locationId: reading.locationId },
            error: err instanceof Error ? err.name : 'unknown',
          },
          'ai reading skipped',
        );
        return MANUAL;
      }
      if (gate === 'off') return MANUAL;
      if (gate === 'capped') {
        await record(
          db,
          reading,
          { outcome: 'capped', inputTokens: 0, outputTokens: 0, durationMs: 0 },
          at,
        );
        return MANUAL;
      }

      // 3, 4 and 5.
      const started = Date.now();
      let outcome: AiOutcome = 'failed';
      let inputTokens = 0;
      let outputTokens = 0;
      let value: T | undefined;
      const file = prepareFile(reading.file);
      if (file) {
        const limit = AbortSignal.timeout(timeoutMs);
        const signal = reading.signal ? AbortSignal.any([limit, reading.signal]) : limit;
        try {
          const reply = await reader.send(
            {
              feature: reading.feature,
              system: reading.system,
              instruction: reading.instruction,
              file,
              maxTokens: reading.maxTokens,
            },
            signal,
          );
          inputTokens = reply.inputTokens;
          outputTokens = reply.outputTokens;
          if (reply.stop === 'done') {
            value = reading.parse(reply.text);
            if (value !== undefined) outcome = 'read';
          }
        } catch {
          // Down, slow, refused or unparseable: the person enters it.
        }
      }
      await record(
        db,
        reading,
        { outcome, inputTokens, outputTokens, durationMs: Date.now() - started },
        at,
      );
      return outcome === 'read' && value !== undefined ? { status: 'read', value } : MANUAL;
    },
  };
}
