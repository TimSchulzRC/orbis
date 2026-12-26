// Behaviour hangs on these type capabilities, never on a type id or name. Read capabilities only
// through this module.
import type * as Y from "yjs";
import { dayOf, todayISO } from "./date";
import { sameValue } from "./equal";
import type { Index } from "./graph";
import type { T } from "./i18n";
import {
	type Capabilities,
	type ComputedDef,
	type Item,
	type ItemInit,
	inboxMarkOf,
	initItem,
	isEmpty,
	metaMap,
	type OptionDef,
	type Patch,
	type PropDef,
	type PropKind,
	type StatusGroup,
	setInboxMark,
	setProp,
	shortId,
	statusParts,
	type TypeSchema,
	type Value,
} from "./model";
import { ME } from "./people";

export function caps(schema?: TypeSchema): Capabilities {
	return schema?.capabilities ?? {};
}

function propById(schema: TypeSchema | undefined, id?: string): PropDef | undefined {
	return id ? schema?.properties.find((p) => p.id === id) : undefined;
}

/** Drives "open" in queries, boards, progress and "In progress". readSchema leaves at most one. */
export function statusProp(schema?: TypeSchema): PropDef | undefined {
	return schema?.properties.find((p) => p.kind === "status");
}

export function isStatusProp(schema: TypeSchema | undefined, p: PropDef): boolean {
	return statusProp(schema)?.id === p.id;
}

export function isMulti(p: PropDef): boolean {
	return p.kind === "select" && !!p.multiple;
}

/** A single select or the status: one option id. */
export function isSingle(p: PropDef): boolean {
	return (p.kind === "select" && !p.multiple) || p.kind === "status";
}

/** Select or status: a property with options. */
export function hasOptions(p: PropDef): boolean {
	return p.kind === "select" || p.kind === "status";
}

/** Also accepts a value stored before the select switched between single and multiple. */
export function optionIds(v: Value | undefined | null): string[] {
	if (Array.isArray(v)) return v.map(String);
	return typeof v === "string" && v ? [v] : [];
}

/** What a new status starts with: one option per group. */
export function defaultStatusOptions(t: T): OptionDef[] {
	return [
		{ id: shortId("st"), name: t("group.todo"), group: "todo", color: "gray" },
		{ id: shortId("st"), name: t("group.active"), group: "active", color: "amber" },
		{ id: shortId("st"), name: t("group.done"), group: "done", color: "green" },
	];
}

/**
 * What to write when a property changes its kind. A status is single, `fresh` is used if it has no
 * options. Leaving the status drops the groups and what an option sets. Values stay as they are.
 */
export function kindPatch(
	p: Pick<PropDef, "options" | "default">,
	kind: PropKind,
	fresh: OptionDef[] = [],
): Patch<Omit<PropDef, "id">> {
	if (kind === "status") {
		const parts = statusParts({ ...p, options: p.options?.length ? p.options : fresh });
		return { kind, multiple: null, options: parts.options, default: parts.default ?? null };
	}
	if (kind === "select")
		return { kind, options: (p.options ?? []).map(({ group: _, sets: _sets, ...o }) => o) };
	return { kind };
}

/** The status always gets one, even without a default. */
export function defaultOption(p: PropDef): string | undefined {
	if (!isSingle(p)) return undefined;
	const d = p.default && p.options?.some((o) => o.id === p.default) ? p.default : undefined;
	return d ?? (p.kind === "status" ? p.options?.[0]?.id : undefined);
}

/** "Due date": lets "overdue" and "this week" work for any type. */
export function dueProp(schema?: TypeSchema): PropDef | undefined {
	const p = propById(schema, caps(schema).due);
	return p?.kind === "date" ? p : undefined;
}

interface StatusValue {
	option: OptionDef;
	group: StatusGroup;
}

export function statusOf(item: Item, schema?: TypeSchema): StatusValue | undefined {
	const p = statusProp(schema);
	if (!p) return undefined;
	// no value (the status came later) or a removed option: the default
	const id = item.props[p.id];
	const option =
		p.options?.find((o) => o.id === id) ?? p.options?.find((o) => o.id === defaultOption(p));
	if (!option) return undefined;
	return { option, group: option.group ?? "todo" };
}

export function isDone(item: Item, schema?: TypeSchema): boolean {
	return statusOf(item, schema)?.group === "done";
}

/** "Erledigt am": when the status last entered the done group; undefined unless done. */
export function doneAt(item: Item, schema?: TypeSchema): number | undefined {
	return isDone(item, schema) ? item.doneAt : undefined;
}

/** Who writes (`me`), and who can be assigned. */
type Team = Pick<Index, "me" | "members">;

/** The kinds of properties a status can set. */
const SETTABLE: PropKind[] = ["date", "person", "select", "checkbox"];
export const isSettable = (p: PropDef) => SETTABLE.includes(p.kind);

/** What a status puts into a date: the day it is set on. */
export const TODAY = "today";

/**
 * What a status sets besides itself. A person can be ME, whoever sets the status. What it names
 * and no longer exists is left out: a property, an option, somebody who left.
 */
export function setsOf(
	schema: TypeSchema | undefined,
	option: OptionDef | undefined,
	team: Team,
): { prop: PropDef; value: Value }[] {
	return Object.entries(option?.sets ?? {}).flatMap(([id, stored]) => {
		const prop = propById(schema, id);
		const value = prop && liveValue(prop, stored, team);
		return prop && value !== undefined ? [{ prop, value }] : [];
	});
}

function liveValue(p: PropDef, v: Value, team: Team): Value | undefined {
	if (p.kind === "date") return v === TODAY ? v : undefined;
	if (p.kind === "checkbox") return typeof v === "boolean" ? v : undefined;
	const known = p.kind === "select" ? p.options : p.kind === "person" ? team.members() : [];
	const ids = optionIds(v).filter(
		(id) => (p.kind === "person" && id === ME) || known?.some((x) => x.id === id),
	);
	if (!ids.length) return undefined;
	if (p.multiple) return ids;
	return p.kind === "person" ? ids.slice(0, 1) : ids[0];
}

/** The values an entry gets with `status`, by property id. */
export function setBy(
	schema: TypeSchema | undefined,
	status: Value | null | undefined,
	team: Team,
): Record<string, Value> {
	const option = statusProp(schema)?.options?.find((o) => o.id === status);
	const out: Record<string, Value> = {};
	for (const { prop, value } of setsOf(schema, option, team)) {
		if (prop.kind === "date") out[prop.id] = todayISO();
		else if (prop.kind === "person") {
			const ids = optionIds(value).flatMap((id) => (id === ME ? (team.me ?? []) : id));
			if (ids.length) out[prop.id] = [...new Set(ids)];
		} else out[prop.id] = value;
	}
	return out;
}

/** Sets a value. A new status also writes what it sets besides, over what is there. */
export function writeProp(
	doc: Y.Doc,
	schema: TypeSchema | undefined,
	propId: string,
	value: Value | null | undefined,
	team: Team,
	at = Date.now(),
) {
	const isNew = doc.getMap<Value>("props").get(propId) !== value;
	putProp(doc, schema, propId, value, team, at);
	if (isNew && statusProp(schema)?.id === propId)
		for (const [id, v] of Object.entries(setBy(schema, value, team)))
			putProp(doc, schema, id, v, team, at);
}

/** Several at once: the status first, so that a value given wins over what the status sets. */
export function writeProps(
	doc: Y.Doc,
	schema: TypeSchema | undefined,
	values: Record<string, Value | null>,
	team: Team,
) {
	const status = statusProp(schema)?.id;
	const ids = Object.keys(values);
	for (const id of [...ids.filter((x) => x === status), ...ids.filter((x) => x !== status)])
		writeProp(doc, schema, id, values[id], team);
}

/**
 * This one value and nothing besides (writeProp). For the status this keeps meta.done in step: set
 * to `at` when entering the done group, removed when leaving it. Moving between two done options
 * keeps the first date. People it is assigned to find it in their inbox (assign).
 */
export function putProp(
	doc: Y.Doc,
	schema: TypeSchema | undefined,
	propId: string,
	value: Value | null | undefined,
	{ me }: Pick<Team, "me">,
	at = Date.now(),
) {
	if (propById(schema, propId)?.kind === "person") {
		const was = optionIds(doc.getMap<Value>("props").get(propId));
		setProp(doc, propId, value);
		return assign(doc, schema, was, optionIds(value), me, at);
	}
	const sp = statusProp(schema);
	if (!sp || sp.id !== propId) return setProp(doc, propId, value);
	const groupOf = (v: unknown) =>
		v == null ? undefined : (sp.options?.find((o) => o.id === v)?.group ?? "todo");
	const was = groupOf(doc.getMap("props").get(propId));
	setProp(doc, propId, value);
	const meta = metaMap(doc);
	if (groupOf(value) === "done") {
		if (was !== "done" || !meta.has("done")) meta.set("done", at);
	} else if (meta.has("done")) meta.delete("done");
}

/**
 * Into the inbox of everybody newly in `now`, unless they did it themselves or have it there
 * already. Whoever no property names any more has it there no longer.
 */
function assign(
	doc: Y.Doc,
	schema: TypeSchema | undefined,
	was: string[],
	now: string[],
	by: string | undefined,
	at: number,
) {
	const props = doc.getMap<Value>("props");
	const named = (schema?.properties ?? []).flatMap((p) =>
		p.kind === "person" ? optionIds(props.get(p.id)) : [],
	);
	for (const id of was) {
		const mark = inboxMarkOf(doc, id);
		if (!named.includes(id) && mark?.by) setInboxMark(doc, id, { said: mark.said });
	}
	for (const id of now)
		if (by && id !== by && !was.includes(id)) {
			const mark = inboxMarkOf(doc, id);
			if (!mark?.since || mark.by) setInboxMark(doc, id, { said: mark?.said, since: at, by });
		}
}

/** Properties that block the item while set ("Blocked by", "Waiting for"). */
export function blockingProps(schema?: TypeSchema): PropDef[] {
	return (
		schema?.properties.filter((p) => p.blocks && (p.kind === "relation" || p.kind === "text")) ?? []
	);
}

/** The option a new card in a status group's column gets. */
export function firstOfGroup(
	schema: TypeSchema | undefined,
	group: StatusGroup,
): OptionDef | undefined {
	return statusProp(schema)?.options?.find((o) => (o.group ?? "todo") === group);
}

/** End of a date range. */
export function dueOf(item: Item, schema?: TypeSchema): string | undefined {
	const p = dueProp(schema);
	if (!p) return undefined;
	const v = item.props[p.id];
	return typeof v === "string" && v ? dateEnd(v) : undefined;
}

/** The first day of a date value or range, without its time. */
export function dateStart(v: string) {
	return dayOf(v.split("/")[0]!);
}
/** The last day of a date value or range, without its time. */
export function dateEnd(v: string) {
	return dayOf(v.split("/").at(-1)!);
}

export function hasUpdates(schema?: TypeSchema): boolean {
	return caps(schema).updates === true;
}

/** The type's progress: its first computed property "Fortschritt" (share of done descendants, or of two numbers). */
export function progressProp(schema?: TypeSchema): PropDef | undefined {
	return schema?.properties.find(isProgressProp);
}

export function isProgressProp(p: PropDef): boolean {
	return p.kind === "computed" && p.computed?.fn !== "count";
}

/** A relation that follows the place ("Projekt" of a task): see PropDef.above. */
export function isAboveProp(p: PropDef | undefined): p is PropDef & { above: string } {
	return p?.kind === "relation" && !!p.above;
}

/** A progress read from two number properties of the entry (ComputedDef.value and total), not from the entries below. */
export function fromNumbers(c: Pick<ComputedDef, "fn" | "value" | "total"> | undefined): boolean {
	return !!c && c.fn !== "count" && (c.value !== undefined || c.total !== undefined);
}

/** What the progress counts: the bar in the page's head, `progress` in queries, a project's next task. */
export function progressSpec(
	schema?: TypeSchema,
): { of?: string; value?: string; total?: string } | undefined {
	const p = progressProp(schema);
	if (!p) return undefined;
	return fromNumbers(p.computed)
		? { value: p.computed?.value ?? "", total: p.computed?.total ?? "" }
		: { of: p.computed?.of };
}

/**
 * The two numbers of a progress: the page shows them next to the bar in its head, to edit there, and
 * not as rows too. None while there is no bar (no total yet): then both are rows to fill in.
 */
export function numbersInBar(
	item: Item,
	schema: TypeSchema | undefined,
	ix: Pick<Index, "progressFor">,
): { value: PropDef; total: PropDef } | undefined {
	const c = progressProp(schema)?.computed;
	if (!c || !fromNumbers(c) || !ix.progressFor(item, c).total) return undefined;
	const value = propById(schema, c.value);
	const total = propById(schema, c.total);
	return value?.kind === "number" && total ? { value, total } : undefined;
}

export function template(
	schema?: TypeSchema,
): { body?: string; values?: Record<string, Value> } | undefined {
	return caps(schema).template;
}

/** Template values win over the selects' defaults. */
export function initialProps(schema?: TypeSchema): Record<string, Value> {
	const out: Record<string, Value> = { ...(template(schema)?.values ?? {}) };
	for (const p of schema?.properties ?? []) {
		const d = defaultOption(p);
		if (d && out[p.id] === undefined) out[p.id] = d;
	}
	return out;
}

/**
 * What a new entry starts with: the values `given` (null: explicitly none), else what its status
 * sets, else the type's initial ones.
 */
function startProps(
	schema: TypeSchema | undefined,
	given: Record<string, Value | null>,
	team: Team,
): Record<string, Value> {
	const initial = initialProps(schema);
	const status = statusProp(schema)?.id ?? "";
	const all = { ...initial, ...setBy(schema, given[status] ?? initial[status], team), ...given };
	return Object.fromEntries(Object.entries(all).filter((e): e is [string, Value] => e[1] !== null));
}

/** Writes a new entry, whose values are the `given` ones and what it starts with besides. */
export function initEntry(
	doc: Y.Doc,
	schema: TypeSchema | undefined,
	{
		props: given = {},
		...init
	}: Omit<ItemInit, "props"> & { props?: Record<string, Value | null> },
	team: Team,
) {
	initItem(doc, init);
	for (const [id, v] of Object.entries(startProps(schema, given, team)))
		putProp(doc, schema, id, v, team);
}

/** An entry gets a type: it starts with these values where it has none yet, and with the `given` ones. */
export function startWith(
	doc: Y.Doc,
	schema: TypeSchema | undefined,
	item: Item,
	team: Team,
	given: Record<string, Value | null> = {},
) {
	const has = { ...item.props, ...given };
	const isNew = has[statusProp(schema)?.id ?? ""] === undefined;
	const start = isNew ? startProps(schema, {}, team) : initialProps(schema);
	for (const [id, v] of Object.entries(start))
		if (has[id] === undefined) putProp(doc, schema, id, v, team);
	writeProps(doc, schema, given, team);
}

/**
 * Undo: what was `set` gets the values it had in `was`, and the inboxes of the people named before
 * and now hold what they did. A property somebody changed since keeps its value.
 */
export function putBack(
	doc: Y.Doc,
	schema: TypeSchema | undefined,
	was: Item,
	set: Record<string, Value>,
	team: Team,
) {
	const now = doc.getMap<Value>("props");
	const props = Object.keys(set).filter((id) => sameValue(now.get(id), set[id]));
	const people = props
		.filter((id) => propById(schema, id)?.kind === "person")
		.flatMap((id) => [...optionIds(was.props[id]), ...optionIds(now.get(id))]);
	for (const id of props) putProp(doc, schema, id, was.props[id], team, was.doneAt);
	for (const id of new Set(people)) setInboxMark(doc, id, was.inboxes?.[id] ?? null);
}

/** Whether there is something to show. A select's default is not counted (see `defaultOption`). */
export function hasValue(
	item: Item,
	p: PropDef,
	ix: Pick<Index, "relValues" | "progressFor" | "peopleIn">,
): boolean {
	if (p.kind === "relation") return ix.relValues(item, p).length > 0;
	if (p.kind === "person") return ix.peopleIn(item.props[p.id]).length > 0;
	if (p.kind === "computed")
		return p.computed?.fn === "count" || ix.progressFor(item, p.computed).total > 0;
	return !isEmpty(item.props[p.id]);
}

/** What a page can show: every property, a computed one only once it has a value. The page folds the empty ones away. */
export function visibleProps(
	item: Item,
	schema: TypeSchema,
	ix: Pick<Index, "relValues" | "progressFor" | "peopleIn">,
): PropDef[] {
	return schema.properties.filter((p) => p.kind !== "computed" || hasValue(item, p, ix));
}
