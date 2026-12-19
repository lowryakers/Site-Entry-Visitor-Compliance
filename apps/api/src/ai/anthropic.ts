// The real AI reader (decision 0108): Anthropic's Messages API, inline only.
// The file goes in the request itself as a document block (PDF) or an image
// block, base64; never through the Files API or the Batch API, and never with
// its file name. The model and the key come from the environment
// (AI_VISION_MODEL, ANTHROPIC_API_KEY) and are never written in the
// repository. Tests use the fake; this adapter's own test hands the SDK a
// fetch that never reaches the network.
//
// Built the same way as the paper-form adapter (paper-forms/anthropic.ts,
// decision 0083): the same SDK, a streamed request read to its final message,
// the file as data in its own block and the rules in the system prompt, and
// an API error or a refusal reported as "unavailable".
import Anthropic from '@anthropic-ai/sdk';
import type { AiFile, AiReader } from './reader.ts';
import { AiUnavailable } from './reader.ts';

export interface AnthropicAiOptions {
  apiKey: string;
  model: string;
  /** Tests only: the SDK's fetch, so nothing reaches the network. */
  fetch?: typeof globalThis.fetch;
}

/** The file's block: no title, so no file name ever leaves. */
export function fileBlock(file: AiFile): Anthropic.ContentBlockParam {
  return file.kind === 'pdf'
    ? {
        type: 'document',
        source: {
          type: 'base64',
          media_type: 'application/pdf',
          data: file.data.toString('base64'),
        },
      }
    : {
        type: 'image',
        source: {
          type: 'base64',
          media_type: file.contentType,
          data: file.data.toString('base64'),
        },
      };
}

export function anthropicAiReader(options: AnthropicAiOptions): AiReader {
  const client = new Anthropic({
    apiKey: options.apiKey,
    // One retry: the caller's own time limit bounds the whole reading.
    maxRetries: 1,
    ...(options.fetch ? { fetch: options.fetch } : {}),
  });
  return {
    provider: 'anthropic',
    model: options.model,
    send: async (request, signal) => {
      let message: Anthropic.Message;
      try {
        message = await client.messages
          .stream(
            {
              model: options.model,
              max_tokens: request.maxTokens,
              output_config: { effort: 'medium' },
              system: request.system,
              messages: [
                {
                  role: 'user',
                  content: [fileBlock(request.file), { type: 'text', text: request.instruction }],
                },
              ],
            },
            { signal },
          )
          .finalMessage();
      } catch (err) {
        if (err instanceof Anthropic.APIError || signal.aborted)
          throw new AiUnavailable(err instanceof Error ? err.name : 'aborted');
        throw err;
      }
      const usage = message.usage;
      return {
        text: message.content.map((block) => (block.type === 'text' ? block.text : '')).join(''),
        stop:
          message.stop_reason === 'refusal'
            ? 'refused'
            : message.stop_reason === 'max_tokens'
              ? 'cut_off'
              : 'done',
        inputTokens:
          usage.input_tokens +
          (usage.cache_creation_input_tokens ?? 0) +
          (usage.cache_read_input_tokens ?? 0),
        outputTokens: usage.output_tokens,
      };
    },
  };
}
