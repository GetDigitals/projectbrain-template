#!/usr/bin/env node
// node token-saver/cli.mjs <command> <file|-> [flags]
import { readFileSync } from "node:fs";
import { checkClaudeMd, contextMeter, estimateTokens, findWaste, parseTranscript, redactSecrets, sectionMap, trimLog } from "./index.mjs";

const [cmd, file = "-", ...flags] = process.argv.slice(2);
const read = (f) => readFileSync(f === "-" ? 0 : f, "utf8");
const usage = `Commands:
  estimate <file|->        rough token count
  claudemd <CLAUDE.md>     size check + what to move out
  trim <logfile|->         keep only errors/warnings
  slice <file>             section map with line ranges
  redact <file|->          mask likely secrets
  meter <session.jsonl>    context size + repeated reads  [--window=200000]`;

if (!cmd || cmd === "help") {
	console.log(usage);
	process.exit(0);
}
const text = read(file);
const flag = (n, d) => Number(flags.find((f) => f.startsWith(`--${n}=`))?.split("=")[1] ?? d);
if (cmd === "estimate") console.log(`~${estimateTokens(text)} tokens`);
else if (cmd === "claudemd") console.log(JSON.stringify(checkClaudeMd(text), null, 2));
else if (cmd === "trim") {
	const r = trimLog(text);
	console.log(r.text);
	console.error(`(${r.originalLines} -> ${r.keptLines} lines)`);
} else if (cmd === "slice") console.log(JSON.stringify(sectionMap(text, file), null, 2));
else if (cmd === "redact") {
	const r = redactSecrets(text);
	console.log(r.text);
	console.error(`(${r.redactions} redaction(s))`);
} else if (cmd === "meter") {
	const ev = parseTranscript(text);
	console.log(JSON.stringify({ ...contextMeter(ev, { windowSize: flag("window", 200000) }), waste: findWaste(ev) }, null, 2));
} else {
	console.log(usage);
	process.exit(1);
}
