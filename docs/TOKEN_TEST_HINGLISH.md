# ProjectBrain token test (Hinglish)

**Sawal:** ProjectBrain lagane se Claude Free plan ki limit kitni tezi se khatam hoti hai?
**Seedhi baat:** hum Claude ki limit ko bahar se naap nahi sakte. Isliye 2 cheezein naapte hain:
1. **Server ki taraf se (pakka):** ProjectBrain ne chats me kitne tokens daale.
2. **Tumhari taraf se (A/B test):** same kaam ko ProjectBrain ke saath aur bina ke karke dekho ki limit kab aati hai.

---

## Part 1: ProjectBrain ne kitna kharch kiya (1 minute)

Kisi bhi chat me likho:

`ProjectBrain ke review_memories se report dikhao.`

Report me ye line aayegi: *"ProjectBrain replies in the last 7 days: N calls, about T tokens (tool-wise)..."*, saath me *"Each chat that uses ProjectBrain also pays about 2400 tokens once"*.

- **Gintee shuru hui hai deploy ke baad se.** Pehle ke chats count nahi hote.
- Ye **andaza** hai (bytes ÷ 4), billing nahi. Hindi (Devanagari) ke liye asli tokens isse zyada honge.
- Sirf tool ka naam, kitni baar chala, aur reply ka size store hota hai. Tumne kya likha ya save kiya, wo nahi.

## Part 2: A/B test (2 din, 20 minute)

Free plan ki limit tokens par chalti hai (messages par nahi), isliye **same 8 messages** dono baar bhejne hain. Sabse zaruri: dono din **naye chats** me, aur din ki shuruaat me (limit reset ke baad).

**Din 1: bina ProjectBrain.** Settings → Connectors me ProjectBrain **off**, aur chat ke **+** me bhi off.
**Din 2: ProjectBrain ke saath.** Connector **on**, instructions wale preferences wahi.

Har din ye 8 messages ek ke baad ek, **ek hi naye chat** me bhejo:

1. `Mujhe ek 3 line ka Instagram caption likh do: chai ki dukaan ke liye.`
2. `Ise thoda funny banao.`
3. `English me translate karo.`
4. `Is caption ke liye 5 hashtags do.`
5. `Ab ek WhatsApp status ka text likho: diwali sale ke liye.`
6. `Isme emoji add karo.`
7. `Ek line me summary do ki aaj humne kya kya banaya.`
8. `ProjectBrain project par kaam karna hai.` (Din 1 me ye message bhi bhejo, par wo bina connector ke jawab dega.)

**Har din likho:**
- 8 messages ke baad "5-hour limit" ka percent (screenshot lo agar dikhe).
- Agar limit pehle hi aa gayi, to kaunse message par.
- Part 1 wali report (sirf Din 2).

## Result kaise padhna hai

- Agar dono din limit lagbhag same % par hai (±10%): ProjectBrain ka asar chhota hai.
- Agar Din 2 me limit bahut jaldi aayi: ProjectBrain bhaari hai. Part 1 ki report me dekho ki kaunsa tool sabse zyada token deta hai (aksar `load_core_memories` ya brief). Phir brief chhota karo ya usage kam karo.

## Ye test kitna bharose ka hai

- **Sirf 1 din, 1 account.** Limit ka hisaab Claude ke traffic aur model par bhi nirbhar hai. Isse pakka sabut mat samjho, ek indication samjho.
- Behtar ho to har din ko 2-3 baar dohrao aur average lo.
- Messages me tool-call hone se jawab thoda lamba ho sakta hai. Wo bhi ProjectBrain ka hissa hai.
