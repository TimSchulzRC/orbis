// The inbox panel's own views ("To-dos"): everything a view's filter matches, whether it lies in
// the inbox or not. Its entries fall in three parts: the open ones on top, then, folded, the ones set
// aside (the status options the view names, such as "Paused") and the done ones, the last done
// first. A column's filter narrows all three by its values: the options of a status or select
// property, the entries a relation names (a task's project). It names columns and values by name,
// so one filter fits the same view in several workspaces.

import type { Index } from "./graph";
import { type Item, titleKey, type ViewTab } from "./model";
import { fieldOf, runQuery, tabDef } from "./query";
import { isDone, statusOf } from "./traits";

/** Column → the values it may have (both as titleKey); an empty list: any. */
export type QuickFilter = Record<string, string[]>;

export interface TabSplit {
	open: Item[];
	aside: Item[];
	done: Item[];
	missingTypes: string[];
}

const ids = (v: unknown): string[] =>
	Array.isArray(v) ? v.map(String) : v == null || v === "" ? [] : [String(v)];

/**
 * What an entry has in a column, by name: the options of a status or select property, the titles
 * of the entries a relation or the place names. undefined: the column has no such values.
 */
export function columnValues(item: Item, column: string, ix: Index): string[] | undefined {
	const hit = fieldOf(item, column, ix);
	if (!hit) return [];
	const options = hit.prop?.options;
	if (options?.length)
		return ids(hit.value).flatMap((id) => {
			const o = options.find((x) => x.id === id);
			return o ? [o.name] : [];
		});
	if (hit.kind === "relation" || hit.kind === "item")
		return ids(hit.value).flatMap((id) => {
			const e = ix.get(id);
			return e ? [e.title] : [];
		});
	return undefined;
}

export function matchesQuick(item: Item, ix: Index, filter: QuickFilter) {
	for (const [column, wanted] of Object.entries(filter)) {
		if (!wanted.length) continue;
		const has = columnValues(item, column, ix) ?? [];
		if (!has.some((v) => wanted.includes(titleKey(v)))) return false;
	}
	return true;
}

export function splitTab(view: ViewTab, ix: Index, filter: QuickFilter = {}): TabSplit {
	const res = runQuery(tabDef(undefined, view), { ix });
	const aside = new Set(view.aside ?? []);
	const out: TabSplit = { open: [], aside: [], done: [], missingTypes: res.missingTypes };
	for (const item of res.items) {
		if (!matchesQuick(item, ix, filter)) continue;
		const schema = ix.schemaOf(item);
		if (isDone(item, schema)) out.done.push(item);
		else if (aside.has(statusOf(item, schema)?.option.id ?? "")) out.aside.push(item);
		else out.open.push(item);
	}
	const at = (i: Item) => i.doneAt ?? i.updated;
	out.done.sort((a, b) => at(b) - at(a));
	return out;
}

/**
 * The values a column's filter offers: a status or select property's options in their order, the
 * entries a relation or the place names among the view's entries by title. Empty: the column has
 * nothing to filter by (a date, a text).
 */
export function columnChoices(view: ViewTab, column: string, ix: Index): string[] {
	const out: string[] = [];
	const add = (v: string) => {
		if (!out.some((x) => titleKey(x) === titleKey(v))) out.push(v);
	};
	let named = false;
	for (const item of runQuery(tabDef(undefined, view), { ix }).items) {
		const hit = fieldOf(item, column, ix);
		if (hit?.prop?.options?.length) for (const o of hit.prop.options) add(o.name);
		else {
			const vs = columnValues(item, column, ix);
			if (vs === undefined) continue;
			named = true;
			for (const v of vs) add(v);
		}
	}
	if (named) out.sort((a, b) => a.localeCompare(b));
	return out;
}
