import { estimateTokens } from "./estimate.mjs";

const enc = new TextEncoder();

/** Check a CLAUDE.md: size vs budget (default 2 KB) and which sections to move out (skills/docs loaded on demand). */
export function checkClaudeMd(text, { maxBytes = 2048 } = {}) {
	const bytes = enc.encode(text).length;
	const lines = text.split("\n");
	const sections = [];
	let cur = { heading: "(intro)", start: 1, body: [] };
	lines.forEach((line, i) => {
		if (/^#{1,3}\s/.test(line)) {
			sections.push(cur);
			cur = { heading: line.replace(/^#+\s*/, "").trim(), start: i + 1, body: [] };
		}
		cur.body.push(line);
	});
	sections.push(cur);
	const rows = sections
		.map((s) => {
			const t = s.body.join("\n");
			return { heading: s.heading, line: s.start, bytes: enc.encode(t).length, tokens: estimateTokens(t) };
		})
		.filter((s) => s.bytes > 0 && !(s.heading === "(intro)" && s.bytes < 2))
		.sort((a, b) => b.bytes - a.bytes);
	const suggestions = [];
	if (bytes > maxBytes) {
		const over = bytes - maxBytes;
		suggestions.push(`File ${over} bytes budget se bahar hai. Sabse bade hisse alag file/skill me bhejo.`);
		let freed = 0;
		for (const r of rows) {
			if (freed >= over) break;
			suggestions.push(`Move "${r.heading}" (line ${r.line}, ${r.bytes} B) to docs/ ya skill me; CLAUDE.md me sirf 1 line link rakho.`);
			freed += r.bytes;
		}
	}
	const long = lines.filter((l) => l.length > 220).length;
	if (long) suggestions.push(`${long} bahut lambi line(s) hain; chhoti bullets me todo.`);
	const dup = lines.map((l) => l.trim()).filter((l) => l.length > 30);
	if (new Set(dup).size < dup.length) suggestions.push("Repeat hui lines mili; ek hi baar rakho.");
	return { bytes, tokens: estimateTokens(text), maxBytes, ok: bytes <= maxBytes, sections: rows, suggestions };
}
