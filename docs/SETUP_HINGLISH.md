# ProjectBrain setup guide (Hinglish)

**Kya milega:** Claude ke har naye chat me aapke projects, decisions aur preferences yaad rahenge. Free plan par bhi, phone par bhi.
**Time:** lagbhag 15 minute. **Kharcha:** ₹0 (Cloudflare free plan).
**Zaruri:** ek email, phone, aur 15 minute ka shaanti se time. Sab kuch phone ke browser se ho sakta hai.

> ⚠️ Ek baat pehle: Free plan par Claude me **sirf 1 custom connector** laga sakte ho. Ye slot ProjectBrain ko mil jayega.

---

## Pehle ye 3 cheezein taiyar rakho

1. **GitHub account** (free) aur usme **2-step login (2FA) on**.
2. **Cloudflare account** (free) aur usme bhi **2-step login (2FA) on**.
3. **Password manager ya safe jagah** jahan 3 cheezein save hongi: *owner code*, *passphrase*, *recovery key*. Inhe WhatsApp/Notes me mat rakhna.

> 🔒 Kisi bhi chat me (Claude me bhi) apna GitHub ya Cloudflare token mat paste karna. Agar kabhi karna pada, to kaam ke baad turant revoke kar do.

---

## Step 1: Code apne GitHub me lo

Jo repo link aapko mila hai, use kholo aur **Fork** (ya "Use this template") dabao. Ye repo aapke apne GitHub account me **private** rakho.

✅ Check: aapke GitHub me `projectbrain` naam ka repo dikh raha hai.

## Step 2: Cloudflare par deploy karo

1. Cloudflare dashboard → **Workers & Pages → Create → Import a repository**.
2. GitHub jodo aur `projectbrain` repo chuno. (GitHub app ko sirf isi repo ka access do.)
3. Project name `projectbrain` rehne do. **Build command khaali rakho.** Deploy command `npx wrangler deploy` rehne do.
4. **Enable Preview builds → OFF.**
5. **Protect with Cloudflare Access → OFF rehne do.** (On karoge to Claude server tak pahunch hi nahi paayega aur connector kaam nahi karega. Server ki security uska apna owner code, passkey aur passphrase hai.)
6. **Deploy** dabao.

✅ Check: Build log me "Success" aur Deployments me ek active deployment dikhe. (D1 database apne aap ban jaata hai. Koi KV namespace nahi chahiye.)

## Step 3: Apna URL on karo

Deploy ke baad kabhi-kabhi URL on nahi hota.
1. Worker kholo → **Domains** tab (ya Settings → Domains & Routes).
2. **workers.dev** wali row me **Enable** dabao. Pehli baar subdomain ka naam poochhe to koi naam chun lo.
3. Aapka URL banega: `https://projectbrain.<aapka-subdomain>.workers.dev`

✅ Check: URL kholne par "Your ProjectBrain server is running" wala page aaye.

## Step 4: Owner code banao (secret)

1. Worker → **Settings → Variables and Secrets → Add**.
2. Type: **Secret**, Name: `OWNER_CODE` (bilkul isi spelling me, bade letters me).
3. Value: **12+ characters ka random code**, jo kahin aur use nahi hota. Password manager se banao aur wahin save karo.
4. **Deploy** dabao.

## Step 5: Pehla sign-in kaise hoga (Step 6 ke turant baad karo)

Sign-in **Claude me Connect dabane par** hota hai (Step 6). Jab tak aap sign-in nahi karte, server ki sirf ek chaabi hai: owner code. Isliye Step 4 ke baad der mat lagao.

Connect dabane par ye sab poochha jayega:
1. **Owner code** (Step 4 wala).
2. **Passkey** banao (phone ka fingerprint/lock) ya authenticator app set karo. Aage se sign-in isi se hoga.
3. **Passphrase** banao. Ye sirf aapke browser me rehta hai, server ko kabhi nahi jaata.
4. **Recovery key save karo.** Passphrase aur recovery key **dono** kho gaye to aapki memories koi nahi padh sakta (hum bhi nahi).

## Step 6: Claude me connector jodo

1. Phone ke browser me **claude.ai** kholo. (Settings na dikhe to browser menu me "Desktop site" on karo.)
2. **Settings → Connectors → Add custom connector.**
3. Name: `ProjectBrain`. URL: `https://projectbrain.<aapka-subdomain>.workers.dev/mcp`
4. **Connect** dabao aur Step 5 ke hisaab se sign-in, passkey aur passphrase set karo.
5. Connector ke tool permissions me **Always allow** karo. (Delete wale tool ko "approval" par chhod sakte ho.)

Web par jodne ke baad ye Claude phone app me bhi dikhta hai.

## Step 7: Claude ko batao ki ProjectBrain use kare (SKIP MAT KARNA)

Sabse zaruri step. Iske bina Claude connector ko ignore karke apni purani built-in memory se kaam chalata hai, aur lagta hai ki "kuch kaam nahi kar raha".

1. Apne ProjectBrain page par step 3 ka text **Copy instructions** se copy karo.
2. Claude → **Settings → Instructions for Claude** (personal preferences wali jagah) me paste karke save karo.

---

## 5 minute ka test (zaroor karo)

1. **Naya chat** kholo. Message box ke **+** me ProjectBrain on hai ya nahi dekho. Likho:
   `ProjectBrain ke list_projects se projects dikhao`
   → Chat me "Used ProjectBrain integration" jaisa tool-call dikhna chahiye. Abhi "No project briefs yet" aana theek hai.
2. Likho: `Test project ka brief save karo: Goal: connector check karna. Status: setup done. Next: naye chat me load karke dekhna.`
3. **Naya chat** kholo aur sirf likho: `Test project par kaam karna hai.`
   → Claude ko brief khud load karke goal batana chahiye. Agar aisa hua, **setup poora hai.** 🎉

---

## Roz ka use

- **Naya project shuru:** bas project ka naam bolo ("English course par kaam karna hai"). Claude brief load kar lega.
- **Progress save:** "save progress" bolo. Claude project ka brief update kar dega (purane versions history me rehte hain).
- **Dusre chat ya AI me le jana:** "is project ka handoff do". Claude ek copy-paste block dega.
- **Bhasha:** Hindi, Hinglish ya English me baat karo. Claude memories English me likhta hai aur aapke Hindi/Hinglish shabd bracket me rakhta hai, taaki kisi bhi bhasha me search kaam kare.

---

## Dikkat aaye to

| Problem | Kya karna hai |
|---|---|
| Deploy ke baad URL nahi dikh raha | Step 3: Domains me **workers.dev → Enable** |
| Page par "owner code missing" jaisa error | Step 4: `OWNER_CODE` secret banao (12+ characters) aur dobara Deploy karo |
| Claude connector call hi nahi karta, purani memory se jawab deta hai | Step 7 (instructions paste) check karo. Chat ke **+** me ProjectBrain **on** hai ya nahi dekho. Message me seedha likho: `ProjectBrain ke get_project_brief se ... brief load karo` |
| "Connect" par error | Cloudflare Access **OFF** hai? Connector URL `/mcp` par khatam hota hai? |
| Claude Free plan: "connector add nahi ho raha" | Free plan par sirf 1 custom connector chalta hai. Pehle wala hata do |
| Claude me ProjectBrain par "Sign-in expired" | Settings → Connectors → ProjectBrain → **Reconnect**: owner code, passkey aur passphrase dobara daalo. Isse pehle jo bola gaya wo ProjectBrain me save nahi hua, to wo baatein dobara bol do. Kaaran jaanne ke liye Cloudflare → Worker → **Observability/Logs** me `oauth_error` search karo, wahan `reason` likha hota hai. Dhyan rahe: `OWNER_CODE` badalne se bhi sab connections band ho jaate hain. |
| Passphrase bhool gaye | Recovery key se unlock karo. Dono nahi hain to data wapas nahi aa sakta |
| Owner code bhool gaye / leak ho gaya | Cloudflare me `OWNER_CODE` naya karke Deploy karo (purane sign-in band ho jaate hain) |
| Search me purani memory nahi mil rahi | Claude se bolo: "Hinglish aur English dono me search karo" |

---

## Security ke niyam (zaroor padho)

- Memories **encrypted** rehti hain, par Claude ko aur server ko save/search ke time plain text dikhta hai (jaise chat me).
- Passwords, API keys, card numbers memory me mat daalo.
- GitHub aur Cloudflare par **2FA** rakho. In accounts ka access kisi ko mat do: jiske paas inka access hai wo server ka code badal sakta hai.
- Tokens kisi chat me paste mat karo. Pada bhi to kaam ke baad revoke karo.
- Ye abhi **alpha** hai aur kisi independent security audit se nahi guzra. Bahut sensitive jaankari (bank, health, ID) iske bharose mat rakho.
