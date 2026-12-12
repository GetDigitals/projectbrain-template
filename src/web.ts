// Helpers shared by the sign-in flow (auth.ts) and the memories page (memories.ts).
import { fromB64, randomBytes, toB64 } from "../public/keys.js";
import { D1Storage } from "./storage";

export function b64url(bytes: Uint8Array) {
	return toB64(bytes).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export async function sha256(text: string) {
	return new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)));
}

export const usesD1 = (env: Env) => env.STORAGE === "d1";

/**
 * D1: a fingerprint of the current OWNER_CODE. Sign-in methods, page sessions and Claude
 * connections record it, and stop working when the owner changes the code to regain control.
 */
/** A short label of the owner code, stored in plain sight with each Claude connection. */
export async function ownerCodeTag(env: Env) {
	return (await ownerCodeHash(env))?.slice(0, 12) ?? null;
}

export async function ownerCodeHash(env: Env) {
	const code = env.OWNER_CODE?.trim();
	return code ? b64url(await sha256(`ownmemory/owner-code:${code}`)) : null;
}


export function readCookie(request: Request, name: string) {
	for (const part of (request.headers.get("Cookie") ?? "").split(";")) {
		const [k, ...v] = part.trim().split("=");
		if (k === name) return v.join("=");
	}
	return null;
}

/** Strict by default; "Lax" only for a cookie that must come back on a redirect from Google. */
export function cookie(name: string, value: string, maxAge: number, sameSite: "Strict" | "Lax" = "Strict") {
	return `${name}=${value}; Path=/; Secure; HttpOnly; SameSite=${sameSite}; Max-Age=${maxAge}`;
}

export function allowedEmails(env: Env) {
	return (env.ALLOWED_EMAILS ?? "")
		.split(",")
		.map((s) => s.trim().toLowerCase())
		.filter(Boolean);
}

export class UserFacingError extends Error {
	constructor(
		readonly title: string,
		message: string,
		readonly status = 400,
	) {
		super(message);
	}
}

export function d1(env: Env) {
	if (!env.DB) throw new UserFacingError("This server isn't set up", "No D1 database is bound as DB.", 500);
	return new D1Storage(env.DB);
}

// Short-lived state (a sign-in in progress, a memories-page session) waits in KV, encrypted
// with a key derived from a random handle that lives only in the browser's HttpOnly cookie.
// KV alone reveals nothing.
async function sealedKeys(prefix: string, handle: string) {
	const kvKey = `ownmemory:${prefix}:${b64url(await sha256(`id:${handle}`))}`;
	const aes = await crypto.subtle.importKey("raw", await sha256(`key:${handle}`), "AES-GCM", false, [
		"encrypt",
		"decrypt",
	]);
	return { kvKey, aes };
}

export async function sealState(kv: KVNamespace, prefix: string, handle: string, value: unknown, ttl: number) {
	const { kvKey, aes } = await sealedKeys(prefix, handle);
	const iv = randomBytes(12);
	const ct = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, aes, new TextEncoder().encode(JSON.stringify(value)));
	await kv.put(kvKey, JSON.stringify({ iv: toB64(iv), ct: toB64(new Uint8Array(ct)) }), {
		expirationTtl: Math.max(60, Math.floor(ttl)),
	});
}

export async function openState<T>(kv: KVNamespace, prefix: string, handle: string): Promise<T | null> {
	const { kvKey, aes } = await sealedKeys(prefix, handle);
	const stored = await kv.get<{ iv: string; ct: string }>(kvKey, "json");
	if (!stored) return null;
	const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv: fromB64(stored.iv) }, aes, fromB64(stored.ct));
	return JSON.parse(new TextDecoder().decode(plain)) as T;
}

export async function dropState(kv: KVNamespace, prefix: string, handle: string) {
	await kv.delete((await sealedKeys(prefix, handle)).kvKey);
}

export const newHandle = () => b64url(randomBytes(32));
export const randomVerifier = newHandle;

const MAX_FAILURES = 10; // per IP per hour: sign-in attempts that did not finish with a correct code
const WINDOW_SECONDS = 3600;

async function failureKey(request: Request) {
	return `ownmemory:owner-fails:${b64url(await sha256(request.headers.get("CF-Connecting-IP") ?? "unknown"))}`;
}

const useD1Counter = (env: Env) => usesD1(env) && !!env.DB;

/**
 * Counts one sign-in attempt for this IP and says whether the limit is reached.
 * D1 mode: one atomic upsert-with-RETURNING, so parallel requests cannot slip past the limit
 * (the attempt is counted before the code is checked, and cleared on a completed sign-in).
 * Drive mode (no D1): the older KV read-then-write counter, which is not atomic.
 */
async function attempt(env: Env, request: Request): Promise<{ blocked: boolean; counted: boolean }> {
	const key = await failureKey(request);
	if (useD1Counter(env)) {
		const db = env.DB!;
		const now = Math.floor(Date.now() / 1000);
		await db
			.prepare("CREATE TABLE IF NOT EXISTS login_attempts (k TEXT PRIMARY KEY, n INTEGER NOT NULL, t INTEGER NOT NULL)")
			.run();
		await db.prepare("DELETE FROM login_attempts WHERE t < ?").bind(now - WINDOW_SECONDS).run();
		const row = await db
			.prepare(
				`INSERT INTO login_attempts (k, n, t) VALUES (?1, 1, ?2)
				 ON CONFLICT(k) DO UPDATE SET n = CASE WHEN t < ?3 THEN 1 ELSE n + 1 END, t = CASE WHEN t < ?3 THEN ?2 ELSE t END
				 RETURNING n`,
			)
			.bind(key, now, now - WINDOW_SECONDS)
			.first<{ n: number }>();
		return { blocked: (row?.n ?? 1) > MAX_FAILURES, counted: true };
	}
	return { blocked: Number((await env.OAUTH_KV.get(key)) ?? 0) >= MAX_FAILURES, counted: false };
}

/** Counts a wrong code. In D1 mode the attempt was already counted, so this does nothing there. */
export async function recordFailure(env: Env, request: Request) {
	if (useD1Counter(env)) return;
	const key = await failureKey(request);
	const count = Number((await env.OAUTH_KV.get(key)) ?? 0);
	await env.OAUTH_KV.put(key, String(count + 1), { expirationTtl: WINDOW_SECONDS });
}

/** A completed sign-in clears this IP's attempts. */
export async function clearFailures(env: Env, request: Request) {
	const key = await failureKey(request);
	if (useD1Counter(env)) {
		await env.DB!.prepare("DELETE FROM login_attempts WHERE k = ?").bind(key).run().catch(() => undefined);
		return;
	}
	await env.OAUTH_KV.delete(key);
}

/**
 * Checks the owner code, with at most MAX_FAILURES tries per IP per hour. Returns an
 * error, or null when the code is right.
 */
export async function checkOwnerCode(
	env: Env,
	request: Request,
	code: unknown,
): Promise<{ status: 401 | 429 | 500; error: string } | null> {
	if (!env.OWNER_CODE || env.OWNER_CODE.trim().length < 12) {
		return {
			status: 500,
			error: "This server's owner code (OWNER_CODE) is missing or shorter than 12 characters, so nobody can connect.",
		};
	}
	const a = await attempt(env, request);
	if (a.blocked) {
		return { status: 429, error: "Too many wrong codes. Try again in an hour." };
	}
	const right = await sha256(env.OWNER_CODE.trim());
	const given = await sha256(typeof code === "string" ? code.trim() : "");
	if (!crypto.subtle.timingSafeEqual(right, given)) {
		if (!a.counted) await recordFailure(env, request);
		return { status: 401, error: "That owner code is not correct." };
	}
	return null;
}
