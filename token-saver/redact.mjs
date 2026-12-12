// Strip likely secrets before pasting a transcript/handoff into another chat. Pattern-based: not a guarantee.
const RULES = [
	[/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g, "[REDACTED_PRIVATE_KEY]"],
	[/\bsk-[A-Za-z0-9_-]{20,}\b/g, "[REDACTED_API_KEY]"],
	[/\bgh[pousr]_[A-Za-z0-9]{30,}\b/g, "[REDACTED_GITHUB_TOKEN]"],
	[/\bgithub_pat_[A-Za-z0-9_]{30,}\b/g, "[REDACTED_GITHUB_TOKEN]"],
	[/\bAKIA[0-9A-Z]{16}\b/g, "[REDACTED_AWS_KEY]"],
	[/\bAIza[0-9A-Za-z_-]{30,}\b/g, "[REDACTED_GOOGLE_KEY]"],
	[/\bxox[abprs]-[A-Za-z0-9-]{10,}\b/g, "[REDACTED_SLACK_TOKEN]"],
	[/\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g, "[REDACTED_JWT]"],
	[/\b(?:\d[ -]?){13,19}\b/g, (m) => (luhn(m.replace(/\D/g, "")) ? "[REDACTED_CARD]" : m)],
	[/((?:password|passwd|secret|token|api[_-]?key|authorization)\s*["']?\s*[:=]\s*["']?)([^\s"',;]{6,})/gi, "$1[REDACTED]"],
];

function luhn(d) {
	if (d.length < 13 || d.length > 19) return false;
	let s = 0;
	for (let i = 0; i < d.length; i++) {
		let n = +d[d.length - 1 - i];
		if (i % 2) {
			n *= 2;
			if (n > 9) n -= 9;
		}
		s += n;
	}
	return s % 10 === 0;
}

export function redactSecrets(text) {
	let count = 0;
	let out = String(text);
	for (const [re, rep] of RULES) {
		out = out.replace(re, (...a) => {
			const r = typeof rep === "function" ? rep(a[0]) : a[0].replace(re, rep);
			if (r !== a[0]) count++;
			return r;
		});
	}
	return { text: out, redactions: count };
}
