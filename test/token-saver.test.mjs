import assert from "node:assert/strict";
import { test } from "node:test";
import { checkClaudeMd, contextMeter, estimateTokens, findWaste, parseTranscript, rankByTokens, redactSecrets, sectionMap, trimLog } from "../token-saver/index.mjs";

test("estimateTokens is bytes/4 rounded up and counts UTF-8 bytes", () => {
	assert.equal(estimateTokens(""), 0);
	assert.equal(estimateTokens("abcd"), 1);
	assert.equal(estimateTokens("abcde"), 2);
	assert.equal(estimateTokens("नमस्ते"), 5); // 18 bytes
	assert.deepEqual(rankByTokens([{ name: "a", text: "x".repeat(40) }, { name: "b", text: "x".repeat(120) }]).map((r) => [r.name, r.share]), [["b", 75], ["a", 25]]);
});

test("checkClaudeMd flags oversize files and names the biggest section", () => {
	const big = `# T\nintro\n## Small\nx\n## Huge\n${"long line of rules ".repeat(200)}\n`;
	const r = checkClaudeMd(big, { maxBytes: 500 });
	assert.equal(r.ok, false);
	assert.equal(r.sections[0].heading, "Huge");
	assert.ok(r.suggestions.some((s) => s.includes('"Huge"')));
	assert.equal(checkClaudeMd("# a\nshort\n").ok, true);
});

test("trimLog keeps errors with context, drops noise, collapses repeats", () => {
	const noise = Array.from({ length: 50 }, (_, i) => `ok line ${i}`);
	const log = [...noise.slice(0, 25), "Error: boom", "  at foo (a.js:1)", ...noise.slice(25), "same", "same", "same", "end"].join("\n");
	const r = trimLog(log, { context: 1, keepHead: 1, keepTail: 1 });
	assert.ok(r.text.includes("Error: boom") && r.text.includes("at foo"));
	assert.ok(!r.text.includes("ok line 10"));
	assert.ok(r.text.includes("skipped"));
	assert.ok(r.keptLines < r.originalLines / 2);
	const rep = trimLog("a\nb\nb\nb\nb\nc", { keepHead: 6 });
	assert.ok(rep.text.includes("repeated 3 more times"));
});

test("sectionMap finds html comment sections, md headings and js functions with line ranges", () => {
	const html = "<body>\n<!-- ========== HERO ========== -->\n<section>a</section>\n<!-- ========== FAQ ========== -->\n<section>b</section>\n";
	const h = sectionMap(html, "index.html");
	assert.deepEqual(h.sections.map((s) => [s.label, s.start, s.end]), [["HERO", 2, 3], ["FAQ", 4, 6]]);
	const md = sectionMap("# A\nx\n## B\ny\n", "x.md");
	assert.deepEqual(md.sections.map((s) => s.label), ["A", "B"]);
	const js = sectionMap("export function foo() {}\nconst bar = (a) => a;\nclass Baz {}\n", "x.mjs");
	assert.deepEqual(js.sections.map((s) => s.label), ["foo", "bar", "Baz"]);
	assert.equal(sectionMap("nothing", "x.txt").sections.length, 0);
});

test("redactSecrets masks keys, tokens, key=value and valid cards but not normal numbers", () => {
	const input = [
		"key sk-abcdefghijklmnopqrstuvwxyz123456",
		"gh ghp_" + "a".repeat(36),
		"password: hunter22secret",
		"card 4111 1111 1111 1111",
		"order 1234567890123 not a card",
		"phone 9876543210",
	].join("\n");
	const r = redactSecrets(input);
	assert.ok(!r.text.includes("sk-abc") && !r.text.includes("ghp_") && !r.text.includes("hunter22") && !r.text.includes("4111"));
	assert.ok(r.text.includes("1234567890123") && r.text.includes("9876543210"));
	assert.ok(r.redactions >= 4);
});

test("contextMeter uses the last assistant turn and escalates by percent", () => {
	const mk = (ctx) => JSON.stringify({ type: "assistant", message: { usage: { input_tokens: 10, cache_read_input_tokens: ctx, cache_creation_input_tokens: 0, output_tokens: 5 } } });
	const ev = parseTranscript(["not json", mk(1000), mk(130000)].join("\n"));
	const m = contextMeter(ev);
	assert.equal(m.turns, 2);
	assert.equal(m.percent, 65);
	assert.equal(m.status, "warn");
	assert.equal(contextMeter(parseTranscript(mk(150000))).status, "high");
	assert.equal(contextMeter(parseTranscript(mk(190000))).status, "critical");
	assert.equal(contextMeter([]).status, "ok");
});

test("findWaste reports files read repeatedly and biggest tool results", () => {
	const use = (id, path) => JSON.stringify({ type: "assistant", message: { content: [{ type: "tool_use", id, name: "Read", input: { file_path: path } }] } });
	const res = (id, text) => JSON.stringify({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: id, content: text }] } });
	const ev = parseTranscript([use("1", "/a.html"), res("1", "x".repeat(4000)), use("2", "/a.html"), res("2", "y"), use("3", "/a.html"), use("4", "/b.js")].join("\n"));
	const w = findWaste(ev);
	assert.deepEqual(w.repeatedReads, [{ file: "/a.html", count: 3 }]);
	assert.equal(w.biggestResults[0].tokens, 1000);
	assert.equal(w.toolCalls[0].name, "Read");
});
