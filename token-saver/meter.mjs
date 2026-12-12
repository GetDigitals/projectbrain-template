// Context meter + waste finder for Claude Code transcripts (~/.claude/projects/**/<session>.jsonl, one JSON object per line).
// Format may change between Claude Code versions; unknown lines are skipped.

export function parseTranscript(jsonl) {
	const events = [];
	for (const line of String(jsonl).split("\n")) {
		if (!line.trim()) continue;
		try {
			events.push(JSON.parse(line));
		} catch {
			/* skip */
		}
	}
	return events;
}

const ctxOf = (u) => (u?.input_tokens || 0) + (u?.cache_read_input_tokens || 0) + (u?.cache_creation_input_tokens || 0);

export function contextMeter(events, { windowSize = 200000 } = {}) {
	let last = null;
	let turns = 0;
	const totals = { input: 0, cacheRead: 0, cacheWrite: 0, output: 0 };
	for (const e of events) {
		const u = e?.message?.usage;
		if (e?.type !== "assistant" || !u) continue;
		turns++;
		totals.input += u.input_tokens || 0;
		totals.cacheRead += u.cache_read_input_tokens || 0;
		totals.cacheWrite += u.cache_creation_input_tokens || 0;
		totals.output += u.output_tokens || 0;
		last = u;
	}
	const context = last ? ctxOf(last) : 0;
	const percent = Math.round((context / windowSize) * 100);
	let status = "ok";
	let advice = "Sab theek hai.";
	if (percent >= 85) [status, advice] = ["critical", "Abhi naya chat kholo (pehle handoff bana lo). Auto-compact kabhi bhi chal sakta hai."];
	else if (percent >= 70) [status, advice] = ["high", "/compact chalao ya handoff banakar naya chat kholo."];
	else if (percent >= 60) [status, advice] = ["warn", "/compact ka time aa gaya; yaad rakhne wali cheezein likh do."];
	// every turn re-reads the whole context: cumulative "replay" cost is why long chats get expensive
	return { turns, context, windowSize, percent, status, advice, totals };
}

/** Files read many times and biggest tool results: the usual waste. */
export function findWaste(events, { minRepeats = 3 } = {}) {
	const reads = new Map();
	const tools = new Map();
	const idToName = new Map();
	for (const e of events) {
		const content = e?.message?.content;
		if (!Array.isArray(content)) continue;
		for (const c of content) {
			if (c?.type === "tool_use") {
				idToName.set(c.id, c.name);
				tools.set(c.name, (tools.get(c.name) || 0) + 1);
				const p = c.input?.file_path;
				if (c.name === "Read" && p) reads.set(p, (reads.get(p) || 0) + 1);
			}
		}
	}
	const sizes = [];
	for (const e of events) {
		const content = e?.message?.content;
		if (!Array.isArray(content)) continue;
		for (const c of content) {
			if (c?.type !== "tool_result") continue;
			const t = typeof c.content === "string" ? c.content : Array.isArray(c.content) ? c.content.map((x) => x?.text || "").join("") : "";
			sizes.push({ tool: idToName.get(c.tool_use_id) || "?", tokens: Math.ceil(new TextEncoder().encode(t).length / 4) });
		}
	}
	return {
		repeatedReads: [...reads].filter(([, n]) => n >= minRepeats).sort((a, b) => b[1] - a[1]).map(([file, count]) => ({ file, count })),
		toolCalls: [...tools].sort((a, b) => b[1] - a[1]).map(([name, count]) => ({ name, count })),
		biggestResults: sizes.sort((a, b) => b.tokens - a.tokens).slice(0, 5),
	};
}
