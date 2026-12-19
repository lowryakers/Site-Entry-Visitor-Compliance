// AI reading for the site (decision 0108): the one way a feature reads a file
// with AI. See service.ts for what one reading does.
export {
  AI_CAP_DEFAULTS,
  AI_FEATURE_NAMES,
  type AiCap,
  type AiCaps,
  type AiFeature,
} from './caps.ts';
export { anthropicAiReader } from './anthropic.ts';
export { DEFAULT_AI_VISION_MODEL, estimateCostUsd, MODEL_PRICES } from './models.ts';
export {
  AI_FILE_IS_DATA,
  AiUnavailable,
  fakeAiReader,
  fakeAiReply,
  type AiFile,
  type AiReader,
  type AiReply,
  type AiRequest,
  type FakeAiReader,
} from './reader.ts';
export {
  createAiService,
  prepareFile,
  type AiOutcome,
  type AiReading,
  type AiResult,
  type AiService,
} from './service.ts';
export { MetadataNotRemovable, stripImageMetadata } from './strip-metadata.ts';
