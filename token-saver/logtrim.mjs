const KEEP = /(error|err!|fail(ed|ure)?|exception|traceback|fatal|panic|warn(ing)?|assert|denied|not found|cannot|undefined|exit code|✗|✘|FAIL\b|^\s+at\s)/i;

/**
 * Keep only lines that matter: errors/warnings/stack frames plus `context` lines around them.
 * Collapses consecutive identical lines. Lossy by design; keep the original for debugging.
 */
export function trimLog(text, { context = 2, maxLines = 200, keepHead = 3, keepTail = 5 } = {}) {
	const lines = String(text).split("\n");
	const keep = new Array(lines.length).fill(false);
	lines.forEach((l, i) => {
		if (i < keepHead || i >= lines.length - keepTail || KEEP.test(l)) {
			for (let j = Math.max(0, i - context); j <= Math.min(lines.length - 1, i + context); j++) keep[j] = true;
		}
	});
	const out = [];
	let skipped = 0;
	let prev = null;
	let rep = 0;
	const flushRep = () => {
		if (rep > 0) out.push(`  … (previous line repeated ${rep} more time${rep > 1 ? "s" : ""})`);
		rep = 0;
	};
	lines.forEach((l, i) => {
		if (!keep[i]) {
			skipped++;
			return;
		}
		if (skipped) {
			flushRep();
			out.push(`… [${skipped} line${skipped > 1 ? "s" : ""} skipped]`);
			skipped = 0;
			prev = null;
		}
		if (l === prev) {
			rep++;
			return;
		}
		flushRep();
		out.push(l);
		prev = l;
	});
	flushRep();
	if (skipped) out.push(`… [${skipped} line${skipped > 1 ? "s" : ""} skipped]`);
	let result = out;
	let truncated = false;
	if (out.length > maxLines) {
		const half = Math.floor(maxLines / 2);
		result = [...out.slice(0, half), `… [${out.length - maxLines} more lines cut]`, ...out.slice(-half)];
		truncated = true;
	}
	const text2 = result.join("\n");
	return { text: text2, originalLines: lines.length, keptLines: result.length, truncated };
}
