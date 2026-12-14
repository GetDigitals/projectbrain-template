// A KVNamespace stored in the D1 database. The OAuth library keeps connections ("grants"), tokens and
// sign-in records in KV. Here they live in D1 instead, because the D1 database is found by NAME on every
// deploy while a KV namespace without an id was not: after a deploy the new version could not find the
// existing connections ("Grant not found") and Claude showed "Sign-in expired". D1 is also strongly
// consistent. Implements only what the OAuth library and this server use: get, put, delete, list.

interface PutOptions {
	expirationTtl?: number;
	/** Absolute, in seconds since the epoch. */
	expiration?: number;
	metadata?: unknown;
}

interface Row {
	k: string;
	v: string;
	exp: number | null;
	meta: string | null;
}

const SCHEMA = "CREATE TABLE IF NOT EXISTS oauth_kv (k TEXT PRIMARY KEY, v TEXT NOT NULL, exp INTEGER, meta TEXT)";
const now = () => Math.floor(Date.now() / 1000);

export class D1Kv {
	private ready: Promise<unknown> | undefined;
	private readonly db: D1Database;

	constructor(db: D1Database) {
		this.db = db;
	}

	private init() {
		this.ready ??= this.db.prepare(SCHEMA).run();
		return this.ready;
	}

	async get(key: string, options?: string | { type?: string }): Promise<unknown> {
		await this.init();
		const row = await this.db
			.prepare("SELECT v FROM oauth_kv WHERE k = ?1 AND (exp IS NULL OR exp > ?2)")
			.bind(key, now())
			.first<{ v: string }>();
		if (!row) return null;
		const type = typeof options === "string" ? options : options?.type;
		return type === "json" ? JSON.parse(row.v) : row.v;
	}

	async put(key: string, value: string, options: PutOptions = {}): Promise<void> {
		if (typeof value !== "string") throw new TypeError("D1Kv stores strings only");
		await this.init();
		const exp = options.expiration ?? (options.expirationTtl !== undefined ? now() + options.expirationTtl : null);
		const meta = options.metadata === undefined ? null : JSON.stringify(options.metadata);
		await this.db
			.prepare("INSERT INTO oauth_kv (k, v, exp, meta) VALUES (?1, ?2, ?3, ?4) ON CONFLICT(k) DO UPDATE SET v = ?2, exp = ?3, meta = ?4")
			.bind(key, value, exp, meta)
			.run();
		// Housekeeping: now and then drop what has expired (reads already ignore it).
		if (Math.random() < 0.02) await this.db.prepare("DELETE FROM oauth_kv WHERE exp IS NOT NULL AND exp <= ?1").bind(now()).run();
	}

	async delete(key: string): Promise<void> {
		await this.init();
		await this.db.prepare("DELETE FROM oauth_kv WHERE k = ?1").bind(key).run();
	}

	async list(options: { prefix?: string; limit?: number; cursor?: string } = {}) {
		await this.init();
		const limit = Math.min(Math.max(options.limit ?? 1000, 1), 1000);
		const prefix = options.prefix ?? "";
		const after = options.cursor ?? "";
		const { results } = await this.db
			.prepare(
				"SELECT k, exp, meta FROM oauth_kv WHERE k >= ?1 AND k < ?2 AND k > ?3 AND (exp IS NULL OR exp > ?4) ORDER BY k LIMIT ?5",
			)
			.bind(prefix, `${prefix}\uffff`, after, now(), limit + 1)
			.all<Row>();
		const page = results.slice(0, limit);
		const complete = results.length <= limit;
		return {
			keys: page.map((r) => ({
				name: r.k,
				...(r.exp !== null ? { expiration: r.exp } : {}),
				...(r.meta !== null ? { metadata: JSON.parse(r.meta) } : {}),
			})),
			list_complete: complete,
			...(complete ? {} : { cursor: page[page.length - 1].k }),
			cacheStatus: null,
		};
	}
}

/** The KV namespace this server should use: D1 when there is a database, otherwise the real binding. */
let cached: { db: D1Database; kv: D1Kv } | undefined;
export function withStableKv<E extends { DB?: D1Database; OAUTH_KV?: KVNamespace }>(env: E): E {
	if (!env.DB) return env;
	if (cached?.db !== env.DB) cached = { db: env.DB, kv: new D1Kv(env.DB) };
	return { ...env, OAUTH_KV: cached.kv as unknown as KVNamespace };
}
