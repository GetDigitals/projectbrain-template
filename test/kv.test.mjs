import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { D1Kv, withStableKv } from "../src/kv.ts";

// A tiny D1 look-alike over node:sqlite, enough for D1Kv.
function fakeD1() {
	const sqlite = new DatabaseSync(":memory:");
	const prepare = (sql) => {
		const stmt = sqlite.prepare(sql);
		const make = (args) => ({
			run: async () => (stmt.run(...args), { success: true }),
			first: async () => stmt.get(...args) ?? null,
			all: async () => ({ results: stmt.all(...args) }),
		});
		return { ...make([]), bind: (...args) => make(args) };
	};
	return { prepare, sqlite };
}

test("get returns what put stored, as text or json, and null for a missing key", async () => {
	const kv = new D1Kv(fakeD1());
	await kv.put("a", JSON.stringify({ x: 1 }));
	assert.deepEqual(await kv.get("a", { type: "json" }), { x: 1 });
	assert.deepEqual(await kv.get("a", "json"), { x: 1 });
	assert.equal(await kv.get("a"), '{"x":1}');
	assert.equal(await kv.get("missing"), null);
});

test("expired keys are gone; putting again without an expiry keeps the key for good", async () => {
	const db = fakeD1();
	const kv = new D1Kv(db);
	await kv.put("t", "1", { expirationTtl: 3600 });
	assert.equal(await kv.get("t"), "1");
	db.sqlite.prepare("UPDATE oauth_kv SET exp = ? WHERE k = 't'").run(Math.floor(Date.now() / 1000) - 5);
	assert.equal(await kv.get("t"), null);
	assert.deepEqual((await kv.list({ prefix: "t" })).keys, []);
	await kv.put("t", "2", { expirationTtl: 60 });
	await kv.put("t", "3");
	assert.equal(db.sqlite.prepare("SELECT exp FROM oauth_kv WHERE k = 't'").get().exp, null);
	await kv.put("abs", "x", { expiration: Math.floor(Date.now() / 1000) + 90 * 86400 });
	assert.equal(await kv.get("abs"), "x");
});

test("list filters by prefix, returns metadata and pages with a cursor", async () => {
	const kv = new D1Kv(fakeD1());
	for (let i = 0; i < 5; i++) await kv.put(`grant:u:${i}`, "g", { metadata: { clientId: `c${i}` } });
	await kv.put("token:u:0", "t");
	await kv.put("grant2", "other");
	const first = await kv.list({ prefix: "grant:", limit: 2 });
	assert.deepEqual(first.keys.map((k) => k.name), ["grant:u:0", "grant:u:1"]);
	assert.deepEqual(first.keys[0].metadata, { clientId: "c0" });
	assert.equal(first.list_complete, false);
	const second = await kv.list({ prefix: "grant:", limit: 2, cursor: first.cursor });
	assert.deepEqual(second.keys.map((k) => k.name), ["grant:u:2", "grant:u:3"]);
	const last = await kv.list({ prefix: "grant:", limit: 2, cursor: second.cursor });
	assert.deepEqual(last.keys.map((k) => k.name), ["grant:u:4"]);
	assert.equal(last.list_complete, true);
	assert.equal(last.cursor, undefined);
});

test("delete removes a key, and the table is created on first use only", async () => {
	const db = fakeD1();
	const kv = new D1Kv(db);
	await kv.put("k", "v");
	await kv.delete("k");
	assert.equal(await kv.get("k"), null);
	await new D1Kv(db).put("again", "1"); // a second instance (a new isolate) finds the same data
	assert.equal(await new D1Kv(db).get("again"), "1");
});

test("a grant survives a new Worker version: a fresh instance over the same database still finds it", async () => {
	const db = fakeD1();
	await new D1Kv(db).put("grant:owner:abc", JSON.stringify({ id: "abc" }), { expiration: Math.floor(Date.now() / 1000) + 90 * 86400 });
	const afterDeploy = new D1Kv(db);
	assert.deepEqual(await afterDeploy.get("grant:owner:abc", { type: "json" }), { id: "abc" });
});

test("withStableKv swaps in D1 when there is a database and leaves env alone otherwise", () => {
	const db = fakeD1();
	const env = withStableKv({ DB: db, OAUTH_KV: "real" });
	assert.ok(env.OAUTH_KV instanceof D1Kv);
	assert.equal(withStableKv({ DB: db }).OAUTH_KV, env.OAUTH_KV);
	assert.equal(withStableKv({ OAUTH_KV: "real" }).OAUTH_KV, "real");
});
