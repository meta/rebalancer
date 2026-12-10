<!-- BEGIN:nextjs-agent-rules -->

# This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

## Design Language

Follow the [Explorer design language](https://artifacts.internalmeta.com/a/4269143179884086) for all UI changes, building on the app's semantic tokens and shared primitives (`lib/ui-tokens.ts`, `app/globals.css`, `app/components/ui/`).

Core principles:
- **Overview first, details on demand** — lead with structure and summaries, filter to narrow, and open details in the side panel without losing context.
- **Calm neutral surfaces, colour for meaning** — use semantic tokens rather than raw colour values; reserve colour for action, good/bad/caution, or rank (keep navigation monochrome) and never rely on colour alone.
- **Honest, scannable data** — use tabular monospace (`MONO_TEXT`) for numbers and identifiers, make delta direction explicit, and label sampled or partial values clearly.
- **Shareable state** — keep filters, tabs, open detail panels, and selections in URL query params.
- **Both themes** — verify light and dark mode using semantic tokens (no hardcoded colours).

## Commits & Before/After Screenshots

For any commit with UI changes:
1. Capture **before** and **after** screenshots of the affected views (using the local dev server and browser tooling, e.g. `meta browser.page`), upload them via `meta phabricator.file upload`, and include them in the commit message's **Test Plan** (before vs. after).
2. Run `pnpm typecheck`, `pnpm test`, and `arc lint` before committing, and avoid committing incidental `pnpm-lock.yaml` changes from `nest dev`.
