import assert from "node:assert/strict";
import { test } from "node:test";
import { fromMarkdown, looksLikeSecret, searchMemories, toMarkdown } from "../src/format.ts";

const base = { source: "claude", created: "2026-10-01T00:00:00.000Z", updated: "2026-10-01T00:00:00.000Z" };

test("markdown round-trips, including quotes and newlines in titles", () => {
	const m = { ...base, title: 'Says "hi": often', category: "preference", content: "Line one\n\nLine two" };
	assert.deepEqual(fromMarkdown("abc", toMarkdown(m)), { id: "abc", ...m });
});

test("search finds English words and Chinese phrases without spaces", () => {
	const memories = [
		{ ...base, id: "1", title: "Tea", category: "preference", content: "喜欢喝乌龙茶，不喝咖啡" },
		{ ...base, id: "2", title: "Job", category: "work", content: "Works as a data engineer in Lisbon" },
		{ ...base, id: "3", title: "Pet", category: "profile", content: "Has a cat named Mochi" },
	];
	assert.deepEqual(searchMemories(memories, "lisbon engineer", 5).map((m) => m.id), ["2"]);
	assert.deepEqual(searchMemories(memories, "乌龙茶", 5).map((m) => m.id), ["1"]);
	assert.deepEqual(searchMemories(memories, "喝什么茶", 5).map((m) => m.id), ["1"]);
	assert.deepEqual(searchMemories(memories, "mochi", 5).map((m) => m.id), ["3"]);
	assert.equal(searchMemories(memories, "", 2).length, 2);
});

test("secret detection catches credentials but not ordinary facts", () => {
	assert.ok(looksLikeSecret("my password is hunter22"));
	assert.ok(looksLikeSecret("API key sk-abcdefghijklmnopqrstuvwx"));
	assert.ok(looksLikeSecret("密码是 123456"));
	assert.ok(looksLikeSecret("card 4111 1111 1111 1111"));
	assert.ok(!looksLikeSecret("Prefers window seats on long flights"));
	assert.ok(!looksLikeSecret("Uses a password manager for everything"));
});

test("duplicates: same or nearly the same wording, not different facts", async () => {
	const { findDuplicate, duplicateGroups } = await import("../src/format.ts");
	const m = (id, content) => ({ ...base, id, title: "", category: "preference", content });
	const memories = [m("1", "Prefers oolong tea over coffee."), m("2", "喜欢喝乌龙茶，不喝咖啡。"), m("3", "Works as a data engineer in Lisbon")];
	assert.equal(findDuplicate(memories, "prefers oolong tea over coffee")?.id, "1");
	assert.equal(findDuplicate(memories, "Prefers oolong tea over coffees.")?.id, "1");
	assert.equal(findDuplicate(memories, "喜欢喝乌龙茶,不喝咖啡")?.id, "2");
	assert.equal(findDuplicate(memories, "Prefers green tea over coffee."), undefined);
	assert.equal(findDuplicate(memories, "Works as a data scientist in Lisbon"), undefined);
	const groups = duplicateGroups([...memories, m("4", "Prefers oolong tea over coffee")]);
	assert.deepEqual(groups.map((g) => g.map((x) => x.id)), [["1", "4"]]);
});

test("history survives the round trip and shows the last earlier version", async () => {
	const { fromMarkdown, toMarkdown, describe } = await import("../src/format.ts");
	const m = {
		...base,
		title: "Home",
		category: "profile",
		content: "Lives in Austin.",
		history: [{ content: "Lives in Lisbon.", until: "2026-09-01T00:00:00.000Z" }],
	};
	const back = fromMarkdown("h1", toMarkdown(m));
	assert.deepEqual(back.history, m.history);
	assert.match(describe(back), /Before 2026-09-01: Lives in Lisbon\./);
	assert.equal(fromMarkdown("h2", toMarkdown({ ...m, history: undefined })).history, undefined);
});

test("hybrid search ranks by meaning, keeps keyword hits, drops unrelated memories", async () => {
	const { hybridSearch } = await import("../src/format.ts");
	const m = (id, content) => ({ ...base, id, title: "", category: "preference", content });
	const memories = [m("tea", "Prefers oolong tea over coffee."), m("job", "Works as a data engineer."), m("cat", "Has a cat named Mochi.")];
	// "What do I like to drink?" shares no keywords with the tea memory; meaning finds it.
	const sims = new Map([["tea", 0.71], ["job", 0.32], ["cat", 0.28]]);
	assert.deepEqual(hybridSearch(memories, "What do I like to drink?", sims, 5).map((x) => x.id), ["tea"]);
	// A keyword hit stays even when its meaning score is low.
	assert.deepEqual(hybridSearch(memories, "Mochi", new Map([["cat", 0.2]]), 5).map((x) => x.id), ["cat"]);
	// Without any similarity scores it behaves like keyword search.
	assert.deepEqual(hybridSearch(memories, "engineer", new Map(), 5).map((x) => x.id), ["job"]);
});

test("search: filler and very common words do not outrank the memory that is actually meant", async () => {
	const { hybridSearch, informativeTerms } = await import("../src/format.ts");
	const mk = (id, category, content, title = "") => ({ ...base, id, title, category, content });
	const memories = [
		mk("chai", "other", "Mujhe subah jaldi uthkar adrak wali chai peena pasand hai, coffee kam pasand hai.", "chai"),
		mk("u1", "preference", "The user uses ProjectBrain as their long-term memory and wants projects saved."),
		mk("u2", "preference", "The user writes in Hinglish and English and likes verified output."),
		mk("u3", "preference", "The user prefers zero-manual-step automation."),
		mk("u4", "project", "The user is building a lead CRM for small Indian businesses."),
		mk("u5", "work", "The user sells digital products on a website."),
		mk("u6", "work", "The user runs a salon banner project for a customer."),
		mk("u7", "profile", "The user lives in Jaipur."),
		mk("u8", "profile", "The user is the founder of GetDigitals."),
	];
	// Meaning similarity is only slightly higher for the right memory, as with cross-language queries.
	const sims = new Map(memories.map((m) => [m.id, m.id === "chai" ? 0.55 : 0.5]));
	const query = "which hot drink does the user prefer in the morning";
	assert.equal(hybridSearch(memories, query, sims, 3)[0].id, "chai");
	// "user" is dropped and the label "preference" is not matched by the word "prefer".
	assert.deepEqual(informativeTerms(memories, ["user", "prefer", "drink"]), ["prefer", "drink"]);
});

test("search: Hinglish and Hindi filler words are ignored, real words still match", async () => {
	const { searchMemories } = await import("../src/format.ts");
	const mk = (id, content) => ({ ...base, id, title: "", category: "other", content });
	const memories = [
		mk("a", "Mera business digital products bechna hai aur payment UPI se hota hai."),
		mk("b", "Mera ghar Jaipur me hai aur mera shehar bahut garam hai."),
		mk("c", "मेरा काम वीडियो एडिटिंग का है और मुझे चाय पसंद है।"),
	];
	assert.deepEqual(searchMemories(memories, "mera kya hai aur kaun sa hai ghar", 5).map((m) => m.id), ["b"]);
	assert.deepEqual(searchMemories(memories, "मुझे क्या पसंद है चाय", 5).map((m) => m.id), ["c"]);
	assert.deepEqual(searchMemories(memories, "payment kaise hota hai", 5).map((m) => m.id), ["a"]);
});

test("search: the category label matches only as a whole word", async () => {
	const { searchMemories } = await import("../src/format.ts");
	const memories = [
		{ ...base, id: "w", title: "", category: "work", content: "Edits videos" },
		{ ...base, id: "p", title: "", category: "preference", content: "Likes tea" },
	];
	assert.deepEqual(searchMemories(memories, "work", 5).map((m) => m.id), ["w"]);
	assert.deepEqual(searchMemories(memories, "wor", 5).map((m) => m.id), []);
});

test("rankMemories reports scores and agrees with hybridSearch about what is shown", async () => {
	const { rankMemories, hybridSearch } = await import("../src/format.ts");
	const mk = (id, content) => ({ ...base, id, title: "", category: "other", content });
	const memories = [mk("a", "Mere paas ek billi hai jiska naam Moti hai."), mk("b", "Likes ginger tea."), mk("c", "Lives in Jaipur.")];
	const sims = new Map([["a", 0.45], ["b", 0.3], ["c", 0.2]]);
	const ranked = rankMemories(memories, "billi ka naam", sims);
	assert.equal(ranked[0].m.id, "a");
	assert.equal(ranked[0].relevant, true);
	assert.ok(ranked[0].kw > 0 && ranked[0].sim === 0.45);
	assert.deepEqual(hybridSearch(memories, "billi ka naam", sims, 5).map((m) => m.id), ["a"]);
	// Without a keyword match, a sim below the bar is hidden but still ranked, which is what explain shows.
	const weak = rankMemories(memories, "cat name", sims);
	assert.equal(weak.find((r) => r.m.id === "a").relevant, false);
});

test("search: a short query word matches whole words only, longer words still start-match", async () => {
	const { searchMemories } = await import("../src/format.ts");
	const mk = (id, content) => ({ ...base, id, title: "", category: "other", content });
	const memories = [
		mk("cat", "Has a cat named Moti."),
		mk("catalogue", "Product catalogue add and edit gates."),
		mk("team", "Supports the team Rajasthan Royals."),
		mk("tea", "Likes ginger tea in the morning."),
		mk("prefers", "He prefers zero manual steps."),
	];
	assert.deepEqual(searchMemories(memories, "cat", 5).map((m) => m.id), ["cat"]);
	assert.deepEqual(searchMemories(memories, "tea", 5).map((m) => m.id), ["tea"]);
	assert.deepEqual(searchMemories(memories, "cats", 5).map((m) => m.id), []);
	assert.deepEqual(searchMemories(memories, "manu", 5).map((m) => m.id), ["prefers"]);
	assert.deepEqual(searchMemories(memories, "catalog", 5).map((m) => m.id), ["catalogue"]);
});
