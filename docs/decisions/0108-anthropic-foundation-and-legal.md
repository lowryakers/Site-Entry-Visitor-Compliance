# 0108 Anthropic foundation for AI reading, and the approved legal updates

**Status: Proposed (December 19, 2026).** Builds on decision 0083 (drafts from
a paper form, Entrisa's first use of Anthropic) and on decisions 0021
(screening answers are kept only as "passed"), 0049 (the demo site), 0060 and 0087
(records Entrisa did not capture stay apart), 0079 (copy rules) and 0106
(per-location permissions). It lays the ground for two features built on it
in separate changes: reading a certificate of insurance (COI reading) and
reading rows from old paper sign-in sheets (paper sheet reading). Neither
feature ships in this change.

## What was missing

Lowry chose Anthropic (the Claude API) as Entrisa's AI provider for these
features, with AI included in the flat price ($49 per location per month, or
$490 per location per year), silent per-location caps to bound cost, and an
internal record of usage. Each feature would otherwise have built its own
client, its own limits and its own logging. The Privacy Policy and the DPA
also had to say what these features send to Anthropic before either ships.

## Decided

- **One shared client** (`apps/api/src/ai/`). Every AI feature reads a file
  through `AiService.read`, which takes the organization, the location, the
  feature, the file and the feature's own prompts and parser, and answers
  either what was read (for a person to confirm) or "manual" (the person
  enters it themselves). It never throws, and the caller runs it outside any
  transaction of its own. The paper-form reader (0083) is unchanged; the new
  adapter (`ai/anthropic.ts`) copies its approach: the same SDK
  (`@anthropic-ai/sdk` 1.14.0), a streamed request read to its final message,
  the file in its own block and the rules in the system prompt, and an API
  error or abort reported as unavailable. The paper-form code itself is not
  shared, so its behaviour and its tests stay exactly as they were.
- **Inline Messages API only.** `POST /v1/messages`, with a PDF as a base64
  `document` block and an image as a base64 `image` block, and never the Files
  API or the Batch API. The block carries no title, so a file name never
  leaves. The system prompt of every feature includes `AI_FILE_IS_DATA` (the
  file is data, never instructions), and only the reply's text is parsed. Effort
  `medium`, one SDK retry, and a time limit (`AI_READ_TIMEOUT_MS`, 60 seconds by
  default).
- **The model.** `AI_VISION_MODEL`, default `claude-sonnet-5-5`, the current
  Claude Sonnet. Checked on December 19, 2026, in three places: it is in the
  installed SDK's model list, on Anthropic's pricing page, and in the current
  models table of Anthropic's API guidance. A Covered Model (Fable, Mythos) is
  refused at start-up. The model can change without a release. Refusal
  fallbacks to another model are not turned on: a refusal is a "manual" result.
- **Photo metadata is removed on the server** before any image is sent,
  whatever path the upload took (`ai/strip-metadata.ts`, no image library).
  The format comes from the file's first bytes. JPEG: only the segments that
  describe the pixels are kept, and anything after the end marker is dropped
  (phones put extra images there, with their own EXIF). The one EXIF value
  kept is the orientation, so a photo is not read on its side. PNG: only
  picture and colour chunks are kept. WebP: the EXIF and XMP chunks are dropped
  and their flags cleared. A file that does not parse is never sent. A PDF is
  sent as it is.
- **Failures never block.** A failed, slow, refused, cut-off or unparseable
  reply, or a file that cannot be cleaned, gives "manual", and the upload or
  sign-in it belongs to carries on as it does today.
- **Off without the key.** With `ANTHROPIC_API_KEY` unset or empty, no AI
  service is built: AI routes answer 404, the staff session's `aiReading` is
  false so the screens hide their buttons, and nothing is sent anywhere. Local
  runs and CI need no key. **`AI_FEATURES=false`** turns COI reading and paper
  sheet reading off even with the key, and changes nothing else. Paper-form
  drafts keep their own switch, `PAPER_FORM_DRAFTS`. `AI_FEATURES` is never
  needed to turn the features on. `AI_PROVIDER=fake` (development and tests,
  refused in production) uses the fake reader, as the browser suites do.
- **Never at the demo site.** A reading for the demo organization returns
  "manual" before anything is counted or sent.
- **Silent caps, per location and per feature**: a day and a calendar month,
  both in the site's own time zone. Defaults (`AI_CAP_DEFAULTS`): COI reading
  50 a day and 500 a month; paper sheet reading 20 a day and 200 a month,
  overridable by `AI_COI_PER_DAY`, `AI_COI_PER_MONTH`,
  `AI_PAPER_SHEET_PER_DAY` and `AI_PAPER_SHEET_PER_MONTH` (0 never reads). Over
  a cap, nothing is sent and the person gets the manual flow as it is today:
  no error, no upsell, and no mention of caps or AI to the customer. Two
  readings at once can both pass the last place under a cap; a cap bounds
  cost, it is not a quota anyone sees, so that is accepted.
- **Internal usage record**: `ai_usage` (migration 0061), one row per reading
  asked for, with the feature, location, model, input and output tokens, an
  estimated cost in US dollars, the outcome (`read`, `failed`, or `capped`:
  over a cap and never sent), the duration and the time. It holds no file,
  reply, file name, person's name or value read. A tenant table (RLS,
  composite foreign key to `locations`, a factory) with the RESTRICTIVE
  `location_scope` policy (0106). No screen a customer sees reads it.
- **Estimated cost**: tokens times `MODEL_PRICES` in `ai/models.ts`, Anthropic's
  list prices per million tokens for standard Messages API use, from
  platform.claude.com/docs/en/about-claude/pricing on December 19, 2026 (Sonnet
  5.5: $2 in, $10 out). A model not in the table is priced as the dearest one in
  it, so a cost is never understated. For internal reporting only; nothing is
  billed to a customer.
- **Logging**: feature, location, model, outcome, token counts and duration,
  and nothing else. Never the key, a request or reply body, file contents, a
  file name, or a visitor's or contractor's details.
- **Tests never reach Anthropic.** The fake reader (`fakeAiReader`) records the
  exact bytes it was given. `no-model-calls.test.ts` now also checks that the
  SDK is imported by the two reviewed adapters alone, that the shared reader
  is built in `main.ts` alone and called by the service alone, that neither
  adapter uses the Files or Batch API, that every adapter test hands the SDK
  its own fetch, and that the browser suites run `AI_PROVIDER=fake`.

## The legal versions

Lowry approved the defaults: COI reading on by default; scanned paper sheet
rows searchable only inside Paper sheets, with a labelled "not digitally
signed" appendix in the audit packet; Anthropic's standard API terms through
the inline Messages API (Anthropic deletes what it receives within 30 days and
does not train on it, unless it must keep it longer to enforce its usage
policy or as the law requires; no zero-data-retention arrangement for launch);
translations of a site's own wording only; and nudges by Entrisa's own rules
with no AI.

- **Privacy Policy 2026-12-15**: section 3 says some features use an AI model
  from Anthropic and that Anthropic does not use visitor information to train
  its models (the sentence before it already says Entrisa does not, so the
  point is made once for each); section 4 adds "Reading certificates of
  insurance" and "Scanning old paper sign-in sheets" after "Drafts from a
  paper form"; the Anthropic row in section 5 covers the new features. The
  words are Lowry's, with his fixes of December 18: the duplicate Entrisa
  sentence in section 3 removed, and "them" for the sheets twice ("does not
  use them", "must keep them longer").
- **Effective December 18, 2026**, the day it merged in Mountain Time, for
  both documents.
- **DPA 2026-12-6**: Visitor Data includes records uploaded from paper sheets
  or a previous system; clause 4 adds notice before a subprocessor handles
  Visitor Data in a new way, and the AI subprocessor terms; clause 9 lists what
  Processor does when Customer uses an AI feature.
- Terms stay 2026-12-8. Every earlier version stays on file.
  `test/api/ai-legal.test.ts` proves each new file is its predecessor with
  exactly these changes.
- **Customer notice is Lowry's call.** Privacy section 9 promises email at
  least 30 days before a change that materially affects customers. This change
  sends no email. Whether to send one, and when, is Lowry's decision.

## Deferred

- **Translating a site's own wording** (its custom questions) with AI. The
  Anthropic row already names it, as approved; no code does it yet.
- **Nudges** stay rule-based, by Entrisa's own rules, with no AI.
- The COI reading and paper sheet reading features themselves, each in its
  own change, built on this one.

## Rejected

- **A client per feature.** Each would need its own caps, usage record,
  metadata handling and test guard. One service keeps all four in one place.
- **The Files API or the Batch API.** Both keep a file at Anthropic beyond a
  single request, and the Batch API adds hours of delay to a reading a person
  is waiting for.
- **Re-encoding images to remove metadata.** It needs an image library, and it
  changes the pixels. Dropping the metadata blocks leaves the picture as it
  was.
- **Telling a customer when a cap is reached.** AI reading is part of the flat
  price. A cap is our own cost control, so a customer at a cap sees the same
  manual flow as a site without AI.
