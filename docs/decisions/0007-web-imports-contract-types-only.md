# 0007 The web app imports contracts as types only

**Decided:** `apps/web` imports from `@app/shared` with `import type` only
(enforced by lint). Plain values it needs (languages, `localize`, the signature
box) come from `@app/shared/locale`, which has no dependencies.

**Why:** The compiler already guarantees the web app and API agree on every
shape. Running the zod schemas in the browser as well would add tens of
kilobytes to the page a visitor loads on a phone at a dock door, to re-check
what the API validates anyway.
