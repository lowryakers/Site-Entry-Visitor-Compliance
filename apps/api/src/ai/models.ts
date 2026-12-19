// The model behind AI reading (decision 0108) and its prices, for our own cost
// estimate only. Nothing here is billed to a customer: AI reading is part of
// the flat price per location.

/**
 * A current Claude Sonnet model, which reads documents and photos well for its
 * price. AI_VISION_MODEL replaces it without a release. Checked on 2026-12-19:
 * named in @anthropic-ai/sdk 1.14.0's model list and on Anthropic's pricing page.
 */
export const DEFAULT_AI_VISION_MODEL = 'claude-sonnet-5-5';

/** Anthropic's Covered Models (Fable, Mythos): never used for AI reading. */
export const COVERED_MODEL = /^claude-(fable|mythos)\b/i;

/** US dollars per million tokens. */
export interface ModelPrice {
  input: number;
  output: number;
}

/**
 * Anthropic's list prices for the Messages API, standard (global) inference,
 * from https://platform.claude.com/docs/en/about-claude/pricing on 2026-12-19.
 * For our own reporting: if a price changes, change it here.
 */
export const MODEL_PRICES: Readonly<Record<string, ModelPrice>> = {
  'claude-sonnet-5-5': { input: 2, output: 10 },
  'claude-sonnet-5': { input: 2, output: 10 },
  'claude-opus-5-5': { input: 4, output: 20 },
  'claude-haiku-5-5': { input: 0.1, output: 0.5 },
};

/** A model not in the table is priced as the dearest one in it, so a cost is never understated. */
const FALLBACK_PRICE: ModelPrice = Object.values(MODEL_PRICES).reduce((a, b) =>
  b.input + b.output > a.input + a.output ? b : a,
);

/** Estimated cost in US dollars, rounded to a millionth. */
export function estimateCostUsd(model: string, inputTokens: number, outputTokens: number): number {
  const price = MODEL_PRICES[model] ?? FALLBACK_PRICE;
  const usd = (inputTokens * price.input + outputTokens * price.output) / 1_000_000;
  return Math.round(usd * 1_000_000) / 1_000_000;
}
