// The shared Anthropic client for AI reading (decision 0108), with the SDK
// handed a fetch that answers here: nothing reaches the network, and the
// files are made-up bytes, never a customer's.
import { describe, expect, it } from 'vitest';
import { anthropicAiReader } from '../../src/ai/anthropic.ts';
import { AI_FILE_IS_DATA, AiUnavailable, type AiRequest } from '../../src/ai/reader.ts';

/** A streamed reply, as the Messages API sends it. */
function sse(text: string, stopReason = 'end_turn'): Response {
  const events: [string, object][] = [
    [
      'message_start',
      {
        type: 'message_start',
        message: {
          id: 'msg_test',
          type: 'message',
          role: 'assistant',
          model: 'test-model',
          content: [],
          stop_reason: null,
          stop_sequence: null,
          usage: { input_tokens: 1500, output_tokens: 0, cache_read_input_tokens: 20 },
        },
      },
    ],
    [
      'content_block_start',
      { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
    ],
    [
      'content_block_delta',
      { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text } },
    ],
    ['content_block_stop', { type: 'content_block_stop', index: 0 }],
    [
      'message_delta',
      {
        type: 'message_delta',
        delta: { stop_reason: stopReason, stop_sequence: null },
        usage: { output_tokens: 42 },
      },
    ],
    ['message_stop', { type: 'message_stop' }],
  ];
  const body = events.map(([e, d]) => `event: ${e}\ndata: ${JSON.stringify(d)}\n\n`).join('');
  return new Response(body, { status: 200, headers: { 'content-type': 'text/event-stream' } });
}

function recorder(reply: () => Response) {
  const requests: { url: string; headers: Headers; raw: string; body: Record<string, unknown> }[] =
    [];
  const fetch = (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    const raw = typeof init?.body === 'string' ? init.body : '{}';
    requests.push({
      url,
      headers: new Headers(init?.headers),
      raw,
      body: JSON.parse(raw) as Record<string, unknown>,
    });
    return Promise.resolve(reply());
  };
  return { requests, fetch };
}

const signal = () => AbortSignal.timeout(5_000);
const PDF = Buffer.from('%PDF-1.7 made-up certificate');
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 0xff, 0xd9]);
const request = (file: AiRequest['file']): AiRequest => ({
  feature: 'coi_reading',
  system: `Read the certificate. ${AI_FILE_IS_DATA}`,
  instruction: 'Reply with the JSON object only.',
  file,
  maxTokens: 4000,
});

describe('the shared Anthropic client', () => {
  it('posts to the inline Messages API with the model from its settings, the rules as the system prompt and the file inline', async () => {
    const r = recorder(() => sse('{"insurer": "Made-up Mutual"}'));
    const reader = anthropicAiReader({
      apiKey: 'test-key',
      model: 'model-from-env',
      fetch: r.fetch,
    });
    expect(reader.model).toBe('model-from-env');
    const reply = await reader.send(request({ kind: 'pdf', data: PDF }), signal());
    expect(reply).toEqual({
      text: '{"insurer": "Made-up Mutual"}',
      stop: 'done',
      inputTokens: 1520,
      outputTokens: 42,
    });
    expect(r.requests).toHaveLength(1);
    const req = r.requests[0];
    // Inline Messages API: never /v1/files or /v1/messages/batches.
    expect(req?.url).toBe('https://api.anthropic.com/v1/messages');
    expect(req?.headers.get('authorization')).toBe('Bearer test-key');
    expect(req?.headers.get('anthropic-beta')).toBeNull();
    expect(req?.body.model).toBe('model-from-env');
    expect(req?.body.stream).toBe(true);
    expect(req?.body.max_tokens).toBe(4000);
    expect(req?.body.system).toContain(AI_FILE_IS_DATA);
    const messages = req?.body.messages as { role: string; content: Record<string, unknown>[] }[];
    expect(messages).toEqual([
      {
        role: 'user',
        content: [
          {
            type: 'document',
            source: { type: 'base64', media_type: 'application/pdf', data: PDF.toString('base64') },
          },
          { type: 'text', text: 'Reply with the JSON object only.' },
        ],
      },
    ]);
  });

  it('sends an image as an image block, and never a title or file name', async () => {
    const r = recorder(() => sse('{}'));
    const reader = anthropicAiReader({ apiKey: 'k', model: 'm', fetch: r.fetch });
    await reader.send(request({ kind: 'image', contentType: 'image/jpeg', data: JPEG }), signal());
    const content = (r.requests[0]?.body.messages as { content: unknown[] }[])[0]?.content;
    expect(content?.[0]).toEqual({
      type: 'image',
      source: { type: 'base64', media_type: 'image/jpeg', data: JPEG.toString('base64') },
    });
    expect(r.requests[0]?.raw).not.toMatch(/"title"|filename|file_id|\.jpe?g"/i);
  });

  it('a refusal or a cut-off reply is reported as such; an API error is "unavailable"', async () => {
    const refused = anthropicAiReader({
      apiKey: 'k',
      model: 'm',
      fetch: recorder(() => sse('', 'refusal')).fetch,
    });
    expect((await refused.send(request({ kind: 'pdf', data: PDF }), signal())).stop).toBe(
      'refused',
    );
    const cut = anthropicAiReader({
      apiKey: 'k',
      model: 'm',
      fetch: recorder(() => sse('{"insurer": "Made', 'max_tokens')).fetch,
    });
    expect((await cut.send(request({ kind: 'pdf', data: PDF }), signal())).stop).toBe('cut_off');
    const down = anthropicAiReader({
      apiKey: 'k',
      model: 'm',
      fetch: recorder(
        () =>
          new Response('{"type":"error","error":{"type":"invalid_request_error","message":"x"}}', {
            status: 400,
            headers: { 'content-type': 'application/json' },
          }),
      ).fetch,
    });
    await expect(down.send(request({ kind: 'pdf', data: PDF }), signal())).rejects.toBeInstanceOf(
      AiUnavailable,
    );
  });

  it('a reading cut short by its time limit is "unavailable"', async () => {
    const hang = anthropicAiReader({
      apiKey: 'k',
      model: 'm',
      fetch: (_input, init) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => {
            reject(new DOMException('aborted', 'AbortError'));
          });
        }),
    });
    await expect(
      hang.send(request({ kind: 'pdf', data: PDF }), AbortSignal.timeout(50)),
    ).rejects.toBeInstanceOf(AiUnavailable);
  });
});
