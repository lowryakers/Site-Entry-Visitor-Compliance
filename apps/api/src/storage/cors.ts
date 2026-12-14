// The bucket's CORS rules (decision 0058): the browser's PUT comes from the
// app's own origin, so the bucket must allow it. Idempotent (a PUT of the whole
// rule set). Uses the app's own S3_* settings; never prints them.
import { PutBucketCorsCommand, S3Client } from '@aws-sdk/client-s3';
import type { S3Settings } from './s3.ts';

export interface CorsResult {
  ok: boolean;
  /** The origins set: the named ones, or ['*'] where the provider refused names. */
  origins: string[];
  /** Why it did not work, as a code (never a credential). */
  code?: string;
}

export function corsOrigins(publicUrl: string, extra: string | undefined): string[] {
  const list = [new URL(publicUrl).origin, ...(extra ?? '').split(',')]
    .map((o) => o.trim())
    .filter(Boolean)
    .map((o) => new URL(o).origin);
  return [...new Set(list)];
}

const rules = (origins: string[]) => ({
  CORSRules: [
    {
      AllowedOrigins: origins,
      AllowedMethods: ['PUT', 'GET', 'HEAD'],
      AllowedHeaders: ['Content-Type', 'Content-Length', 'x-amz-*'],
      ExposeHeaders: ['ETag'],
      MaxAgeSeconds: 3000,
    },
  ],
});

export async function applyBucketCors(
  settings: S3Settings,
  origins: string[],
  timeoutMs = 5_000,
): Promise<CorsResult> {
  const client = new S3Client({
    endpoint: settings.endpoint,
    region: settings.region,
    forcePathStyle: settings.forcePathStyle === true,
    credentials: { accessKeyId: settings.accessKeyId, secretAccessKey: settings.secretAccessKey },
    maxAttempts: 1,
    requestChecksumCalculation: 'WHEN_REQUIRED',
  });
  const put = async (list: string[]) => {
    await client.send(
      new PutBucketCorsCommand({ Bucket: settings.bucket, CORSConfiguration: rules(list) }),
      { abortSignal: AbortSignal.timeout(timeoutMs) },
    );
  };
  const codeOf = (err: unknown) => {
    const e = err as { name?: string; $metadata?: { httpStatusCode?: number } };
    return e.name ?? `http_${String(e.$metadata?.httpStatusCode ?? 'error')}`;
  };
  try {
    await put(origins);
    return { ok: true, origins };
  } catch (err) {
    const code = codeOf(err);
    // Only a refusal of the rule itself is worth a second try with "*" (the
    // signed URLs are the access control). Not a timeout, not access denied,
    // not a provider without the API.
    if (!['InvalidRequest', 'MalformedXML', 'InvalidArgument'].includes(code))
      return { ok: false, origins, code };
    try {
      await put(['*']);
      return { ok: true, origins: ['*'] };
    } catch (again) {
      return { ok: false, origins: ['*'], code: codeOf(again) };
    } finally {
      client.destroy();
    }
  } finally {
    client.destroy();
  }
}
