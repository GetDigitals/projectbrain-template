// Project briefs: one living summary per project, stored as an ordinary encrypted memory
// (category "project", title "Brief: <name>"), so it is searchable, versioned, editable on the
// memories page and portable like every other memory. Pure helpers only; the tools are in tools.ts.
import { estimateTokens } from "../token-saver/estimate.mjs";
import { redactSecrets } from "../token-saver/redact.mjs";
import type { Memory } from "./format";

export const BRIEF_PREFIX = "Brief: ";
export const MAX_BRIEF = 8000;
export const MAX_PROJECT_NAME = 80;

/** What a good brief contains. Shown to Claude when a project has no brief yet. */
export const BRIEF_TEMPLATE = `Goal: what the project is for, in one or two lines.
Status: where things stand right now.
Decisions: what was decided, and why (one line each).
Key details: names, numbers, specs, final prompts or wording that must not be lost.
Next steps: what to do next, in order.
Open questions: what is still undecided.
Links and files: where the work lives (URLs, file names, repo, folders).`;

const clean = (s: string) => s.trim().replace(/\s+/g, " ");
const norm = (s: string) => clean(s).toLowerCase();

export function briefTitle(project: string): string {
	return `${BRIEF_PREFIX}${clean(project)}`;
}

export function isBrief(m: Pick<Memory, "category" | "title">): boolean {
	return m.category === "project" && m.title.startsWith(BRIEF_PREFIX);
}

export function projectName(m: Pick<Memory, "title">): string {
	return m.title.slice(BRIEF_PREFIX.length);
}

export function briefs(memories: Memory[]): Memory[] {
	return memories.filter(isBrief).sort((a, b) => b.updated.localeCompare(a.updated));
}

/** The brief named `project`: an exact name match (ignoring case and spacing), else the only brief whose name contains it. */
export function findBrief(memories: Memory[], project: string): { brief: Memory | null; candidates: Memory[] } {
	const wanted = norm(project);
	const all = briefs(memories);
	if (!wanted) return { brief: null, candidates: all };
	const exact = all.find((m) => norm(projectName(m)) === wanted);
	if (exact) return { brief: exact, candidates: [] };
	const partial = all.filter((m) => norm(projectName(m)).includes(wanted) || wanted.includes(norm(projectName(m))));
	if (partial.length === 1) return { brief: partial[0], candidates: [] };
	return { brief: null, candidates: partial.length ? partial : all };
}

/** Other memories that mention the project, newest first, for a handoff. Briefs of other projects are left out. */
export function relatedMemories(memories: Memory[], project: string, limit = 5): Memory[] {
	const wanted = norm(project);
	if (!wanted) return [];
	return memories
		.filter((m) => !isBrief(m) && (norm(m.title).includes(wanted) || norm(m.content).includes(wanted)))
		.sort((a, b) => b.updated.localeCompare(a.updated))
		.slice(0, limit);
}

export function describeBrief(m: Memory): string {
	return `Project: ${projectName(m)}\nLast updated: ${m.updated.slice(0, 10)}\n\n${m.content}`;
}

/** A self-contained block the user can paste into a new chat, another Claude or another AI. */
export function handoffText(brief: Memory, related: Memory[]): string {
	const parts = [
		`PROJECT HANDOFF: ${projectName(brief)} (brief last updated ${brief.updated.slice(0, 10)})`,
		"Use this as the starting context for the project. It was saved by the user's earlier chats; ask before changing any decision recorded here.",
		"",
		brief.content,
	];
	if (related.length) {
		parts.push("", "Related notes:", ...related.map((m) => `- ${m.title}: ${m.content.replace(/\s+/g, " ").slice(0, 300)}`));
	}
	return parts.join("\n");
}

/** A brief is read in full by every chat that loads it, so its length is a cost: above this it gets a warning. */
export const BRIEF_TOKEN_WARN = 1200;

export function briefSizeNote(content: string): string {
	const tokens = estimateTokens(content);
	return tokens > BRIEF_TOKEN_WARN
		? ` It is about ${tokens} tokens and every chat that loads it pays that: shorten it to goal, status, decisions and next steps, and keep long details in separate memories.`
		: ` (about ${tokens} tokens)`;
}

/** handoffText with anything that looks like a secret hidden, since the block is pasted into other chats or AIs. */
export function safeHandoff(brief: Memory, related: Memory[]): string {
	const { text, redactions } = redactSecrets(handoffText(brief, related));
	return redactions ? `${text}\n\n(${redactions} secret-like item${redactions > 1 ? "s" : ""} hidden.)` : text;
}
