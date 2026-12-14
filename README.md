# ProjectBrain

Claude (web + mobile) ko aapke **projects yaad rakhwane** ke liye ek chhota private memory server.
Aapke Cloudflare account par chalta hai (free plan), memories encrypted rehti hain, aur Claude ke **custom connector** se judta hai
(Free plan par bhi 1 custom connector allowed hai).

Fork of [OwnMemory](https://github.com/ownmemoryhq/ownmemory) (Apache-2.0). Changes: [docs/CHANGES.md](docs/CHANGES.md).
**Status: v0.4.0 (alpha). Independent security audit nahi hua hai.**

## Sabse aasan setup (3 step, ~10 minute)

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/GetDigitals/projectbrain-template)

1. Free **GitHub** aur **Cloudflare** account banao, dono me **2FA on**. Upar wala button dabao; `OWNER_CODE` poochhe to 12+ characters ka random code do.
2. Deploy ke baad Worker → **Domains → workers.dev → Enable**. **Cloudflare Access ON mat karna.**
3. Claude → Settings → Connectors → **Add custom connector** → `https://<aapka-worker>/mcp`, phir sign-in, passkey, passphrase set karo aur **recovery key save karo**.

Code banane aur server check karne ke liye helper: **https://getdigitals.in/projectbrain-setup/** (code sirf aapke browser me banta hai).
Poori guide: [docs/SETUP_HINGLISH.md](docs/SETUP_HINGLISH.md). Ye alpha hai, independent security audit nahi hua.

## Kya milta hai
- Normal memory: `save_memory`, `search_memories`, `update_memory`, ... (upstream jaisa).
- **Project Brain** (naya): har project ka ek living brief — goal, status, decisions, key details, next steps.
  - `list_projects`, `get_project_brief`, `save_project_brief`, `handoff`
  - Naye chat me bas project ka naam bolo; Claude brief load kar lega. "Save progress" bolo to brief update ho jata hai.
  - `handoff` ek copy-paste block deta hai jo kisi bhi dusre chat/AI me chal sakta hai.

## Token saver helpers
`token-saver/` me token/context bachane ke chhote modules aur CLI hain (CLAUDE.md checker, log trimmer, file slicer, secret redactor, context meter). Dekho [token-saver/README.md](token-saver/README.md).

## Setup (Hinglish, ~15 minute)
**Poori step-by-step guide (steps, test aur dikkat ka hal): [docs/SETUP_HINGLISH.md](docs/SETUP_HINGLISH.md)**. Chhota version:

1. Cloudflare par free account banao aur **2-step login (2FA) on karo**. GitHub par bhi 2FA on karo.
2. Cloudflare Dashboard → **Workers & Pages → Create → Import a repository** → is repo ko choose karo → Deploy.
   (D1 database apne aap ban jaata hai. Connections bhi usi D1 me rehte hain, isliye deploy karne par Claude ka connection nahi tootta.)
3. Worker → **Settings → Variables and Secrets** me `OWNER_CODE` banao: 12+ characters ka random code (password manager se).
4. Worker ka URL kholo (`https://<name>.<account>.workers.dev`) aur **turant** sign-in karo: passkey ya authenticator app set karo,
   phir passphrase banao. **Recovery key save karo** — passphrase aur recovery key dono kho gaye to memories koi nahi padh sakta.
5. Claude → Settings → Connectors → **Add custom connector** → URL: `https://<your-worker>/mcp`.
6. Claude → Settings me "Instructions for Claude" me setup page wala text paste karo (wizard dikha deta hai).
7. Connector ke tools ko **Always allow** karo (Delete ko approval par chhod sakte ho).

## Security notes (zaroor padho)
- Memory server ko save/search ke time plain text dikhta hai; Claude/Anthropic ko bhi (chat ki tarah).
  Search-by-meaning ke liye text aapke hi Cloudflare Workers AI ko jaata hai; band karne ke liye secret `SEMANTIC_SEARCH=off`.
- Pehle sign-in se pehle sirf owner code kaafi hai — deploy karte hi sign-in karo.
- Cloudflare ya GitHub account hack hua to attacker server ka code badal sakta hai. 2FA lagao, access share mat karo.
- Passwords, API keys, card numbers memory me mat daalo (server refuse karta hai, par yeh pattern-based filter hai).
- Updates: aapka server tabhi badalta hai jab aap code badlo. Optional notice ke liye `UPDATE_REPO=owner/repo` set karo.

## English
ProjectBrain is a self-hosted MCP memory server on Cloudflare Workers (free tier), end-to-end encrypted with a key only your passphrase
unlocks, with per-project briefs for Claude on web and mobile. See `docs/upstream-security-model.md` for the (upstream) threat model.

## Development
`npm ci && npm test && npx tsc --noEmit` — `npm run dev` for local Worker.
