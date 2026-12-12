# Changes from upstream OwnMemory

Forked from OwnMemory v0.2.2 (commit 7559297). Apache-2.0 section 4(b): files below were modified.

**Added**
- `src/projects.ts`, `test/projects.test.mjs`: project briefs (one living summary per project, stored as an
  ordinary encrypted memory with category `project` and title `Brief: <name>`).
- MCP tools in `src/tools.ts`: `list_projects`, `get_project_brief`, `save_project_brief`, `handoff`.
  `load_core_memories` now lists project names instead of dumping briefs.

**Security**
- `src/web.ts`, `src/gate.ts`: sign-in attempt limit is now atomic in D1 mode (attempt is counted first with a single
  upsert-RETURNING, cleared after a completed sign-in). Drive mode keeps the old KV counter (not atomic).
- Dependencies updated with `npm audit fix` (0 known vulnerabilities at time of fork).
- `src/updates.ts`: the update notice is opt-in (`UPDATE_REPO=owner/repo`) and never points at the upstream
  project. The upstream "Update OwnMemory" and release workflows were removed: they download upstream code
  and would overwrite this fork.
- Removed links that sent users to third-party sites (upstream docs and decrypt page).

**Branding**
- Renamed to ProjectBrain, new logo and favicon (the OwnMemory name/logo are trademarks).
- Internal identifiers (encryption format marker, KV key prefixes, KDF context strings) are unchanged on purpose, so
  the encrypted file format stays compatible with upstream.

**Removed**: `site/` and `design/` (upstream website and logos), `test/shared.test.mjs` (compared against `site/`).

The upstream security write-up is kept as `docs/upstream-security-model.md`; it describes upstream, not this fork.

## 0.3.1: English / Hindi / Hinglish search
- `src/format.ts`: Hindi, Hinglish and Devanagari filler words (and "user", "prefer", "like", "want") no longer count as search
  keywords; words found in more than half of 8+ memories are ignored; the category label (e.g. "preference") matches only as a
  whole word, so "prefer" no longer matches every memory filed under it.
- `src/tools.ts`: `search_memories` takes `also_query` (the same question in the other language); a memory scores as close as its
  closest match to either wording. Server instructions tell Claude to save memories in English with the user's Hindi/Hinglish
  key words in brackets, and to send both languages when searching.

## 0.3.2: search tuning from measured scores
Measured on the live server with `search_memories explain=true` (new debug option that prints each memory's meaning and keyword scores):
- English question vs a memory written in Roman Hinglish only: meaning similarity ~0.42, barely above unrelated memories (~0.30-0.45).
- English question vs a memory in Devanagari: ~0.65. English question vs an English memory with Hinglish words in brackets: ~0.60 (next best ~0.32).
- Adding likely answer words in both languages to `also_query` raised a Hinglish-only match from sim 0.52 / rank score 0.44 to sim 0.58 / 0.72.
Changes: query words of 3 letters or fewer match whole words only ("cat" no longer matches "catalogue"); `also_query` guidance now asks for
likely answer words in both languages; long results are shortened to 600 characters in search (briefs still come in full from
`get_project_brief`).

## 0.3.3: fewer tokens per chat (uses token-saver/)
Measured with the MCP `tools/list` (bytes / 4, an estimate): server instructions 679 -> 477 tokens, tool definitions 2,089 -> 1,890, so ~2,770 -> ~2,370 fixed tokens per chat (-14%).
- `load_core_memories` takes an optional `project`: when the user names a project, its brief arrives in the same call (one tool round trip fewer per project chat).
- `save_project_brief` reports the brief's size and warns above ~1,200 tokens (every chat that loads a brief pays for it).
- `handoff` runs the block through `token-saver/redact.mjs` before it is pasted into another chat or AI.
- `review_memories` also lists the heaviest memories (`token-saver/estimate.mjs`).
- Instructions and tool descriptions shortened; behaviour unchanged.
Not changed: the other `token-saver/` modules (CLAUDE.md checker, log trimmer, file slicer, context meter) read local files and Claude Code transcripts, so they stay a separate CLI.

## 0.3.4: token use report
- `src/usage.ts`: the server counts, per day and tool, how many times a tool ran and an estimate of the size of its reply (bytes / 4). It never stores content. D1 mode only. `review_memories` shows the last 7 days.
- Privacy page mentions the counter. `docs/TOKEN_TEST_HINGLISH.md`: how to measure the effect on a Free plan (server report plus an A/B test).
