# token-saver

Claude ke lambe chats me token/context bachane ke chhote helper modules. Pure JavaScript (ESM), koi dependency nahi, sab local chalta hai, kuch server par nahi jaata.
Node 18+ ya browser (bundler ke saath) dono me chalega.

> Ye ek helper hai, jaadu nahi. Pehle `meter` se naapo, phir badlo. Token ginti andaza hai (bytes ÷ 4), asli billing nahi.

## Modules (`import { … } from "./token-saver/index.mjs"`)

| Function | Kaam |
|---|---|
| `estimateTokens(text)` / `rankByTokens([{name,text}])` | Kitna token lagega + sabse bhaari cheez kaunsi |
| `checkClaudeMd(text, {maxBytes=2048})` | CLAUDE.md size check, sections ranked, kya alag file me bhejna hai |
| `trimLog(text, {context, maxLines})` | Log me se sirf error/warning/stack rakho, repeat lines collapse. Lossy: debug ke time original rakho |
| `sectionMap(text, filename)` | Badi file (html/md/js/ts/py) ka section map + line ranges, taaki poori file na padhni pade |
| `redactSecrets(text)` | API key, GitHub token, JWT, private key, card (Luhn), `password=...` mask. Pattern based: guarantee nahi |
| `parseTranscript(jsonl)` → `contextMeter(events,{windowSize})` | Claude Code session (`~/.claude/projects/**/*.jsonl`) se chat kitni bhari hai, 60/70/85% par advice |
| `findWaste(events)` | Ek file baar-baar padhi gayi? Sabse bade tool results kaunse? |

## CLI
```
node token-saver/cli.mjs estimate index.html
node token-saver/cli.mjs claudemd CLAUDE.md
node token-saver/cli.mjs slice index.html          # section map
node token-saver/cli.mjs trim build.log
node token-saver/cli.mjs redact handoff.txt
node token-saver/cli.mjs meter ~/.claude/projects/<proj>/<session>.jsonl --window=200000
```
`-` ka matlab stdin.

## Handoff ke saath use
ProjectBrain ka `handoff` tool naye chat ke liye brief deta hai. Use paste karne se pehle `redactSecrets` chalao.

## Limits
- `meter` Claude Code ke transcript format par tika hai; version badle to format badal sakta hai (unknown lines skip hoti hain).
- `contextMeter` ka window default 200000 hai; apne model ke hisaab se `--window=` do.
- Ye claude.ai app ke chats ko nahi padhta, sirf Claude Code logs aur aapke paste kiye text ko.

Tests: `npm test` (file: `test/token-saver.test.mjs`).
