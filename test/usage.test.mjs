import assert from "node:assert/strict";
import { test } from "node:test";
import { formatUsage, recordUsage, resultTokens, usageRows } from "../src/usage.ts";

test("resultTokens counts only the text of a tool reply", () => {
	assert.equal(resultTokens({ content: [{ type: "text", text: "x".repeat(400) }] }), 100);
	assert.equal(resultTokens({ content: [{ type: "image", data: "zzzz" }] }), 0);
	assert.equal(resultTokens(null), 0);
	assert.equal(resultTokens({}), 0);
});

test("formatUsage summarises calls and tokens and says when there is nothing", () => {
	assert.match(formatUsage(null), /not available/);
	assert.match(formatUsage([]), /No ProjectBrain replies counted/);
	const text = formatUsage([
		{ tool: "load_core_memories", calls: 3, tokens: 900 },
		{ tool: "search_memories", calls: 2, tokens: 300 },
	]);
	assert.match(text, /5 calls, about 1200 tokens/);
	assert.match(text, /load_core_memories 3 calls ~900 tokens/);
	assert.match(text, /Estimates, not billing/);
});

test("recording and reading usage never throws, even without a database or with a broken one", async () => {
	await recordUsage(undefined, "x", { content: [] });
	assert.equal(await usageRows(undefined), null);
	const broken = { prepare() { throw new Error("db down"); } };
	await recordUsage(broken, "x", { content: [] });
	assert.equal(await usageRows(broken), null);
});

test("recordUsage upserts one row per day and tool", async () => {
	const calls = [];
	const db = {
		prepare(sql) {
			return { bind: (...args) => ({ run: async () => calls.push([sql, args]) }), run: async () => calls.push([sql, []]) };
		},
	};
	await recordUsage(db, "search_memories", { content: [{ type: "text", text: "y".repeat(80) }] });
	const insert = calls.find(([sql]) => sql.startsWith("INSERT INTO tool_usage"));
	assert.ok(insert);
	assert.match(insert[0], /ON CONFLICT\(day, tool\) DO UPDATE/);
	assert.equal(insert[1][1], "search_memories");
	assert.equal(insert[1][2], 20);
});
