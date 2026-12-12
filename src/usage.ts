// How many tokens ProjectBrain's replies add to the user's chats. Counts only tool name, calls and an
// estimate of the reply size (bytes / 4) per day: never the content. D1 mode only; skipped quietly otherwise.
import { estimateTokens } from "../token-saver/estimate.mjs";

export const USAGE_DAYS = 7;
/** Tool definitions and server instructions that every chat using ProjectBrain pays once (measured, see docs/CHANGES.md). */
export const FIXED_TOKENS_PER_CHAT = 2400;

export interface UsageRow {
	tool: string;
	calls: number;
	tokens: number;
}

/** Estimated tokens of an MCP tool result's text content. */
export function resultTokens(result: unknown): number {
	const content = (result as { content?: { type?: string; text?: string }[] } | null)?.content;
	if (!Array.isArray(content)) return 0;
	return estimateTokens(content.map((c) => (c?.type === "text" ? (c.text ?? "") : "")).join("\n"));
}

const day = (d = new Date()) => d.toISOString().slice(0, 10);

const SCHEMA = "CREATE TABLE IF NOT EXISTS tool_usage (day TEXT NOT NULL, tool TEXT NOT NULL, calls INTEGER NOT NULL, tokens INTEGER NOT NULL, PRIMARY KEY (day, tool))";

export async function recordUsage(db: D1Database | undefined, tool: string, result: unknown): Promise<void> {
	if (!db) return;
	try {
		await db.prepare(SCHEMA).run();
		await db
			.prepare(
				"INSERT INTO tool_usage (day, tool, calls, tokens) VALUES (?1, ?2, 1, ?3) ON CONFLICT(day, tool) DO UPDATE SET calls = calls + 1, tokens = tokens + ?3",
			)
			.bind(day(), tool, resultTokens(result))
			.run();
	} catch {
		// Counting must never break a tool call.
	}
}

export async function usageRows(db: D1Database | undefined, days = USAGE_DAYS): Promise<UsageRow[] | null> {
	if (!db) return null;
	try {
		await db.prepare(SCHEMA).run();
		const since = day(new Date(Date.now() - (days - 1) * 86_400_000));
		const { results } = await db
			.prepare("SELECT tool, SUM(calls) AS calls, SUM(tokens) AS tokens FROM tool_usage WHERE day >= ? GROUP BY tool ORDER BY SUM(tokens) DESC")
			.bind(since)
			.all<UsageRow>();
		return results ?? [];
	} catch {
		return null;
	}
}

export function formatUsage(rows: UsageRow[] | null, days = USAGE_DAYS): string {
	if (rows === null) return "Usage counting is not available on this server.";
	if (!rows.length) return `No ProjectBrain replies counted in the last ${days} days yet.`;
	const calls = rows.reduce((n, r) => n + r.calls, 0);
	const tokens = rows.reduce((n, r) => n + r.tokens, 0);
	const top = rows
		.slice(0, 4)
		.map((r) => `${r.tool} ${r.calls} calls ~${r.tokens} tokens`)
		.join("; ");
	return `ProjectBrain replies in the last ${days} days: ${calls} calls, about ${tokens} tokens (${top}). Each chat that uses ProjectBrain also pays about ${FIXED_TOKENS_PER_CHAT} tokens once for its tool definitions and instructions. Estimates, not billing.`;
}
