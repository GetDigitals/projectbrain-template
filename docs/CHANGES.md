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

## 0.3.5: fewer reconnects, smaller lists
- `src/index.ts`: access tokens now last 12 hours instead of 1 (Claude swaps them with the refresh token, and each swap is a chance for a hiccup that Claude shows as "Sign-in expired"; the 90-day refresh token is the real credential). `onError` logs `{oauth_error, status, category, reason}` (never a token or memory text) to the Worker logs, so the next disconnect can be traced.
- `list_memories`: default 10 instead of 20, and long memories/briefs are shortened to 600 characters like in search. (One unlimited call used ~9,000 tokens, 90% of everything ProjectBrain sent in a week.)
- The instruction text the wizard shows now also tells Claude to say so in one line when ProjectBrain is disconnected, and to save what was said in the meantime once it is back.
- Setup guide: troubleshooting row for "Sign-in expired".
Why connections end is not proven: the server only drops a connection when the grant is missing, the refresh token no longer matches, or `OWNER_CODE` changed. Run the next failure past the `oauth_error` log line.

## Disconnect investigation (13-14 Dec)
- Log: `token request failed: 400 invalid_grant Grant not found` at 11:45 UTC on 13 Dec, 2.5 minutes before the next deploy, so the grant was already gone.
- `/memories` on 14 Dec 06:18 IST: one connection ("Claude", made 06:11), sign-in method still set up, so OWNER_CODE did not change and the sign-in record is intact.
- Open question: do deploys drop the grants? `wrangler.jsonc` binds KV without an id (D1 is found by name). Test: note the connection list, push a docs-only commit, and look again after the build.

## 0.4.0: connections no longer drop on a deploy
Cause (confirmed by a docs-only deploy at 06:24 IST on 14 Dec, 13 minutes after a reconnect: Claude showed "Sign-in expired"): `wrangler.jsonc` bound KV with no id, so after a deploy the new version did not find the namespace that held the connections (`Grant not found`), while the D1 database, which is bound by name, kept all memories.
- `src/kv.ts`: the OAuth library's storage (connections, tokens, sign-in records, rate-limit counters, update cache) now lives in a D1 table (`oauth_kv`) behind the same get/put/delete/list interface. `src/index.ts` hands it to the provider; the KV binding is removed from `wrangler.jsonc`. D1 is strongly consistent and is found by name on every deploy.
- `scripts/merge-wrangler.mjs`: the KV id is optional now (an old one is dropped).
- Drive storage mode (no D1) is not supported in this fork.
- **After this deploy every client has to connect once more**: the old connections lived in the old KV namespace. The old namespace can be deleted in the Cloudflare dashboard.
