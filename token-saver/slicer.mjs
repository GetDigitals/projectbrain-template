import { estimateTokens } from "./estimate.mjs";

/**
 * Section map of a big file so you can read line ranges instead of the whole file.
 * Supports: markdown headings, HTML (<!-- ==== X ==== --> comments, top-level <section>/<script>/<style>/<header>/<footer>),
 * JS/TS (function/class/const-arrow at column 0), Python (def/class at column 0).
 */
export function sectionMap(text, filename = "") {
	const lines = text.split("\n");
	const ext = (filename.split(".").pop() || "").toLowerCase();
	const marks = [];
	lines.forEach((l, i) => {
		let label = null;
		if (ext === "md") {
			const m = l.match(/^(#{1,3})\s+(.*)/);
			if (m) label = m[2].trim();
		} else if (ext === "html" || ext === "htm") {
			let m = l.match(/^\s*<!--\s*=*\s*([^=>]{3,80}?)\s*=*\s*-->/);
			if (m && !/^\/?\s*end/i.test(m[1])) label = m[1];
			else if ((m = l.match(/^\s{0,4}<(section|script|style|header|footer|main|nav)\b[^>]*?(?:id="([^"]+)")?/))) label = `<${m[1]}${m[2] ? " #" + m[2] : ""}>`;
		} else if (["js", "mjs", "ts", "tsx", "jsx"].includes(ext)) {
			const m = l.match(/^(?:export\s+)?(?:default\s+)?(?:async\s+)?(?:function\*?\s+(\w+)|class\s+(\w+)|(?:const|let)\s+(\w+)\s*=\s*(?:async\s*)?(?:\([^)]*\)|\w+)\s*=>)/);
			if (m) label = m[1] || m[2] || m[3];
		} else if (ext === "py") {
			const m = l.match(/^(?:async\s+)?(?:def|class)\s+(\w+)/);
			if (m) label = m[1];
		}
		if (label) marks.push({ label, start: i + 1 });
	});
	// HTML: named comment banners win; fall back to structural tags only when there are none
	if ((ext === "html" || ext === "htm") && marks.some((m) => !m.label.startsWith("<"))) {
		for (let i = marks.length - 1; i >= 0; i--) if (marks[i].label.startsWith("<")) marks.splice(i, 1);
	}
	if (!marks.length) return { sections: [], total: lines.length, tokens: estimateTokens(text), hint: "Koi section nahi mila; grep se line number nikalo." };
	const sections = marks.map((m, i) => {
		const end = i + 1 < marks.length ? marks[i + 1].start - 1 : lines.length;
		const body = lines.slice(m.start - 1, end).join("\n");
		return { label: m.label, start: m.start, end, lines: end - m.start + 1, tokens: estimateTokens(body) };
	});
	return {
		sections,
		total: lines.length,
		tokens: estimateTokens(text),
		hint: `Poori file (~${estimateTokens(text)} tokens) ki jagah sirf zaroori range padho, jaise Read offset=${sections[0].start} limit=${sections[0].lines}.`,
	};
}
