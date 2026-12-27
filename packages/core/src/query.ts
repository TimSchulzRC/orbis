// Queries as they are stored (JSON with ids) and run on the index. query-text.ts turns them into
// text and back, groups.ts sorts the results into groups.
//
// Properties match by name across all types and free properties.

import { dateOf, todayISO } from "./date";
import type { FileType } from "./filetype";
import type { Index } from "./graph";
import { assignerOf, inboxMark, saidTo, setAside } from "./inbox";
import { optionMatches, parseDate, parseNumber } from "./input";
import {
	type ComputedDef,
	type Item,
	isEmpty,
	META_TYPE,
	optionNames,
	type PropDef,
	propByName,
	type StatusGroup,
	titleKey,
	type ViewKind,
	type ViewTab,
} from "./model";
import { parseOrigin } from "./origin";
import { ME, peopleNamed, peopleText } from "./people";
import { compareNames } from "./text";
import { dateEnd, dateStart, doneAt, dueOf, isDone, statusOf, statusProp } from "./traits";

export type Ref = { id: string } | { this: true };
export type Op = ":" | "!=" | "<" | ">" | "<=" | ">=" | "empty";
export const STATUS_KEYS = ["open", "new", "active", "done"] as const;
export type StatusKey = (typeof STATUS_KEYS)[number];
export type Without = "type" | "parents" | "children" | "usage" | "openChildren";
/** `person`: an account id or ME. */
export type FieldValue = string | { ref: Ref } | { person: string };

export type Cond =
	| { and: Cond[] }
	| { or: Cond[] }
	| { not: Cond }
	| { type: string }
	| { typeName: string } // unknown name, kept so the text survives
	| { tag: string }
	| { under: Ref }
	| { in: Ref }
	| { linked: Ref }
	| { linkedUnder: Ref } // linked:under:[[X]] – connected to X or a descendant of X
	| { prop: string; op: Op; value?: FieldValue } // prop: a field, or "Project.status" (see `fieldPaths`)
	| { status: StatusKey }
	| { inbox: true } // what lies in the inbox, minus what is set aside
	| { pinned: true }
	| { blocked: true } // an open entry under "Blocked by" or "Waiting for" is set
	| { dormant: true } // it or something above it is done
	| { without: Without }
	| { file: true }
	| { filetype: FileType }
	| { text: string }
	| { unresolved: string }; // [[Title]] that does not exist

export interface QueryDef {
	where?: Cond;
	sort?: { key: string; desc?: boolean }[];
	/** Entries put in order by hand (ids): they come first, in this order, while there is no `sort`. */
	order?: string[];
	group?: string; // "path" | "status" | "statusGroup" | "type" | field or property name
	view?: ViewKind;
	columns?: string[];
	limit?: number;
	// display-only, set in the block editor
	title?: string;
	hideEmpty?: boolean;
	collapsed?: boolean; // starts closed (start page cards)
	/** query blocks with several views; the fields above mirror the first tab */
	tabs?: ViewTab[];
}

// Built-in fields, stored language-neutral.
export const FIELDS = [
	"title",
	"created",
	"updated",
	"due",
	"done",
	"next",
	"area",
	"above",
	"subtasks",
	"progress",
] as const;

/** The top-level AND parts of a condition; any other condition is its own single part. */
export function conjuncts(c: Cond): Cond[] {
	return "and" in c ? c.and : [c];
}

export interface EvalCtx {
	ix: Index;
	thisId?: string;
	today?: string;
}

interface FieldHit {
	kind: string; // property kind or "builtin"
	value: unknown; // raw stored value
	prop?: PropDef;
	inverse?: true; // read from the other side of a relation (not editable here)
}

/** Looks up a built-in field, type property or free property by name. */
export function fieldOf(item: Item, name: string, ix: Index): FieldHit | undefined {
	switch (name) {
		case "title":
			return { kind: "text", value: item.title };
		case "created":
			return { kind: "date", value: dateOf(item.created) };
		case "updated":
			return { kind: "date", value: dateOf(item.updated) };
		case "due": {
			const d = dueOf(item, ix.schemaOf(item));
			return d ? { kind: "date", value: d } : undefined;
		}
		case "done": {
			const d = doneAt(item, ix.schemaOf(item));
			return d ? { kind: "date", value: dateOf(d) } : undefined;
		}
		case "next": {
			const n = ix.nextTask(item.id, todayISO());
			return n ? { kind: "item", value: n.id } : undefined;
		}
		case "area": {
			const a = ix.area(item.id);
			return a ? { kind: "item", value: a } : undefined;
		}
		case "above": {
			const p = ix.parentOf(item.id);
			return p ? { kind: "item", value: p } : undefined;
		}
		case "progress": {
			// the share of the type's first progress: done entries below, or a number of another
			const pr = ix.progressOf(item);
			return pr?.total ? { kind: "number", value: percent(pr) } : undefined;
		}
		case "subtasks": {
			// children of the entry's own type (a task's sub-tasks); none: no value
			const n = item.type
				? ix.childrenOf(item.id).filter((c) => ix.get(c)?.type === item.type).length
				: 0;
			return n ? { kind: "number", value: n } : undefined;
		}
	}
	const key = titleKey(name);
	const schema = ix.schemaOf(item);
	if (key === "status") {
		const sp = statusProp(schema);
		if (sp) return { kind: "select", value: statusOf(item, schema)?.option.id, prop: sp };
	}
	const p = propByName(schema, name);
	if (p) {
		if (p.kind === "relation") return { kind: "relation", value: ix.relValues(item, p), prop: p };
		if (p.kind === "person")
			return { kind: "person", value: ix.peopleIn(item.props[p.id]).map((x) => x.id), prop: p };
		if (p.kind === "computed")
			return { kind: "number", value: computedValue(item, p.computed, ix), prop: p };
		if (p.kind === "status")
			return { kind: "select", value: statusOf(item, schema)?.option.id, prop: p };
		return { kind: p.kind, value: item.props[p.id], prop: p };
	}
	for (const [n, fv] of Object.entries(item.extra))
		if (titleKey(n) === key) return { kind: fv.k, value: fv.v };
	return inverseRelationHit(item, key, ix);
}

/** "count": the number of descendants; otherwise the percentage done, undefined when there is nothing to count. */
function computedValue(item: Item, c: ComputedDef | undefined, ix: Index): number | undefined {
	if (c?.fn === "count") return ix.countDescendants(item.id, c.of);
	const pr = ix.progressFor(item, c);
	return pr.total ? percent(pr) : undefined;
}

/**
 * The ways to read "Project.status" as a field and a field of the entries it points to. A name may
 * hold a dot of its own ("Nr. 1"), so there is one for each dot.
 */
export function fieldPaths(name: string): [field: string, rest: string][] {
	const steps = name.split(".");
	return steps
		.slice(1)
		.map((_, n) => [steps.slice(0, n + 1).join("."), steps.slice(n + 1).join(".")]);
}

/** The entries that the first field of "Project.status" points to, and the field to read there. */
function linkedField(item: Item, name: string, ix: Index) {
	for (const [field, rest] of fieldPaths(name)) {
		const hit = fieldOf(item, field, ix);
		if (hit?.kind !== "relation" && hit?.kind !== "item") continue;
		return { entries: isEmpty(hit.value) ? [] : ix.items(asIds(hit.value)), field: rest };
	}
	return;
}

/** The other side of a relation, by its inverse name ("Blockiert diese"). */
function inverseRelationHit(item: Item, key: string, ix: Index): FieldHit | undefined {
	for (const t of ix.types.values())
		for (const p of t.schema.properties) {
			if (p.kind !== "relation" || p.symmetric || !p.inverseName || titleKey(p.inverseName) !== key)
				continue;
			const sources = ix
				.backlinks(item.id)
				.filter((b) => b.kind === "rel" && b.prop === p.id && ix.get(b.from)?.type === t.id)
				.map((b) => b.from);
			return {
				kind: "relation",
				value: sources,
				prop: { ...p, name: p.inverseName },
				inverse: true,
			};
		}
	return undefined;
}

const percent = (pr: { done: number; total: number }) => Math.round((pr.done / pr.total) * 100);

/** A date in a query (+7d, today, 30.10.2026, 10/30/2026 …) → ISO; "2026-10" stays a month. */
export function relDate(v: string, today: string): string | undefined {
	if (/^\d{4}-\d{2}$/.test(v.trim())) return v.trim();
	return parseDate(v, today);
}

function num(v: unknown): number | undefined {
	if (typeof v === "number") return v;
	if (typeof v !== "string") return undefined;
	const n = Number(v.replace(/\s/g, ""));
	return Number.isNaN(n) ? parseNumber("de", v) : n;
}

function cmp(a: number | string, b: number | string, op: Op): boolean {
	switch (op) {
		case ":":
			return a === b;
		case "!=":
			return a !== b;
		case "<":
			return a < b;
		case ">":
			return a > b;
		case "<=":
			return a <= b;
		case ">=":
			return a >= b;
	}
	return false;
}

function resolveRef(r: Ref, ctx: EvalCtx): string | undefined {
	return "this" in r ? ctx.thisId : r.id;
}

/** A single value as a list, so single and multiple values compare alike. */
export function asIds(value: unknown): string[] {
	return Array.isArray(value) ? (value as string[]) : [String(value)];
}

/** For links and relations only ":" (contains) and "!=" (doesn't) can match. */
function membership(has: boolean, op: Op): boolean {
	return op === "!=" ? !has : op === ":" && has;
}

/** The names a field's value holds: of options or entries, else as they are written. */
function namesIn({ kind, prop, value }: FieldHit, ix: Index): string[] {
	const ids = asIds(value);
	if (kind === "item" || kind === "relation") return ids.map((id) => ix.get(id)?.title ?? "");
	return prop?.options ? optionNames(prop, ids) : ids.flatMap((x) => x.split(","));
}

const TRUE_WORDS = ["ja", "yes", "true", "1", "wahr", "x"];

function matchField(
	item: Item,
	c: { prop: string; op: Op; value?: FieldValue },
	ctx: EvalCtx,
): boolean {
	const v = c.value;
	// a comparison that has no value yet (a filter just added) lets everything through
	if (c.op !== "empty" && (v === undefined || v === "")) return true;
	const hit = fieldOf(item, c.prop, ctx.ix);
	const linked = hit ? undefined : linkedField(item, c.prop, ctx.ix);
	if (linked) return matchLinked(linked.entries, { ...c, prop: linked.field }, ctx);
	if (c.op === "empty") return !hit || isEmpty(hit.value);
	if (!hit || isEmpty(hit.value)) return c.op === "!=";
	if (typeof v === "object" && v && "ref" in v) {
		const target = resolveRef(v.ref, ctx);
		const has = !!target && asIds(hit.value).includes(target);
		return membership(has, c.op);
	}
	if (typeof v === "object" && v) {
		const id = v.person === ME ? ctx.ix.me : v.person;
		// the same field of another type may hold names: an option, a title, a text
		const ids =
			hit.kind === "person"
				? asIds(hit.value)
				: namesIn(hit, ctx.ix).flatMap((n) => peopleNamed(ctx.ix, n).map((p) => p.id));
		return membership(!!id && ids.includes(id), c.op);
	}
	const want = String(v ?? "");
	switch (hit.kind) {
		case "number": {
			const a = num(hit.value);
			const b = num(want);
			return a !== undefined && b !== undefined && cmp(a, b, c.op);
		}
		case "date": {
			const today = ctx.today ?? todayISO();
			const b = relDate(want, today);
			if (!b) return false;
			const raw = String(hit.value);
			const a = c.prop === "due" ? dateEnd(raw) : dateStart(raw);
			// "due:2026-10" matches the whole month
			if (c.op === ":" && b.length === 7) return a.startsWith(b);
			return cmp(a, b, c.op);
		}
		case "checkbox": {
			const b = TRUE_WORDS.includes(want.toLowerCase());
			return cmp(hit.value === true ? 1 : 0, b ? 1 : 0, c.op);
		}
		case "select":
		case "status": {
			const ids = asIds(hit.value);
			const names = hit.prop ? optionNames(hit.prop, ids) : ids;
			const has =
				names.some((n) => titleKey(n) === titleKey(want)) ||
				ids.includes(want) ||
				// option names in either language and status synonyms ("in Arbeit", "done") match too
				!!hit.prop?.options?.some((o) => ids.includes(o.id) && optionMatches(hit.prop!, o, want));
			if (c.op === ":") return has;
			if (c.op === "!=") return !has;
			return names.some((n) => cmp(titleKey(n), titleKey(want), c.op));
		}
		case "person": {
			const ids = asIds(hit.value);
			return membership(
				peopleNamed(ctx.ix, want).some((p) => ids.includes(p.id)),
				c.op,
			);
		}
		case "list":
		case "relation":
		case "item": {
			return membership(
				namesIn(hit, ctx.ix).some((n) => titleKey(n) === titleKey(want)),
				c.op,
			);
		}
		default: {
			const a = String(hit.value).toLowerCase();
			const b = want.toLowerCase();
			if (c.op === ":") return a.includes(b);
			if (c.op === "!=") return !a.includes(b);
			const an = num(hit.value);
			const bn = num(want);
			if (an !== undefined && bn !== undefined) return cmp(an, bn, c.op);
			return cmp(a, b, c.op);
		}
	}
}

/** Like a field with several values: one that fits is enough, "is not" and "is empty" ask for all. */
function matchLinked(
	entries: Item[],
	c: { prop: string; op: Op; value?: FieldValue },
	ctx: EvalCtx,
): boolean {
	if (c.op === "empty") return entries.every((x) => matchField(x, c, ctx));
	const not = c.op === "!=";
	const op = not ? ":" : c.op;
	const group = op === ":" && c.prop === "status" && STATUS_KEYS.find((s) => s === c.value);
	const one: Cond = group ? { status: group } : { ...c, op };
	return entries.some((x) => matches(x, one, ctx)) !== not;
}

/** The status groups that `status:open` (or new, active, done) covers. */
export function statusKeyGroups(key: StatusKey): StatusGroup[] {
	if (key === "open") return ["todo", "active"];
	return [key === "new" ? "todo" : key];
}

const isUntyped = (item: Item, ix: Index) =>
	item.kind === "note" && item.type !== META_TYPE && ix.typeOf(item) === null;

/** Belongs nowhere yet: a note without a type, or a file no note uses, with no place and no pin. */
export function isLoose(item: Item, ix: Index): boolean {
	if (item.pinned || ix.parentOf(item.id)) return false;
	if (item.kind === "file") return ix.usedIn(item.id).length === 0;
	return isUntyped(item, ix);
}

/** The account that made it, also one no longer here. */
const madeBy = (item: Item) => parseOrigin(item.createdBy ?? "").person?.id;

/** Whose inbox a loose entry lies in by itself: its maker's. Undefined, everybody's: made by nobody who is here. */
export function makerOf(item: Item, ix: Index): string | undefined {
	const maker = madeBy(item);
	return maker && ix.peopleIn([maker]).some((p) => !p.left) ? maker : undefined;
}

/**
 * In the inbox of `me`, "Back tomorrow" aside: spoken to in it, kept there or checked off (InboxMark),
 * else while it is loose and theirs. A done status takes it out either way, until somebody says more.
 */
export function liesInInbox(item: Item, ix: Index, me = ix.me): boolean {
	const said = saidTo(item, me);
	const schema = ix.schemaOf(item);
	if (isDone(item, schema)) return !!said && said.at >= (doneAt(item, schema) ?? 0);
	if (said) return true;
	const { since, by } = inboxMark(item, me);
	if (since !== undefined && (!by || assignerOf(item, ix, me))) return since > 0;
	if (!isLoose(item, ix)) return false;
	const maker = makerOf(item, ix);
	// checked off by its maker before they left, it does not come to everybody
	return maker ? maker === me : inboxMark(item, madeBy(item)).since !== 0;
}

export function matches(item: Item, c: Cond, ctx: EvalCtx): boolean {
	const ix = ctx.ix;
	if ("and" in c) return c.and.every((x) => matches(item, x, ctx));
	if ("or" in c) return c.or.some((x) => matches(item, x, ctx));
	if ("not" in c) return !matches(item, c.not, ctx);
	if ("type" in c) return item.type === c.type && (c.type === META_TYPE || ix.types.has(c.type));
	if ("typeName" in c || "unresolved" in c) return false;
	if ("tag" in c) return item.tags.some((t) => t === c.tag || t.startsWith(`${c.tag}/`));
	if ("under" in c) {
		const id = resolveRef(c.under, ctx);
		if (!id) return false;
		const area = ix.descendants(id);
		if (area.has(item.id)) return true;
		// a file also belongs where it is used: embedded or linked in an entry below (or in X itself)
		return (
			item.kind === "file" && ix.usedIn(item.id).some((b) => b.from === id || area.has(b.from))
		);
	}
	if ("in" in c) {
		const id = resolveRef(c.in, ctx);
		return !!id && ix.parentOf(item.id) === id;
	}
	if ("linked" in c) {
		const id = resolveRef(c.linked, ctx);
		return !!id && ix.connected(id).has(item.id);
	}
	if ("linkedUnder" in c) {
		const id = resolveRef(c.linkedUnder, ctx);
		if (!id) return false;
		const area = ix.descendants(id);
		for (const x of ix.connected(item.id)) if (x === id || area.has(x)) return true;
		return false;
	}
	if ("status" in c) {
		const s = statusOf(item, ix.schemaOf(item));
		return !!s && statusKeyGroups(c.status).includes(s.group);
	}
	if ("inbox" in c)
		return ix.readers().some((me) => !setAside(item, me) && liesInInbox(item, ix, me));
	if ("without" in c) {
		switch (c.without) {
			case "type":
				return isUntyped(item, ix);
			case "parents":
				return !ix.parentOf(item.id);
			case "children":
				return ix.childrenOf(item.id).length === 0;
			case "usage":
				return item.kind === "file"
					? ix.usedIn(item.id).length === 0
					: !ix.backlinks(item.id).some((b) => b.kind !== "rel");
			case "openChildren":
				return ix.openChildren(item.id).length === 0;
		}
	}
	if ("file" in c) return item.kind === "file";
	if ("pinned" in c) return !!item.pinned;
	if ("blocked" in c) return ix.isBlocked(item);
	if ("dormant" in c) return ix.isDormant(item);
	if ("filetype" in c) return item.file?.filetype === c.filetype;
	if ("text" in c) {
		const hay = [item.title, item.tags.join(" "), item.body, item.file?.name ?? ""]
			.join("\n")
			.toLowerCase();
		return c.text
			.toLowerCase()
			.split(/\s+/)
			.every((w) => hay.includes(w));
	}
	return matchField(item, c, ctx);
}

function leaves(c: Cond | undefined, out: Cond[] = []): Cond[] {
	if (!c) return out;
	if ("and" in c) for (const x of c.and) leaves(x, out);
	else if ("or" in c) for (const x of c.or) leaves(x, out);
	else if ("not" in c) leaves(c.not, out);
	else out.push(c);
	return out;
}

/** Type ids a query refers to that no longer exist ("type deleted"). */
function missingTypes(c: Cond | undefined, ix: Index): string[] {
	return leaves(c).flatMap((x) => {
		if ("type" in x && x.type !== META_TYPE && !ix.types.has(x.type)) return [x.type];
		if ("typeName" in x) return [x.typeName];
		return [];
	});
}

export function typesIn(c: Cond | undefined): string[] {
	return leaves(c).flatMap((x) => ("type" in x ? [x.type] : []));
}

/** Types the query names plus those of the first `sample` items, existing ones only. */
export function viewTypeIds(
	where: Cond | undefined,
	items: Pick<Item, "type">[],
	ix: Index,
	sample = 200,
): string[] {
	return [
		...new Set([...typesIn(where), ...items.slice(0, sample).map((i) => i.type ?? "")]),
	].filter((id) => ix.types.has(id));
}

/** The node paths are relative to: the under:/in: target of the query, else the page. */
export function pathBase(def: QueryDef, ctx: EvalCtx): string | undefined {
	let base: string | undefined;
	const walk = (x: Cond) => {
		if (base) return;
		if ("and" in x) x.and.forEach(walk);
		else if ("under" in x) base = resolveRef(x.under, ctx);
		else if ("in" in x) base = resolveRef(x.in, ctx);
	};
	if (def.where) walk(def.where);
	return base ?? ctx.thisId;
}

interface QueryResult {
	items: Item[];
	total: number;
	missingTypes: string[];
}

export function runQuery(def: QueryDef, ctx: EvalCtx): QueryResult {
	const ix = ctx.ix;
	const wantTypes = typesIn(def.where).includes(META_TYPE);
	const found = ix.live.filter(
		(i) => (wantTypes || i.type !== META_TYPE) && (!def.where || matches(i, def.where, ctx)),
	);
	const items = sortItems(found, def.sort, ix);
	if (!def.sort?.length && def.order?.length) {
		const at = new Map(def.order.map((id, n) => [id, n]));
		const rank = (i: Item) => at.get(i.id) ?? Number.POSITIVE_INFINITY;
		// stable: what was never placed by hand follows in the usual order
		items.sort((a, b) => rank(a) - rank(b) || 0);
	}
	return {
		items: def.limit ? items.slice(0, def.limit) : items,
		total: items.length,
		missingTypes: missingTypes(def.where, ix),
	};
}

const GROUP_RANK: Record<StatusGroup, number> = { active: 0, todo: 1, done: 3 };
const NO_STATUS_RANK = 2; // between not started and done

function sortItems(items: Item[], sort: QueryDef["sort"], ix: Index): Item[] {
	const keyed = items.map((i) => ({ i, k: sortKeys(i, sort, ix) }));
	keyed.sort((a, b) => {
		for (let n = 0; n < a.k.length; n++) {
			const x = a.k[n];
			const y = b.k[n];
			if (x === y) continue;
			if (x === undefined) return 1; // empty values last, in both directions
			if (y === undefined) return -1;
			const diff =
				typeof x === "number" && typeof y === "number" ? x - y : compareNames(String(x), String(y));
			return sort?.[n]?.desc ? -diff : diff;
		}
		return a.i.title.localeCompare(b.i.title);
	});
	return keyed.map((x) => x.i);
}

type SortKey = string | number | undefined;

function sortKeys(item: Item, sort: QueryDef["sort"], ix: Index): SortKey[] {
	if (sort?.length) return sort.map((s) => sortKey(item, s.key, ix));
	const schema = ix.schemaOf(item);
	const s = statusOf(item, schema);
	return [s ? GROUP_RANK[s.group] : NO_STATUS_RANK, dueOf(item, schema), item.title.toLowerCase()];
}

function sortKey(item: Item, name: string, ix: Index): SortKey {
	if (name === "created" || name === "updated") return item[name];
	if (name === "title") return item.title.toLowerCase();
	if (titleKey(name) === "status") {
		const schema = ix.schemaOf(item);
		const s = statusOf(item, schema);
		return s && GROUP_RANK[s.group] * 100 + (statusProp(schema)?.options?.indexOf(s.option) ?? 0);
	}
	const hit = fieldOf(item, name, ix);
	const v = hit?.value;
	if (!hit || isEmpty(v)) return undefined;
	if (hit.prop?.options && typeof v === "string")
		return hit.prop.options.findIndex((o) => o.id === v);
	// entries named (a project, the place): by their titles, not their ids
	if (hit.kind === "relation" || hit.kind === "item")
		return (
			asIds(v)
				.map((id) => ix.get(id)?.title.toLowerCase() ?? "")
				.join(",") || undefined
		);
	if (hit.kind === "person") return peopleText(ix, asIds(v)).toLowerCase();
	if (Array.isArray(v)) return v.join(",");
	if (typeof v === "number") return v;
	if (typeof v === "boolean") return v ? 1 : 0;
	return String(v).toLowerCase();
}

/** Keeps AND flat so it reads as one line of chips. */
export function andWhere(a: Cond | undefined, b: Cond | undefined): Cond | undefined {
	if (!a || !b) return a ?? b;
	return { and: [...conjuncts(a), ...conjuncts(b)] };
}

export function tabDef(base: Cond | undefined, tab: ViewTab): QueryDef {
	return {
		where: andWhere(base, tab.where),
		sort: tab.sort,
		order: tab.order,
		group: tab.group,
		columns: tab.columns,
		view: tab.kind,
	};
}
