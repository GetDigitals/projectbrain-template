// Rough token estimate: bytes / 4. Same rule of thumb RTK uses; real counts differ by model, use for ranking not billing.
const enc = new TextEncoder();

export function estimateTokens(text) {
	return Math.ceil(enc.encode(String(text ?? "")).length / 4);
}

/** items: [{name, text}] -> sorted biggest first, with share of total. */
export function rankByTokens(items) {
	const rows = items.map((i) => ({ name: i.name, tokens: estimateTokens(i.text) }));
	const total = rows.reduce((s, r) => s + r.tokens, 0);
	return rows
		.sort((a, b) => b.tokens - a.tokens)
		.map((r) => ({ ...r, share: total ? Math.round((r.tokens / total) * 100) : 0 }));
}
