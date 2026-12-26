// Reading: one item with everything about it, lists, the full-text search and what is going on.

import { dateOf, todayISO } from "@orbis/core/date";
import { findDrawings } from "@orbis/core/drawing";
import type { Index } from "@orbis/core/graph";
import {
	type FileMeta,
	type Item,
	META_TYPE,
	type PropDef,
	type UpdateEntry,
} from "@orbis/core/model";
import { originText } from "@orbis/core/origin";
import { findSection, type Heading, outline, page } from "@orbis/core/outline";
import { valueNames } from "@orbis/core/people";
import { type QueryDef, relDate, runQuery, tabDef } from "@orbis/core/query";
import { blocksAsText } from "@orbis/core/query-blocks";
import { parseQuery, printQuery } from "@orbis/core/query-text";
import { excerpt, searchHits } from "@orbis/core/search";
import { typeTabs } from "@orbis/core/setup";
import { running } from "@orbis/core/today";
import { doneAt, dueOf, isDone, statusOf } from "@orbis/core/traits";
import { OpError, type Ops, placeKind } from "../ops";
import type { GetOptions } from "../schemas";
import { activityFeed, changeTexts, entryHead } from "./activity";
import { commentInfo } from "./comments";
import { shq } from "./files";
import { bareRef, minute, progressText } from "./text";
import { versionOf } from "./version";

export const QUERY_HELP =
	'type:Name #tag under:[[X]] in:[[X]] linked:[[X]] linked:under:[[X]] status:open|new|active|done (open = new or active) property:value property<value property:empty relation.property:value (of the entries a relation, above or area points to: Project.status:active "Blocked by".due<+7d; one that fits is enough); a property of people also takes me, the user (Editor:me); without:type|parents|children|usage pinned inbox blocked dormant (it or something above it done) file filetype:image|pdf; space=AND, |=OR, -=NOT, (…); sort:field group:path|status|type limit:n. German keywords work too.';

/** Longer bodies and file texts come as their outline unless a part is asked for. */
export const LONG_TEXT = 12000;
/** The characters of a page when max_chars is not given. */
const PAGE_CHARS = 12000;
/** Children and updates in one answer; the rest with children_offset / updates_offset. */
const CHILDREN = 60;
const UPDATES = 15;

/** For an answer that leaves out what is empty. */
const some = <T>(list: T[]) => (list.length ? list : undefined);

type Facts = Record<string, unknown>;

/** An item with its facts, links, children, updates and text. */
export function get(
	ops: Ops,
	ref: string,
	opts: GetOptions = {},
): Facts & { id: string; children?: { id: string }[] } {
	const i = ops.resolve(ref);
	const ix = ops.index();
	const { path: _, ...head } = brief(ix, i);
	const free = Object.entries(i.extra).map(([k, v]) => [k, v.v]);
	const progress = ix.progressOf(i);
	const done = doneAt(i, ix.schemaOf(i));
	const blockers = ix.blockers(i);
	return {
		...head,
		version: versionOf(i),
		part_of: ix.get(ix.parentOf(i.id))?.title,
		path: ix.pathText(ix.ancestors(i.id)) || undefined,
		properties: propValues(ix, i),
		free_properties: free.length ? Object.fromEntries(free) : undefined,
		progress: progress && progressText(progress),
		done: done ? dateOf(done) : undefined,
		blocked_by: some(blockers.by.map((x) => `${x.title} [${x.id}]`)),
		waiting_for: blockers.waiting,
		...(i.file && fileInfo(ops, i, i.file, opts)),
		...linkInfo(ix, i),
		...childInfo(ix, i, opts.children_offset),
		...updateInfo(i.updates, opts.updates_offset),
		...commentInfo(i, opts.comments_offset),
		...bodyInfo(ops, i, opts),
		suggestion: i.suggestion,
		created: dateOf(i.created),
		updated: minute(i.updated),
	};
}

/** An item in a few facts, its path counted from `base`. */
function brief(ix: Index, i: Item, base?: string) {
	const schema = ix.schemaOf(i);
	const type = ix.typeName(i.type);
	const status = statusOf(i, schema);
	const path = base ? ix.relPath(base, i.id) : ix.ancestors(i.id);
	return {
		id: i.id,
		title: i.title,
		...(i.kind === "file"
			? { file: `${i.file?.filetype} ${i.file?.name}` }
			: type
				? { type }
				: { kind: placeKind(i, ix) }),
		pinned: i.pinned ? true : undefined,
		status: status && `${status.option.name} (${status.group})`,
		due: dueOf(i, schema),
		path: path?.length ? ix.pathText(path) : undefined,
		tags: some(i.tags),
	};
}

function propValues(ix: Index, i: Item): Facts | undefined {
	const value = (p: PropDef): unknown => {
		if (p.kind === "relation") return some(ix.relValues(i, p).map((id) => ix.get(id)?.title));
		if (p.kind === "computed") {
			if (p.computed?.fn === "count") return ix.countDescendants(i.id, p.computed.of);
			const { done, total } = ix.progressFor(i, p.computed);
			return `${done}/${total}`;
		}
		const v = i.props[p.id];
		return v === undefined ? v : (valueNames(ix, p, v)?.join(", ") ?? v);
	};
	const values = (ix.schemaOf(i)?.properties ?? [])
		.map((p) => [p.name, value(p)] as const)
		.filter(([, v]) => v !== undefined);
	return values.length ? Object.fromEntries(values) : undefined;
}

function fileInfo(ops: Ops, i: Item, f: FileMeta, opts: GetOptions) {
	const ix = ops.index();
	const url = `${ops.filesUrl}/${i.id}`;
	const media = ["image", "audio", "video"].includes(f.filetype);
	// a text read from another content (replaced, undone) is not shown; it is read anew
	const reading = !media && ops.blobs.needsWork(i);
	return {
		file: {
			name: f.name,
			filetype: f.filetype,
			mime: f.mime,
			size: f.size,
			hash: f.hash,
			pages: f.pages,
			width: f.width,
			height: f.height,
			duration: f.duration,
			versions_before: f.history?.length || undefined,
			download: url,
			download_curl: `curl -fsS -H "Authorization: Bearer $ORBIS_TOKEN" -o ${shq(f.name)} ${shq(url)}`,
			replace_curl: `curl -fsS -X PUT -H "Authorization: Bearer $ORBIS_TOKEN" --data-binary @${shq(f.name)} ${shq(url)}`,
		},
		used_in: ix.usedIn(i.id).map((b) => `${ix.get(b.from)?.title} (${b.kind})`),
		...(reading
			? { text_note: "The server is still reading this file's text; get it again in a moment." }
			: f.text && opts.include_body !== false
				? textPart("text", ops.blobs.text(f)!, opts)
				: {}),
	};
}

function linkInfo(ix: Index, i: Item) {
	const to = new Set([...ix.textLinks(i).map((l) => l.to), ...i.refs]);
	const from = ix.backlinks(i.id);
	return {
		refs: some([...to].map((id) => ix.get(id)?.title).filter(Boolean)),
		linked_from: some([
			...new Set(from.filter((b) => b.kind !== "rel").map((b) => ix.get(b.from)?.title)),
		]),
		related_by: some(
			from
				.filter((b) => b.kind === "rel")
				.map((b) => {
					const other = ix.get(b.from)!;
					const p = ix.schemaOf(other)?.properties.find((x) => x.id === b.prop);
					return `${p?.inverseName || p?.name}: ${other.title}`;
				}),
		),
	};
}

function childInfo(ix: Index, i: Item, offset = 0) {
	const children = ix.items(ix.childrenOf(i.id));
	const all = children.length;
	const from = Math.min(offset, all);
	const to = Math.min(from + CHILDREN, all);
	const below = ix.descendants(i.id).size;
	return {
		children: all ? children.slice(from, to).map((c) => brief(ix, c, i.id)) : undefined,
		children_range:
			from > 0 || to < all
				? `${from + 1}–${to} of ${all}${to < all ? ` – more with children_offset: ${to}` : ""}`
				: undefined,
		descendants_total: below > all ? below : undefined,
	};
}

/** The newest updates, the newest last, as posted; `offset` skips the newest ones. */
function updateInfo(updates: UpdateEntry[], offset = 0) {
	const all = updates.length;
	const skip = Math.min(offset, all);
	const start = Math.max(0, all - skip - UPDATES);
	return {
		updates: all
			? updates
					.slice(start, all - skip)
					.map((u) => ({ at: minute(u.at), by: originText(u.by), text: u.text }))
			: undefined,
		updates_range:
			skip > 0 || start > 0
				? `${skip + 1}–${all - start} newest of ${all}${start > 0 ? ` – older ones with updates_offset: ${skip + UPDATES}` : ""}`
				: undefined,
	};
}

function bodyInfo(ops: Ops, i: Item, opts: GetOptions) {
	// a drawing's text is what its text elements say; the drawing itself is for people
	const drawings = findDrawings(i.body).flatMap(({ id }) => {
		const d = i.drawings?.[id];
		return d ? [{ id, elements: d.count, text: d.text }] : [];
	});
	return { drawings: some(drawings), ...bodyPart(ops, i, opts) };
}

function bodyPart(ops: Ops, i: Item, opts: GetOptions): Facts {
	if (opts.include_body === false) return {};
	if (!i.body) {
		if (!i.file && (opts.section || opts.offset !== undefined))
			throw new OpError(`"${i.title}" has no body.`);
		return {};
	}
	const body = blocksAsText(i.body, ops.store.lang(), ops.index());
	// the parts of a file are those of its text
	return i.file ? { body } : textPart("body", body, opts);
}

/**
 * A body or a file text for an answer, under `key`: whole when short; long (over LONG_TEXT
 * characters, with headings) as its outline unless a part is asked for; a section, a page
 * (offset/max_chars, offsets always counted from the start of the whole text) or all of it.
 */
function textPart(key: "body" | "text", text: string, opts: GetOptions): Facts {
	const out: Facts = {};
	const heads = outline(text);
	const fmt = (h: Heading) => `${"#".repeat(h.level)} ${h.text} · at ${h.offset} · ${h.size} chars`;
	let start = 0;
	let end = text.length;
	if (opts.section) {
		const h = sectionNamed(opts.section, heads, key);
		[start, end] = [h.offset, h.offset + h.size];
		out.section = `${h.path} · level ${h.level} · at ${h.offset} · ${h.size} of ${text.length} chars`;
	}
	const wantsPart =
		opts.section || opts.full || opts.offset !== undefined || opts.max_chars !== undefined;
	if (!wantsPart && text.length > LONG_TEXT && heads.length >= 2)
		return {
			[`${key}_length`]: text.length,
			outline: heads.map(fmt),
			[`${key}_note`]: `The ${key} has ${text.length} characters, so here is its outline instead. Read a part with section (a heading or a path like "A > B"), a page with offset (+ max_chars), or all of it with full: true.`,
		};
	if (opts.outline) out.outline = heads.map(fmt);
	if (opts.full) return { ...out, [key]: text.slice(start, end) };
	const from = opts.offset ?? start;
	if (from < start || from >= end)
		throw new OpError(
			opts.section
				? `offset ${from} is outside the section "${opts.section}" (${start}–${end}).`
				: `offset ${from} is past the end of the ${key} (${text.length} characters).`,
		);
	const pg = page(text.slice(0, end), from, opts.max_chars ?? PAGE_CHARS);
	out[key] = pg.text;
	if (pg.from > start || pg.next !== undefined)
		out[`${key}_range`] =
			`characters ${pg.from}–${pg.to} of ${opts.section ? `the section (${start}–${end})` : text.length}`;
	if (pg.next !== undefined)
		out[`${key}_more`] =
			`More from offset ${pg.next}: get with ${opts.section ? `section "${opts.section}" and ` : ""}offset: ${pg.next}.`;
	return out;
}

function sectionNamed(name: string, heads: Heading[], key: "body" | "text"): Heading {
	const found = findSection(heads, name);
	if ("heading" in found) return found.heading;
	if (!heads.length)
		throw new OpError(`The ${key} has no headings; read it with offset/max_chars.`);
	const list = (hs: Heading[]) =>
		hs
			.slice(0, 40)
			.map((h) => `- ${h.path} (at ${h.offset})`)
			.join("\n");
	throw new OpError(
		found.candidates.length
			? `Several sections match "${name}". Name one by its path:\n${list(found.candidates)}`
			: `No heading matches "${name}". Headings:\n${list(heads)}${heads.length > 40 ? "\n…" : ""}`,
	);
}

/** `q` may also be a type name: its list as its first view shows it. */
export function query(ops: Ops, q: string, opts: { context?: string; limit?: number } = {}) {
	const ix = ops.ix;
	const typeId = ix.typeByName(bareRef(q));
	let def: QueryDef;
	if (typeId) def = tabDef({ type: typeId }, typeTabs(ix.types.get(typeId)!, ops.store.lang())[0]!);
	else {
		const p = parseQuery(q, ix);
		if (p.errors.length)
			throw new OpError(`Query not understood: ${p.errors.join(", ")}. Syntax: ${QUERY_HELP}`);
		def = p.def;
	}
	const thisId = opts.context ? ops.resolve(opts.context).id : undefined;
	const res = runQuery(def, { ix, thisId });
	return {
		query: printQuery(def, ops.store.lang(), ix),
		list: typeId ? ix.typePlural(typeId) : undefined,
		total: res.total,
		missing_types: some(res.missingTypes),
		base: thisId,
		items: res.items.slice(0, opts.limit ?? def.limit ?? 60),
	};
}

export function search(ops: Ops, q: string, limit = 15) {
	const ix = ops.ix;
	const hits = q.trim()
		? searchHits(ops.store.searchIndex, q, 100)
		: ix.live
				.toSorted((a, b) => b.updated - a.updated)
				.map((i) => ({ id: i.id, terms: [] as string[] }));
	return hits
		.map((h) => ({ i: ix.get(h.id), terms: h.terms }))
		.filter((h): h is { i: Item; terms: string[] } => !!h.i && h.i.type !== META_TYPE)
		.slice(0, limit)
		.map(({ i, terms }) => {
			if (!q.trim()) return { item: i };
			const text = i.body || (i.file && ops.blobs.text(i.file)) || "";
			const e = excerpt(text, q, 160, terms);
			return { item: i, snippet: e.text || undefined, heading: e.heading };
		});
}

/** What is going on, like the start page: due, active, blocked, and what changed lately. */
export function focus(ops: Ops, touched?: Set<string>) {
	const ix = ops.ix;
	const line = (i: Item) => {
		touched?.add(i.id);
		return ops.line(i);
	};
	const today = todayISO();
	const in7 = relDate("+7d", today)!;
	const open = ix.live.filter((i) => !isDone(i, ix.schemaOf(i)));
	// nothing from finished projects in the urgent lists
	const withDue = open.flatMap((i) => {
		const due = dueOf(i, ix.schemaOf(i));
		return due && !ix.isDormant(i) ? [{ i, due }] : [];
	});
	return {
		today,
		overdue: withDue.filter((x) => x.due < today).map((x) => line(x.i)),
		due_next_7_days: withDue.filter((x) => x.due >= today && x.due <= in7).map((x) => line(x.i)),
		// as "In progress" on the Today page
		active: running(ix).map(({ item: i }) => {
			const next = ix.nextTask(i.id, today);
			if (next) touched?.add(next.id);
			return (
				line(i) +
				(next ? ` · next: “${next.title}”` : "") +
				(i.updates.length ? ` · last update: “${i.updates.at(-1)!.text}”` : "")
			);
		}),
		blocked: open.filter((i) => ix.isBlocked(i)).map(line),
		inbox: runQuery({ where: { inbox: true } }, { ix }).total,
		changed_by_people_last_3_days: peopleChanged(ops, touched),
		recent_activity: activityFeed(ops, { days: 3, limit: 10 }).entries.map((e) => {
			if (e.doc) touched?.add(e.doc);
			return `${entryHead(ops, e)}${e.changes.length ? `: ${changeTexts(ops, e).join("; ")}` : ""}`;
		}),
	};
}

/** Items people changed by hand in the app lately (what an agent should look at first), with the way to see how. */
function peopleChanged(ops: Ops, touched?: Set<string>): string | undefined {
	const { entries } = activityFeed(ops, { days: 3, by: "people", limit: 200 });
	const items = entries.filter((e) => e.doc);
	for (const e of items) touched?.add(e.doc);
	const titles = [
		...new Set(items.map((e) => `"${ops.store.records.get(e.doc)?.title || e.title}"`)),
	];
	if (!titles.length) return undefined;
	return `${titles.slice(0, 15).join(", ")}${titles.length > 15 ? ` and ${titles.length - 15} more` : ""} – see what changed with activity days=3 by="people"`;
}
