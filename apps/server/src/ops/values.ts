// Property values as agents give them – by name, tolerant – and how they get into an entry.

import { todayISO } from "@orbis/core/date";
import { DATE_HELP, InputError, matchOption, parseDateTime, parseNumber } from "@orbis/core/input";
import {
	type Item,
	type OptionDef,
	type PropDef,
	propByName,
	setRel,
	type TypeSchema,
	touch,
	type Value,
} from "@orbis/core/model";
import { matchPerson } from "@orbis/core/people";
import { applyRelWrite, planRelation, type RelError, type RelWrite } from "@orbis/core/placement";
import type * as Y from "yjs";
import { OpError, type Ops } from "../ops";

export function propNamed(schema: TypeSchema | undefined, name: string): PropDef {
	const p = propByName(schema, name);
	if (!p)
		throw new OpError(
			`Unknown property "${name}"${schema ? ` on type ${schema.name}. Properties: ${schema.properties.map((x) => x.name).join(", ") || "none"}` : " (no type)"}. Properties belong to a type: add it to the type with update_type, or give the item a type that has it.`,
		);
	return p;
}

/** An option name ("Pausiert") wins over the group it belongs to. */
export function optionNamed(p: PropDef, name: string): OptionDef | undefined {
	try {
		return matchOption(p, name);
	} catch (e) {
		if (e instanceof InputError) return undefined;
		throw e;
	}
}

/** What to store for a value as given: `rels` for a relation, else `value` (null clears it). */
export function toValue(
	ops: Ops,
	p: PropDef,
	raw: unknown,
	item: Item | undefined,
): { value?: Value | null; rels?: string[] } {
	if (raw === null || raw === "") {
		if (p.kind === "relation" && (p.above || p.mirror)) return { rels: [] };
		if (p.kind === "status" || (p.kind === "select" && !p.multiple && p.default))
			throw new OpError(`"${p.name}" has a default and cannot be empty; set another option.`);
		return { value: null };
	}
	const list = Array.isArray(raw) ? raw.map(String) : undefined;
	const text = String(raw).trim();
	switch (p.kind) {
		case "text":
		case "url":
			return { value: String(raw) };
		case "number": {
			// plain notation first (1234.5), then German (1.234,5 / 1,5)
			const plain = typeof raw === "number" ? raw : Number(text);
			const n = Number.isNaN(plain) ? parseNumber("de", text) : plain;
			if (n === undefined || Number.isNaN(n))
				throw new OpError(`"${p.name}" needs a number, got "${raw}".`);
			return { value: n };
		}
		case "checkbox":
			return { value: ["true", "yes", "ja", "1", "x"].includes(String(raw).toLowerCase()) };
		case "date": {
			const today = todayISO();
			const date = parseDateTime(text, today) || (p.range && dateRange(text, today));
			if (date) return { value: date };
			throw new OpError(
				`"${p.name}" needs ${DATE_HELP}${p.range ? ", or start/end" : ""}; got "${raw}".`,
			);
		}
		case "select":
		case "status":
			if (!p.multiple) return { value: matchOption(p, String(raw)).id };
			return { value: (list ?? String(raw).split(",")).map((x) => matchOption(p, x).id) };
		case "person": {
			const ids = (list ?? text.split(",")).map((x) => matchPerson(ops.ix, x));
			if (ids.length > 1 && !p.multiple) throw new OpError(`"${p.name}" takes one person.`);
			return { value: [...new Set(ids)] };
		}
		case "relation": {
			const rels = (list ?? [String(raw)]).map((x) => ops.resolve(x).id);
			if (item && rels.includes(item.id))
				throw new OpError(`"${p.name}" of "${item.title}" cannot point to itself.`);
			return { rels };
		}
		case "computed":
			throw new OpError(`"${p.name}" is computed and cannot be set.`);
	}
}

/** "start/end", either side may be empty. Tries every slash, since a date itself may contain one. */
function dateRange(s: string, today: string): string | undefined {
	for (let i = s.indexOf("/"); i >= 0; i = s.indexOf("/", i + 1)) {
		const a = s.slice(0, i).trim();
		const b = s.slice(i + 1).trim();
		const from = a ? parseDateTime(a, today) : "";
		const to = b ? parseDateTime(b, today) : "";
		if (from !== undefined && to !== undefined && (from || to)) return `${from}/${to}`;
	}
	return undefined;
}

/** A relation value still to be set with setRelation. */
export interface LaterRelation {
	p: PropDef;
	ids: string[];
}

/** What a call gives for an entry's properties, read before anything is written. */
interface GivenProps {
	values: Record<string, Value | null>;
	/** Links kept in the entry itself, for writeLinks. */
	links: LaterRelation[];
	/** Relations that follow the place and mirrors write elsewhere: for setRelation, once the entry's own change is done. */
	later: LaterRelation[];
}

export function readProps(
	ops: Ops,
	item: Item | undefined,
	schema: TypeSchema | undefined,
	props: Record<string, unknown> = {},
): GivenProps {
	const given: GivenProps = { values: {}, links: [], later: [] };
	for (const [name, raw] of Object.entries(props)) {
		const p = propNamed(schema, name);
		const { value, rels } = toValue(ops, p, raw, item);
		if (rels) (p.above || p.mirror ? given.later : given.links).push({ p, ids: rels });
		else if (value !== undefined) given.values[p.id] = value;
	}
	return given;
}

export function writeLinks(doc: Y.Doc, item: Item | undefined, links: LaterRelation[]) {
	for (const { p, ids } of links) {
		if (!p.multiple) for (const old of item?.rels[p.id] ?? []) setRel(doc, p.id, old, false);
		for (const r of ids) setRel(doc, p.id, r, true);
	}
}

/**
 * Sets a relation that follows the place or a mirror, after the entry's own change: either
 * writes elsewhere (a place, the other side). A single one takes the first value, a multiple one
 * adds; an empty value removes them all. Moving an entry in the inbox is left to the user (see
 * guardInbox), except the entry `fresh` that is being created.
 */
export function setRelation(
	ops: Ops,
	id: string,
	{ p, ids }: LaterRelation,
	origin: string,
	fresh?: string,
) {
	const ix = ops.index();
	const item = ix.get(id)!;
	const values = ix.relValues(item, p);
	const plans = ids.length
		? (p.multiple ? ids : ids.slice(0, 1)).map((x) => [x, true] as const)
		: values.map((x) => [x, false] as const);
	const writes: RelWrite[] = [];
	for (const [x, on] of plans) {
		const w = planRelation(ix, id, p, x, on);
		if ("error" in w) {
			// a sub-task goes along with a task above it that is being removed too
			if (w.error === "via" && !on && ix.ancestors(x).some((h) => values.includes(h))) continue;
			throw new OpError(relationError(ops, p, item, x, w));
		}
		writes.push(...w);
	}
	for (const w of writes)
		if ("parent" in w && w.id !== fresh) ops.guardInbox(ix.get(w.id)!, "placing it");
	for (const w of writes)
		ops.store.change(w.id, origin, (doc) => {
			applyRelWrite(doc, w);
			touch(doc);
		});
	ops.store.flush();
}

function relationError(ops: Ops, p: PropDef, item: Item, target: string, e: RelError): string {
	const ix = ops.index();
	const title = ix.get(target)?.title ?? target;
	switch (e.error) {
		case "gone":
			return `"${p.name}" shows the other side of a relation that no longer exists.`;
		case "type": {
			const type = p.above ?? p.mirror?.type;
			return `"${title}" is not a ${type ? ix.typeName(type) : "note"}.`;
		}
		case "cycle":
			return p.above
				? `"${item.title}" cannot go below "${title}": that is part of it (a cycle).`
				: `"${title}" cannot go below "${item.title}": that is part of it (a cycle).`;
		case "via": {
			const via = ix.get(e.via ?? "")?.title;
			return p.above
				? `"${item.title}" gets its "${p.name}" from "${via}" above it, so it cannot be removed; set another one or move the entry with place.`
				: `"${title}" gets its "${ix.mirrored(p)?.name}" from "${via}" above it, so it cannot be removed here; move it with place.`;
		}
	}
}
