import assert from "node:assert/strict";
import { test } from "node:test";
import { briefTitle, briefs, findBrief, handoffText, isBrief, projectName, relatedMemories } from "../src/projects.ts";

const base = { source: "claude", created: "2026-12-01T00:00:00.000Z" };
const mk = (id, title, content, updated, category = "project") => ({ ...base, id, title, category, content, updated });

const memories = [
	mk("1", briefTitle("English Course"), "Goal: 30 day course.", "2026-12-05T00:00:00.000Z"),
	mk("2", briefTitle("Reel App"), "Goal: story to reel.", "2026-12-08T00:00:00.000Z"),
	mk("3", "Razorpay plan", "English Course access is paid via Razorpay.", "2026-12-07T00:00:00.000Z", "work"),
	mk("4", "Likes tea", "Drinks tea", "2026-12-01T00:00:00.000Z", "preference"),
	mk("5", "Brief: not a project category", "x", "2026-12-01T00:00:00.000Z", "work"),
];

test("only project-category memories titled Brief: are briefs, newest first", () => {
	assert.equal(isBrief(memories[0]), true);
	assert.equal(isBrief(memories[4]), false);
	assert.deepEqual(briefs(memories).map((m) => m.id), ["2", "1"]);
	assert.equal(projectName(memories[0]), "English Course");
});

test("findBrief matches ignoring case and spacing, and falls back to a unique partial match", () => {
	assert.equal(findBrief(memories, "  english   COURSE ").brief.id, "1");
	assert.equal(findBrief(memories, "reel").brief.id, "2");
	const none = findBrief(memories, "banner");
	assert.equal(none.brief, null);
	assert.deepEqual(none.candidates.map((m) => m.id), ["2", "1"]);
	assert.equal(findBrief(memories, "").brief, null);
});

test("two partial matches are not guessed between", () => {
	const two = [...memories, mk("6", briefTitle("English Speaking App"), "x", "2026-12-09T00:00:00.000Z")];
	const r = findBrief(two, "english");
	assert.equal(r.brief, null);
	assert.deepEqual(r.candidates.map((m) => m.id).sort(), ["1", "6"]);
});

test("handoff includes the brief and related notes but not other briefs", () => {
	const related = relatedMemories(memories, "English Course");
	assert.deepEqual(related.map((m) => m.id), ["3"]);
	const text = handoffText(memories[0], related);
	assert.match(text, /PROJECT HANDOFF: English Course/);
	assert.match(text, /Goal: 30 day course\./);
	assert.match(text, /Razorpay plan/);
	assert.doesNotMatch(text, /Reel App/);
});

test("a long brief gets a size warning, a short one just its size", async () => {
	const { briefSizeNote } = await import("../src/projects.ts");
	assert.match(briefSizeNote("Goal: short."), /about \d+ tokens\)/);
	assert.match(briefSizeNote("x".repeat(6000)), /shorten it/);
});

test("handoff hides secret-like text before it is pasted elsewhere", async () => {
	const { safeHandoff } = await import("../src/projects.ts");
	const brief = mk("9", briefTitle("Site"), "Goal: ship. Deploy token is github_pat_" + "A".repeat(40) + " keep it.", "2026-12-08T00:00:00.000Z");
	const text = safeHandoff(brief, []);
	assert.doesNotMatch(text, /github_pat_A{10}/);
	assert.match(text, /REDACTED/);
	assert.match(text, /1 secret-like item hidden/);
	assert.doesNotMatch(safeHandoff(memories[0], []), /hidden/);
});
