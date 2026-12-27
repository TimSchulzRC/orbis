// What changed and who changed it, as text for agents.

import { DAY_MS } from "@orbis/core/date";
import { textDiff, unifiedDiff } from "@orbis/core/diff";
import { type Item, META_TYPE, SETTINGS_ID, type Value } from "@orbis/core/model";
import { originText, parseOrigin } from "@orbis/core/origin";
import { valueNames } from "@orbis/core/people";
import type { ActivityEvent, FieldChange } from "@orbis/core/protocol";
import { OpError, type Ops, placeKind } from "../ops";
import { cut, minuteText, titleOf } from "./text";

interface ActivityOpts {
	/** an ISO time, an entry id or the cursor of the last call: the entries changed after it */
	since?: string;
	days?: number;
	ref?: string;
	under?: string;
	by?: string;
	limit?: number;
	/** text changes as diffs (default true) */
	diff?: boolean;
}

/** Diff lines per entry and per answer: the rest via the history tool. */
const DIFF_LINES = 40;
const DIFF_BUDGET = 400;
/** Entries read from the log at once. */
const BATCH = 200;

/** One block per entry, changes readable, text changes as diffs. */
export function activity(ops: Ops, opts: ActivityOpts, me = "", touched?: Set<string>): string {
	const { entries, cursor, more } = activityFeed(ops, opts, me);
	for (const e of entries) if (e.doc) touched?.add(e.doc);
	const about = (ref: string) => {
		const i = ops.resolveAny(ref);
		touched?.add(i.id);
		return `"${i.title}"`;
	};
	const oldestFirst = opts.since !== undefined;
	const days = opts.days ?? 7;
	const scope = [
		oldestFirst ? `since ${opts.since}` : `in the last ${days} day(s)`,
		opts.under && `under ${about(opts.under)}`,
		opts.ref && `of ${about(opts.ref)}`,
		opts.by && `by ${opts.by}`,
	].filter(Boolean);
	const head = `${entries.length}${more ? "+" : ""} change(s) ${scope.join(" · ")} (${oldestFirst ? "oldest" : "newest"} first)`;
	const windowStart = new Date(Date.now() - days * DAY_MS).toISOString();
	const next = !more
		? `cursor: ${cursor} – pass it as since next time to get only what changed after this call.`
		: oldestFirst
			? `More changes after these: call activity again with since="${cursor}".`
			: `More, older changes than these: raise limit, or go through all of them oldest first with since="${windowStart}". For your next session: cursor ${cursor}.`;
	let budget = DIFF_BUDGET;
	const blocks = entries.map((e) => {
		const lines = [entryHead(ops, e), ...changeTexts(ops, e).map((c) => `  ${c}`)];
		if (opts.diff !== false && e.changes.some((c) => c.field === "body" && c.diff)) {
			const d = entryDiff(ops, e.id, budget);
			budget -= d.shown;
			lines.push(...d.lines);
		}
		return lines.join("\n");
	});
	return [head, next, ...blocks].join("\n\n");
}

/** The text change of an entry as indented diff lines, at most `budget` of them. */
function entryDiff(ops: Ops, event: number, budget: number): { lines: string[]; shown: number } {
	const t = ops.store.versions.ofEvent(event);
	if (!t) return { lines: [], shown: 0 };
	const rest = `history ref=${t.doc} from=${t.from ?? 0} to=${t.to}`;
	if (budget <= 0) return { lines: [`  (diff left out, the answer is long: ${rest})`], shown: 0 };
	const u = unifiedDiff(textDiff(t.before, t.after), {
		maxLines: Math.min(DIFF_LINES, budget),
		maxWidth: 240,
	});
	const lines = u.text.split("\n").map((l) => `    ${l}`);
	if (u.total > u.shown) lines.push(`    … ${u.total - u.shown} more line(s): ${rest}`);
	return { lines, shown: u.shown };
}

/**
 * Activity entries, newest first – or, with `since` (an ISO time or the cursor of the last
 * call), the entries changed after it, oldest first, and the cursor to pass next time.
 * `under`: an item and everything below it ("part of"), deleted items included; `by`: who.
 */
export function activityFeed(
	ops: Ops,
	opts: ActivityOpts,
	me = "",
): { entries: ActivityEvent[]; cursor: string; more: boolean } {
	ops.store.flush(); // edits that arrived moments ago
	const now = ops.store.events.mark();
	const docs = opts.under
		? [...subtree(ops, ops.resolveAny(opts.under).id)]
		: opts.ref
			? [ops.resolveAny(opts.ref).id]
			: undefined;
	const match = opts.by ? byFilter(opts.by, me) : () => true;
	const after = opts.since !== undefined ? feedPosition(ops, opts.since) : undefined;
	const limit = opts.limit ?? (after ? 100 : 40);
	const entries: ActivityEvent[] = [];
	let more = false;
	let pos = after;
	let before: number | undefined;
	const since = after ? undefined : now - (opts.days ?? 7) * DAY_MS;
	while (!more) {
		const batch = ops.store.events.list({ after: pos, since, before, docs, limit: BATCH });
		for (const e of batch) {
			if (pos) pos = { ts: e.ts, id: e.id };
			else before = e.id;
			if (!match(e.origin)) continue;
			if (entries.length === limit) {
				more = true;
				break;
			}
			entries.push(e);
		}
		if (batch.length < BATCH) break;
	}
	// more to come: on from the last entry given; else from now (an entry changed later moves past it)
	const last = entries.at(-1);
	const cursor = more && after && last ? `${last.ts}-${last.id}` : `${now}-0`;
	return { entries, cursor, more };
}

/** `since` as a feed position: a cursor ("<time>-<id>"), an entry id, or a date/time. */
function feedPosition(ops: Ops, since: string): { ts: number; id: number } {
	const s = since.trim();
	const cur = /^(\d+)-(\d+)$/.exec(s);
	if (cur) return { ts: Number(cur[1]), id: Number(cur[2]) };
	if (/^\d+$/.test(s)) {
		const id = Number(s);
		const ts = ops.store.events.time(id);
		if (ts === undefined)
			throw new OpError(
				`No activity entry has the id ${s}. since takes the cursor of the last call, an entry id or an ISO time.`,
			);
		return { ts, id };
	}
	const t = Date.parse(s);
	if (Number.isNaN(t))
		throw new OpError(
			`since "${since}" is neither a cursor nor a time. Use the cursor of the last call or an ISO time like 2026-11-01T08:00.`,
		);
	return { ts: t, id: 0 };
}

/** An item and everything below it, deleted items included (their removal is a change too). */
export function subtree(ops: Ops, root: string): Set<string> {
	const kids = new Map<string, string[]>();
	for (const r of ops.store.records.values())
		if (r.place) kids.set(r.place.parent, [...(kids.get(r.place.parent) ?? []), r.id]);
	const out = new Set<string>();
	const stack = [root];
	while (stack.length) {
		const x = stack.pop()!;
		if (out.has(x)) continue;
		out.add(x);
		stack.push(...(kids.get(x) ?? []));
	}
	return out;
}

/**
 * Who an activity filter means: "people" (in the app), "agents", "imports", "others" (anyone
 * but the caller), or a name – a person's own edits ("Tim"), an agent ("claude-code") or an
 * agent for a person ("claude-code for Tim"). Several with commas.
 */
function byFilter(by: string, me: string): (origin: string) => boolean {
	const mine = parseOrigin(me);
	const tests = by
		.split(",")
		.map((x) => x.trim().toLowerCase())
		.filter(Boolean)
		.map((w): ((o: string) => boolean) => {
			if (["people", "persons", "humans", "person", "menschen", "personen"].includes(w))
				return (o) => parseOrigin(o).kind === "web";
			if (["agents", "agent"].includes(w)) return (o) => parseOrigin(o).kind === "agent";
			if (["imports", "import"].includes(w)) return (o) => parseOrigin(o).kind === "import";
			if (["others", "andere"].includes(w))
				return (o) => {
					const a = parseOrigin(o);
					const who = a.person?.id ?? a.person?.name;
					const sameKind = a.kind === mine.kind && a.name === mine.name;
					return !(sameKind && who === (mine.person?.id ?? mine.person?.name));
				};
			return (o) => {
				const a = parseOrigin(o);
				const named = a.kind === "web" || a.kind === "agent";
				return (named && a.name.toLowerCase() === w) || originText(o).toLowerCase() === w;
			};
		});
	// an entry can carry several origins ("web:…, agent:…"): it matches if one of them does
	return (origin) => origin.split(",").some((o) => tests.some((t) => t(o.trim())));
}

/** "2026-11-01 10:23 · Tim · updated "Mapping" [id] · Task (step s…)". */
export function entryHead(ops: Ops, e: ActivityEvent): string {
	const item = ops.store.records.get(e.doc);
	const verb = e.undoes ? (e.redo ? "redid (undo of an undo) – " : "undid a step – ") : "";
	const what = !e.doc
		? e.title
		: e.doc === SETTINGS_ID
			? `${verb}${e.kind} the workspace settings`
			: `${verb}${e.kind} "${item ? titleOf(item) : e.title}" [${e.doc}]${item ? ` · ${kindOf(ops, item)}` : ""}`;
	return `${minuteText(e.ts)} · ${originText(e.origin)} · ${what}${e.step ? ` (step ${e.step})` : ""}`;
}

function kindOf(ops: Ops, i: Item): string {
	const ix = ops.index();
	if (i.type === META_TYPE) return "type";
	if (i.kind === "file") return "file";
	return ix.typeName(i.type) ?? placeKind(i, ix);
}

/** The changes of an entry in plain words: names instead of ids, from → to. */
export function changeTexts(ops: Ops, e: ActivityEvent): string[] {
	return e.changes.map((c) => changeText(ops, e.doc, c)).filter(Boolean);
}

function changeText(ops: Ops, doc: string, c: FieldChange): string {
	const { records } = ops.store;
	const ix = ops.index();
	const [, area, key] = /^([pxr]):(.*)$/s.exec(c.field) ?? [];
	if (area === "x") return `${key}: ${fromTo(c, short)}`;
	if (area) {
		const schema = records.get(records.get(doc)?.type ?? "")?.schema;
		const p = [...(schema?.properties ?? []), ...(schema?.removedProperties ?? [])].find(
			(x) => x.id === key,
		);
		const name = p?.name ?? key!;
		if (area === "r") return addedRemoved(name, c, (ids) => titles(ops, ids));
		const value = (v: unknown) => {
			if (v === null || v === "") return "–";
			const names = p && v !== undefined && valueNames(ix, p, v as Value);
			return names ? names.join(", ") || "–" : short(v);
		};
		return `${name}: ${fromTo(c, value)}`;
	}
	switch (c.field) {
		case "title":
			return `title: ${fromTo({ ...c, to: c.to ?? "" }, short)}`;
		case "type":
			return `type: ${ix.typeName(c.from as string) ?? "–"} → ${ix.typeName(c.to as string) ?? "–"}`;
		case "pinned":
			return c.to ? "pinned" : "unpinned";
		case "parents":
			return addedRemoved("part of", c, (ids) => titles(ops, ids));
		case "refs":
			return addedRemoved("refs", c, (ids) => titles(ops, ids));
		case "tags":
			return addedRemoved("tags", c, (tags) => tags.map((t) => `#${t}`).join(" "));
		case "body":
			return `text: ${c.from ?? 0} → ${c.to ?? 0} characters`;
		case "rules":
			return "agent_rules changed";
		case "update":
			return c.to === undefined
				? `update deleted: ${short(c.from, 400)}`
				: `update posted: ${short(c.to, 400)}`;
		case "comment":
			return c.to === undefined
				? `comment deleted: ${short(c.from, 400)}`
				: `commented: ${short(c.to, 400)}`;
		case "thread":
			return c.to ? "conversation closed" : "conversation opened again";
		case "schema":
			return "type definition changed (properties or capabilities)";
		case "views":
			return "views of the type's page changed";
		case "file":
			return `file replaced: ${short(c.from ?? "")} → ${short(c.to ?? "")}`;
		case "suggestion":
			return c.to ? "suggestion made" : "suggestion accepted or dismissed";
		case "op":
			return c.to === "undone" ? "operation undone" : "operation changed";
		default:
			return c.field;
	}
}

/** Strings quoted, long values cut. */
const short = (x: unknown, max = 120) =>
	typeof x === "string" ? `"${cut(x, max)}"` : cut(JSON.stringify(x), max);

function fromTo(c: FieldChange, text: (v: unknown) => string): string {
	const side = (v: unknown) => (v === undefined ? "–" : text(v));
	return `${side(c.from)} → ${side(c.to)}`;
}

/** "tags + #a #b, tags − #c" */
function addedRemoved(name: string, c: FieldChange, text: (list: string[]) => string): string {
	const added = (c.to as string[] | undefined) ?? [];
	const removed = (c.from as string[] | undefined) ?? [];
	return [
		added.length && `${name} + ${text(added)}`,
		removed.length && `${name} − ${text(removed)}`,
	]
		.filter(Boolean)
		.join(", ");
}

const titles = (ops: Ops, ids: string[]) =>
	ids.map((id) => `"${ops.store.records.get(id)?.title ?? id}"`).join(", ");
