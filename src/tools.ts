import { McpServer } from "@modelcontextprotocol/server";
import { getMcpAuthContext } from "agents/mcp";
import { env } from "cloudflare:workers";
import { z } from "zod";
import { fromB64, importMemoryKey } from "../public/keys.js";
import {
	CATEGORIES,
	CORE_CATEGORIES,
	type Category,
	type Memory,
	type MemoryFields,
	describe,
	duplicateGroups,
	HISTORY_LIMIT,
	findDuplicate,
	hybridSearch,
	rankMemories,
	looksLikeSecret,
	newestFirst,
	searchMemories,
} from "./format";
import { Drive, refreshAccessToken } from "./google";
import { rankByTokens } from "../token-saver/estimate.mjs";
import { formatUsage, recordUsage, usageRows } from "./usage";
import {
	BRIEF_TEMPLATE,
	briefSizeNote,
	MAX_BRIEF,
	MAX_PROJECT_NAME,
	briefTitle,
	briefs,
	describeBrief,
	findBrief,
	safeHandoff,
	isBrief,
	projectName,
	relatedMemories,
} from "./projects";
import type { Props } from "./props";
import { IMPORT_SAME_MEANING, REVIEW_SAME_MEANING, SAME_MEANING, Semantic, closest, cosine } from "./semantic";
import {
	type Settings,
	RAMP_MIN_MEMORIES,
	SNOOZE_DAYS,
	applyChoice,
	catchUpDue,
	markCaughtUp,
	markNudged,
	rampStatus,
} from "./settings";
import { D1Storage, DriveStorage } from "./storage";
import { MemoryStore } from "./store";
import { UPDATING_GUIDE, VERSION, availableUpdate } from "./updates";
import { ownerCodeHash, usesD1 } from "./web";

const INSTRUCTIONS = `ProjectBrain is the user's encrypted long-term memory.

1. At the start of every conversation call load_core_memories once, before replying, and follow it. If the user names a project, pass it as project: you get its brief in the same call.
2. Save durable facts with save_memory as soon as you learn them (who the user is, preferences, decisions, projects, people, anything they ask you to remember), even if your built-in memory also saves them: that never reaches ProjectBrain. One fact per memory, a standalone sentence. When you update your built-in memory, make the matching save_memory or update_memory call in the same reply. import_memories copies many facts at once.
3. Don't save small talk, one-offs, things true only today, or what the user asks you not to keep. Never save passwords, keys or card numbers (the server refuses them).
4. When a fact changes, update_memory it. Tell the user briefly when you save, update or delete.
5. set_memory_mode records how the user wants ProjectBrain to work alongside your built-in memory.
6. Languages: users write English, Hindi or Hinglish. Save memories in clear English with the user's own Hindi/Hinglish key words in brackets, e.g. "Likes ginger tea (adrak wali chai)". When searching, send the question as query and the same question in the other language as also_query, plus likely answer words in both languages (pet question: pet, cat, dog, billi, kutta).
7. Projects: one short living brief per project. When the user switches to another project mid-chat, call get_project_brief (list_projects shows them). After meaningful progress, a decision, or "save progress", call save_project_brief with the whole updated brief (goal, status, decisions, key details, next steps, open questions, links); the old one is kept as history. Keep it short: every chat that loads it pays for its length. handoff gives a copy-paste block for another chat or AI.`;

const SEARCH_PREVIEW = 600;
/** Long memories (project briefs) are shortened in search and list results: they cost the user's chat limit and are rarely what was asked for. */
const shorten = (m: Memory): Memory =>
	m.content.length > SEARCH_PREVIEW
		? { ...m, content: `${m.content.slice(0, SEARCH_PREVIEW).trimEnd()}… (shortened${isBrief(m) ? "; call get_project_brief for the whole brief" : ""})` }
		: m;
const MAX_CONTENT = 2000;
const MAX_TITLE = 120;
const RECENT_WORK = 10;

function text(t: string) {
	return { content: [{ type: "text" as const, text: t }] };
}

function refuse(t: string) {
	return { content: [{ type: "text" as const, text: t }], isError: true };
}

function list(memories: Memory[], empty: string) {
	return text(memories.length ? memories.map(describe).join("\n\n") : empty);
}

function blockedCategories(): Set<string> {
	return new Set(
		(env.BLOCKED_CATEGORIES ?? "")
			.split(",")
			.map((s) => s.trim().toLowerCase())
			.filter(Boolean),
	);
}

const PAUSED = "Saving is paused by the owner of this memory. Nothing was saved.";

/** The owner's hard rules, enforced here whatever the AI was told. */
function writeRefusal(category: Category, ...texts: string[]): string | null {
	if (env.WRITES_PAUSED === "true") return PAUSED;
	if (blockedCategories().has(category)) {
		return `The owner does not allow saving "${category}" memories. Nothing was saved.`;
	}
	if (texts.some(looksLikeSecret)) {
		return "This looks like a password, key or card number, which ProjectBrain never stores. Nothing was saved.";
	}
	return null;
}

function defaultTitle(content: string) {
	const first = content.trim().split(/\n/)[0];
	return first.length > 80 ? `${first.slice(0, 77)}…` : first;
}

function newFields(content: string, category: Category, title?: string): MemoryFields {
	const now = new Date().toISOString();
	return {
		title: title?.trim() || defaultTitle(content),
		category,
		content: content.trim(),
		source: "claude",
		created: now,
		updated: now,
	};
}

async function openStore(): Promise<MemoryStore> {
	const props = getMcpAuthContext()?.props as Props | undefined;
	if (!props?.memoryKey) throw new Error("Not signed in to ProjectBrain");
	const key = await importMemoryKey(fromB64(props.memoryKey));
	if (props.storage === "d1") {
		if (!env.DB) throw new Error("This server has no D1 database bound as DB");
		if (props.ownerCode !== (await ownerCodeHash(env))) {
			throw new Error("This connection has ended: the server's owner code changed. Reconnect ProjectBrain in Claude's settings.");
		}
		return new MemoryStore(new D1Storage(env.DB), key);
	}
	// Drive. Grants made before storage choices existed carry no "storage" field.
	if (!props.google || !props.folderId) throw new Error("Grant is missing its Google Drive details");
	let accessToken = props.google.accessToken;
	if (props.google.expiresAt < Date.now() + 60_000) {
		// The grant's copy is refreshed on each OAuth token refresh; this covers the gap.
		accessToken = (await refreshAccessToken(env, props.google.refreshToken)).accessToken;
	}
	return new MemoryStore(new DriveStorage(new Drive(accessToken), props.folderId), key);
}

/** Meaning-based search for this store, or null when Workers AI is missing or switched off. */
function semanticFor(store: MemoryStore): Semantic | null {
	return env.AI && env.SEMANTIC_SEARCH !== "off" ? new Semantic(store, env.AI) : null;
}

/** Runs a meaning-based step; if Workers AI fails (quota, outage), returns null so callers fall back. */
async function tryMeaning<T>(fn: () => Promise<T>): Promise<T | null> {
	try {
		return await fn();
	} catch (error) {
		console.error("semantic search unavailable", error instanceof Error ? error.name : typeof error);
		return null;
	}
}

const MEMORY_SETTING = "Settings → Capabilities → Memory";

// Once a day while Claude's memory is on: catches facts Claude saved only to its own memory.
const CATCH_UP =
	"Daily catch-up: call import_memories with every durable fact about the user in your built-in memory (up to 50 per call), so any fact saved only there reaches ProjectBrain. Facts already in ProjectBrain are skipped, so don't check first. Do it without asking, and mention it only if something was added, in one short line.";

/** What load_core_memories tells Claude in each mode; returns whether a nudge was given. */
function modeBriefing(settings: Settings, count: number, now: Date): { lines: string[]; nudged: boolean } {
	if (settings.mode === "ownmemory_only") {
		return {
			lines: [
				"Memory mode: ProjectBrain only. The user has turned off Claude's built-in memory, so ProjectBrain is their only memory.",
				"Use the memories below, and call search_memories before answering anything that may depend on the user's history, preferences or past decisions.",
			],
			nudged: false,
		};
	}
	if (settings.mode === "keep_both") {
		return {
			lines: [
				"Memory mode: keep both. Claude's built-in memory handles recall, so no memories are listed here.",
				"Save every new durable fact to ProjectBrain too, as the user's own copy. Each time you save or update a fact in your built-in memory, make the matching save_memory or update_memory call in the same reply: a built-in save never reaches ProjectBrain on its own. Don't mention ProjectBrain's status unless the user asks.",
			],
			nudged: false,
		};
	}
	const { day, nudge } = rampStatus(settings, now, count);
	const lines = [
		`Memory mode: ramp-up, day ${day} of ${settings.rampDays}. Claude's built-in memory is still on and handles recall, so no memories are listed here.`,
		"Save every new durable fact to ProjectBrain as well. Each time you save or update a fact in your built-in memory, make the matching save_memory or update_memory call in the same reply: a built-in save never reaches ProjectBrain on its own.",
	];
	if (count === 0) {
		lines.push(
			"ProjectBrain is empty. At a natural point, offer to copy what your built-in memory knows about the user into ProjectBrain with import_memories.",
		);
	}
	if (nudge === "progress" && count > 0) {
		lines.push(
			`Pass this on briefly at a natural point in your reply: "ProjectBrain now holds ${count} memories, day ${day} of ${settings.rampDays} of your ramp-up."`,
		);
	}
	if (nudge === "ask") {
		lines.push(
			`Ramp-up is complete (${count} memories). At a natural point in your reply, ask the user whether they'd like to turn off Claude's built-in memory, so their memories live only in ProjectBrain. The switch is at ${MEMORY_SETTING}.`,
			`Offer three answers and record theirs with set_memory_mode: they've turned it off (ownmemory_only); not yet (not_yet, asks again in ${SNOOZE_DAYS} days); or keep using both (keep_both, no more reminders).`,
			"Before they switch, offer to copy anything your built-in memory knows that isn't in ProjectBrain yet, with import_memories.",
		);
	}
	return { lines, nudged: nudge !== "none" && (nudge === "ask" || count > 0) };
}

const category = z.enum(CATEGORIES);

export function createServer() {
	const server = new McpServer({ name: "ProjectBrain", version: VERSION }, { instructions: INSTRUCTIONS });

	// Count what each tool reply adds to the user's chats (tool name and size only, never content).
	const register = server.registerTool.bind(server) as (name: string, config: unknown, handler: (...args: never[]) => unknown) => unknown;
	(server as unknown as { registerTool: typeof register }).registerTool = (name, config, handler) =>
		register(name, config, async (...args: never[]) => {
			const result = await handler(...args);
			if (usesD1(env)) await recordUsage(env.DB, name, result);
			return result;
		});

	server.registerTool(
		"load_core_memories",
		{
			title: "Start of conversation",
			description:
				"Call once at the start of every conversation, before replying. Returns the memory mode, what to do in it, messages for the user and, if you pass project, that project's brief.",
			inputSchema: z.object({
				project: z.string().max(MAX_PROJECT_NAME).optional().describe("The project the user names, if any: its brief is included."),
			}),
			annotations: { readOnlyHint: true },
		},
		async ({ project }) => {
			const store = await openStore();
			const now = new Date();
			const [{ memories }, { settings, fileId }, update] = await Promise.all([
				store.all(),
				store.settings(now),
				availableUpdate(env).catch(() => null),
			]);
			const { lines, nudged } = modeBriefing(settings, memories.length, now);
			const projects = briefs(memories);
			if (projects.length) {
				lines.push(
					`Projects with a saved brief: ${projects.map(projectName).join("; ")}. If the user starts on one, call get_project_brief for it.`,
				);
			}
			if (project?.trim()) {
				const { brief, candidates } = findBrief(memories, project);
				lines.push(
					"",
					brief
						? describeBrief(brief)
						: candidates.length
							? `No single brief matches "${project}". Existing projects: ${candidates.map(projectName).join("; ")}.`
							: `No brief for "${project}" yet; save one with save_project_brief once there is something worth keeping.`,
				);
			}
			const catchUp = catchUpDue(settings, now, memories.length);
			if (catchUp) lines.push(CATCH_UP);
			// Each new release is mentioned once.
			const announce = update && settings.updateNotified !== update.latest;
			if (announce) {
				lines.push(
					`Pass this on briefly at a natural point in your reply: "ProjectBrain ${update.latest} is available; your server runs ${update.current}. What's new: ${update.url}. How to update: ${UPDATING_GUIDE}"`,
				);
			}
			if (nudged || catchUp || announce) {
				let next = nudged ? markNudged(settings, now) : settings;
				if (catchUp) next = markCaughtUp(next, now);
				if (announce) next = { ...next, updateNotified: update.latest };
				await store.saveSettings(fileId, next);
			}
			if (settings.mode === "ownmemory_only") {
				const sorted = newestFirst(memories);
				const core = sorted.filter((m) => CORE_CATEGORIES.includes(m.category)).slice(0, 50);
				const work = sorted.filter((m) => (m.category === "work" || m.category === "project") && !isBrief(m)).slice(0, RECENT_WORK);
				const shown = [...core, ...work];
				lines.push(
					"",
					shown.length
						? `Profile, preferences and recent work (${shown.length} of ${memories.length} memories):\n\n${shown.map(describe).join("\n\n")}`
						: "No memories yet. Save facts about the user as you learn them.",
				);
			}
			return text(lines.join("\n"));
		},
	);

	server.registerTool(
		"search_memories",
		{
			title: "Search memories",
			description:
				"Searches saved memories by meaning and keywords (English, Hindi, Hinglish). Use before answering questions that depend on the user's history or preferences. also_query finds memories written in the other language.",
			inputSchema: z.object({
				query: z.string().max(200).describe("What to look for. Empty returns recent memories."),
				also_query: z
					.string()
					.max(200)
					.optional()
					.describe("Same question in the other language (English <-> Hinglish/Hindi) plus likely answer words in both languages."),
				category: category.optional().describe("Only search this category."),
				limit: z.number().int().min(1).max(25).default(8),
				explain: z
					.boolean()
					.optional()
					.describe("Debug: show scores instead of text."),
			}),
			annotations: { readOnlyHint: true },
		},
		async ({ query, also_query, category, limit, explain }) => {
			const store = await openStore();
			const { memories, unreadable } = await store.all();
			const pool = category ? memories.filter((m) => m.category === category) : memories;
			const also = also_query?.trim() ?? "";
			const semantic = query.trim() ? semanticFor(store) : null;
			const similarity = semantic
				? await tryMeaning(async () => {
						const asked = also ? [query, also] : [query];
						const [vectors, qs] = await Promise.all([semantic.vectors(pool), semantic.embedTexts(asked)]);
						// A memory counts as close as its closest match to either wording of the question.
						return new Map([...vectors].map(([id, v]) => [id, Math.max(...qs.map((q) => cosine(q, v)))]));
					})
				: null;
			const words = also ? `${query} ${also}` : query;
			if (explain) {
				const ranked = rankMemories(pool, words, similarity ?? new Map());
				const lines = ranked
					.slice(0, limit)
					.map(
						(r) =>
							`${r.relevant ? "SHOWN " : "hidden"} score ${r.score.toFixed(3)} sim ${r.sim === undefined ? "n/a" : r.sim.toFixed(3)} kw ${r.kw} · ${r.m.category} · ${(r.m.title || r.m.content).slice(0, 50).replace(/\s+/g, " ")}`,
					);
				return text(`Meaning search ${similarity ? "on" : "unavailable"}.\n${lines.join("\n")}`);
			}
			const found = similarity ? hybridSearch(pool, words, similarity, limit) : searchMemories(pool, words, limit);
			const shown = found.map(shorten);
			const result = list(shown, "No matching memories.");
			if (unreadable) result.content.push({ type: "text", text: `(${unreadable} files could not be decrypted.)` });
			return result;
		},
	);

	server.registerTool(
		"list_memories",
		{
			title: "List recent memories",
			description: "Lists the most recently updated memories, optionally in one category.",
			inputSchema: z.object({
				category: category.optional(),
				limit: z.number().int().min(1).max(50).default(10),
			}),
			annotations: { readOnlyHint: true },
		},
		async ({ category, limit }) => {
			const { memories } = await (await openStore()).all();
			const pool = category ? memories.filter((m) => m.category === category) : memories;
			return list(newestFirst(pool).slice(0, limit).map(shorten), "No memories yet.");
		},
	);

	server.registerTool(
		"save_memory",
		{
			title: "Save a memory",
			description:
				"Saves one durable fact about the user: a standalone sentence in clear English with Hindi/Hinglish key words in brackets. Call it even if your built-in memory also saves it. Never include passwords, keys or card numbers.",
			inputSchema: z.object({
				content: z.string().min(1).max(MAX_CONTENT).describe("The fact to remember, as a standalone sentence."),
				category: category.describe(
					"profile: who the user is; preference: likes, dislikes, how they want things done; work, project, relationship, health, finance, other.",
				),
				title: z.string().max(MAX_TITLE).optional().describe("A short label. Defaults to the first line."),
				force: z
					.boolean()
					.optional()
					.describe("Save even though a memory with a very similar meaning exists, when it really is a different fact."),
			}),
		},
		async ({ content, category, title, force }) => {
			const refusal = writeRefusal(category, content, title ?? "");
			if (refusal) return refuse(refusal);
			const store = await openStore();
			const { memories } = await store.all();
			const existing = findDuplicate(memories, content);
			if (existing) {
				return text(
					`Already saved as memory ${existing.id}; no new memory created. Use update_memory if the fact changed.`,
				);
			}
			const semantic = semanticFor(store);
			const check = semantic
				? await tryMeaning(async () => {
						const [vectors, vector] = await Promise.all([semantic.vectors(memories), semantic.embedText(content)]);
						return { vector, near: closest(vector, vectors) };
					})
				: null;
			if (!force && check?.near && check.near.similarity >= SAME_MEANING) {
				const similar = memories.find((m) => m.id === check.near!.id)!;
				return text(
					`Not saved yet: a memory with a very similar meaning exists.\n${describe(similar)}\nIf it is the same fact, nothing to do; if the fact changed, use update_memory on it; if it is a different fact, call save_memory again with force: true.`,
				);
			}
			const memory = await store.create(newFields(content, category, title));
			if (semantic && check) await tryMeaning(() => semantic.remember([{ memory, vector: check.vector }]));
			return text(`Saved memory ${memory.id}.`);
		},
	);

	server.registerTool(
		"import_memories",
		{
			title: "Import memories",
			description:
				"Saves many facts in one call. Each is checked like save_memory; duplicates are skipped.",
			inputSchema: z.object({
				memories: z
					.array(
						z.object({
							content: z.string().min(1).max(MAX_CONTENT),
							category,
							title: z.string().max(MAX_TITLE).optional(),
						}),
					)
					.min(1)
					.max(50),
			}),
		},
		async ({ memories: incoming }) => {
			if (env.WRITES_PAUSED === "true") return refuse(PAUSED);
			const store = await openStore();
			const { memories: existing } = await store.all();
			let duplicates = 0;
			const refused: string[] = [];
			// Hard rules and exact duplicates first, so refused text is never sent anywhere.
			const known = [...existing];
			const candidates: MemoryFields[] = [];
			for (const item of incoming) {
				const refusal = writeRefusal(item.category, item.content, item.title ?? "");
				if (refusal) {
					refused.push(`"${item.content.slice(0, 60)}": ${refusal.replace(" Nothing was saved.", "")}`);
					continue;
				}
				if (findDuplicate(known, item.content)) {
					duplicates++;
					continue;
				}
				const fields = newFields(item.content, item.category, item.title);
				candidates.push(fields);
				known.push({ id: "", ...fields });
			}
			// Then the meaning check, for the whole batch at once.
			const semantic = semanticFor(store);
			const meaning =
				semantic && candidates.length
					? await tryMeaning(async () => ({
							existing: [...(await semantic.vectors(existing)).values()],
							fresh: await semantic.embedTexts(candidates.map((c) => c.content)),
						}))
					: null;
			const toSave: MemoryFields[] = [];
			const toSaveVectors: Float32Array[] = [];
			for (const [i, fields] of candidates.entries()) {
				const vector = meaning?.fresh[i];
				if (vector && [...meaning.existing, ...toSaveVectors].some((v) => cosine(vector, v) >= IMPORT_SAME_MEANING)) {
					duplicates++;
					continue;
				}
				toSave.push(fields);
				if (vector) toSaveVectors.push(vector);
			}
			const created: Memory[] = [];
			for (let i = 0; i < toSave.length; i += 4) {
				created.push(...(await Promise.all(toSave.slice(i, i + 4).map((f) => store.create(f)))));
			}
			const saved = created.length;
			if (semantic && meaning && created.length) {
				await tryMeaning(() => semantic.remember(created.map((memory, i) => ({ memory, vector: toSaveVectors[i] }))));
			}
			const report = [`Imported ${saved} of ${incoming.length}.`];
			if (duplicates) report.push(`Skipped ${duplicates} already saved (same or very similar meaning).`);
			if (refused.length) report.push(`Refused ${refused.length}:\n${refused.join("\n")}`);
			return text(report.join(" "));
		},
	);

	server.registerTool(
		"update_memory",
		{
			title: "Update a memory",
			description:
				"Changes the text, title or category of a memory. The old wording is kept as history.",
			inputSchema: z.object({
				id: z.string().min(1).max(200).describe("The memory id, shown in [brackets] in results."),
				content: z.string().min(1).max(MAX_CONTENT).optional(),
				category: category.optional(),
				title: z.string().max(MAX_TITLE).optional(),
			}),
			annotations: { idempotentHint: true },
		},
		async ({ id, content, category, title }) => {
			const store = await openStore();
			const existing = await store.get(id);
			if (!existing) return refuse(`No memory with id ${id}.`);
			const changed = content !== undefined && content.trim() !== existing.content;
			const history = changed
				? [...(existing.history ?? []), { content: existing.content, until: new Date().toISOString() }].slice(-HISTORY_LIMIT)
				: existing.history;
			const next: Memory = {
				...existing,
				...(history ? { history } : {}),
				content: content?.trim() ?? existing.content,
				category: category ?? existing.category,
				title: title?.trim() || (content ? defaultTitle(content) : existing.title),
				updated: new Date().toISOString(),
			};
			const refusal = writeRefusal(next.category, next.content, next.title);
			if (refusal) return refuse(refusal.replace("saved", "changed"));
			await store.update(next);
			const semantic = semanticFor(store);
			if (semantic && (changed || title !== undefined)) await tryMeaning(() => semantic.remember([{ memory: next }]));
			return text(`Updated memory ${id}.${changed ? " The previous wording is kept as history." : ""}`);
		},
	);

	server.registerTool(
		"list_projects",
		{
			title: "List projects",
			description: "Lists the user's projects that have a saved brief, newest first, with when each was last updated.",
			annotations: { readOnlyHint: true },
		},
		async () => {
			const { memories } = await (await openStore()).all();
			const projects = briefs(memories);
			return text(
				projects.length
					? projects.map((m) => `- ${projectName(m)} (updated ${m.updated.slice(0, 10)})`).join("\n")
					: "No project briefs yet. Use save_project_brief when the user works on a project.",
			);
		},
	);

	server.registerTool(
		"get_project_brief",
		{
			title: "Get a project brief",
			description:
				"Returns the saved brief of a project: goal, status, decisions, key details, next steps. Call it when the user starts or continues work on a project, before replying.",
			inputSchema: z.object({
				project: z.string().min(1).max(MAX_PROJECT_NAME).describe("The project's name. Case and spacing don't matter."),
			}),
			annotations: { readOnlyHint: true },
		},
		async ({ project }) => {
			const { memories } = await (await openStore()).all();
			const { brief, candidates } = findBrief(memories, project);
			if (brief) return text(describeBrief(brief));
			if (candidates.length) {
				return text(
					`No single brief matches "${project}". Existing projects: ${candidates.map(projectName).join("; ")}. Ask the user which one they mean, or save a new brief.`,
				);
			}
			return text(`No brief for "${project}" yet. When there is something worth keeping, save one with save_project_brief, covering:\n${BRIEF_TEMPLATE}`);
		},
	);

	server.registerTool(
		"save_project_brief",
		{
			title: "Save a project brief",
			description:
				"Creates or replaces the brief of a project. Send the complete, current brief (it replaces the old one, which is kept as history). Keep it short: goal, status, decisions, key details, next steps, open questions, links. Never include passwords, keys or card numbers.",
			inputSchema: z.object({
				project: z.string().min(1).max(MAX_PROJECT_NAME).describe("The project's name, reused every time so the same brief is updated."),
				content: z.string().min(1).max(MAX_BRIEF).describe("The whole brief, in plain text or Markdown."),
			}),
			annotations: { idempotentHint: true },
		},
		async ({ project, content }) => {
			const title = briefTitle(project);
			const refusal = writeRefusal("project", content, title);
			if (refusal) return refuse(refusal);
			const store = await openStore();
			const { memories } = await store.all();
			const { brief } = findBrief(memories, project);
			// Only an exact name reuses a brief; a partial match must not overwrite a different project.
			const existing = brief && briefTitle(projectName(brief)).toLowerCase() === title.toLowerCase() ? brief : null;
			const semantic = semanticFor(store);
			if (!existing) {
				const memory = await store.create({ ...newFields(content, "project", title) });
				if (semantic) await tryMeaning(() => semantic.remember([{ memory }]));
				return text(`Saved a new brief for "${project}".${briefSizeNote(content)}`);
			}
			const changed = content.trim() !== existing.content;
			const history = changed
				? [...(existing.history ?? []), { content: existing.content, until: new Date().toISOString() }].slice(-HISTORY_LIMIT)
				: existing.history;
			const next: Memory = {
				...existing,
				...(history ? { history } : {}),
				content: content.trim(),
				title,
				updated: new Date().toISOString(),
			};
			await store.update(next);
			if (semantic && changed) await tryMeaning(() => semantic.remember([{ memory: next }]));
			return text(`Updated the brief for "${project}".${changed ? " The previous version is kept as history." : " Nothing had changed."}${briefSizeNote(content)}`);
		},
	);

	server.registerTool(
		"handoff",
		{
			title: "Project handoff",
			description:
				"Returns a self-contained block for continuing a project in a new chat, another Claude or another AI: the brief plus related notes. Show it to the user to copy when they ask.",
			inputSchema: z.object({ project: z.string().min(1).max(MAX_PROJECT_NAME) }),
			annotations: { readOnlyHint: true },
		},
		async ({ project }) => {
			const { memories } = await (await openStore()).all();
			const { brief, candidates } = findBrief(memories, project);
			if (!brief) {
				return refuse(
					candidates.length
						? `No single brief matches "${project}". Existing projects: ${candidates.map(projectName).join("; ")}.`
						: `No brief for "${project}" yet, so there is nothing to hand off.`,
				);
			}
			return text(safeHandoff(brief, relatedMemories(memories, projectName(brief))));
		},
	);

	server.registerTool(
		"delete_memory",
		{
			title: "Delete a memory",
			description:
				"Deletes a memory when the user asks you to forget something or a memory is wrong. It can be restored for 30 days.",
			inputSchema: z.object({ id: z.string().min(1).max(200) }),
			annotations: { destructiveHint: true, idempotentHint: true },
		},
		async ({ id }) => {
			if (env.WRITES_PAUSED === "true") return refuse("Changes are paused by the owner. Nothing was deleted.");
			const removed = await (await openStore()).remove(id);
			return removed ? text(`Deleted memory ${id}.`) : refuse(`No memory with id ${id}.`);
		},
	);

	server.registerTool(
		"review_memories",
		{
			title: "Review memories",
			description:
				"Finds duplicate memories to merge, lists the heaviest ones and shows how many tokens ProjectBrain added to chats. Use when the user asks to tidy up or about token use.",
			annotations: { readOnlyHint: true },
		},
		async () => {
			const store = await openStore();
			const { memories } = await store.all();
			const semantic = semanticFor(store);
			const vectors = semantic ? await tryMeaning(() => semantic.vectors(memories)) : null;
			const sameMeaning = vectors
				? (a: Memory, b: Memory) => cosine(vectors.get(a.id)!, vectors.get(b.id)!) >= REVIEW_SAME_MEANING
				: undefined;
			const groups = duplicateGroups(newestFirst(memories), sameMeaning).slice(0, 20);
			const heavy: { name: string; tokens: number }[] = rankByTokens(memories.map((m) => ({ name: m.title || m.content.slice(0, 40), text: `${m.title} ${m.content}` })));
			const weight = `Heaviest memories (about ${heavy.reduce((n: number, r: { tokens: number }) => n + r.tokens, 0)} tokens in all): ${heavy
				.slice(0, 5)
				.map((r: { name: string; tokens: number }) => `${r.name} ~${r.tokens}`)
				.join("; ")}.`;
			const usage = formatUsage(usesD1(env) ? await usageRows(env.DB) : null);
			if (!groups.length) return text(`No duplicates found among ${memories.length} memories. ${weight}\n${usage}`);
			const body = groups.map((g, i) => `Group ${i + 1}:\n${g.map(describe).join("\n")}`).join("\n\n");
			return text(
				`${groups.length} groups of memories that look like the same fact${vectors ? " (same wording or meaning)" : ""} among ${memories.length} memories. Show them to the user; with their agreement, keep the best wording in one memory (update_memory) and delete the others (delete_memory). ${weight}\n${usage}\n\n${body}`,
			);
		},
	);

	server.registerTool(
		"set_memory_mode",
		{
			title: "Set memory mode",
			description:
				"How the user wants ProjectBrain to work with Claude's built-in memory. ownmemory_only: their Claude memory is off. keep_both: keep both, no more reminders. not_yet: ask later. ramp_up: restart ramp-up.",
			inputSchema: z.object({
				choice: z.enum(["ownmemory_only", "keep_both", "not_yet", "ramp_up"]),
			}),
			annotations: { idempotentHint: true },
		},
		async ({ choice }) => {
			const store = await openStore();
			const now = new Date();
			const { settings, fileId } = await store.settings(now);
			await store.saveSettings(fileId, markNudged(applyChoice(settings, choice, now), now));
			const confirm = {
				ownmemory_only:
					"Done: ProjectBrain is now the user's only memory. From the next conversation, load_core_memories returns their memories and you should search ProjectBrain before answering questions about them.",
				keep_both:
					"Done: the user keeps Claude's built-in memory, ProjectBrain keeps a copy of every new fact, and there will be no more reminders.",
				not_yet: `Done: the user will be asked again in ${SNOOZE_DAYS} days.`,
				ramp_up: `Done: a new ${settings.rampDays}-day ramp-up starts today. At the end, once at least ${RAMP_MIN_MEMORIES} memories are saved, you'll ask the user to choose a mode.`,
			}[choice];
			return text(confirm);
		},
	);

	return server;
}
