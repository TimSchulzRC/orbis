// The inbox panel's own views ("To-dos"): everything a view's filter matches, whether it lies in
// the inbox or not. Its entries fall in three parts: the open ones on top, then, folded, the ones set
// aside (the status options the view names, such as "Paused") and the done ones, the last done
// first. A quick filter on top narrows all three by the options of a status or select property; it
// names properties and options by name, so one filter fits the same view in several workspaces.

import type { Index } from "./graph";
import { type Item, type PropDef, type TypeSchema, titleKey, type ViewTab } from "./model";
import { initFromWhere, runQuery, tabDef } from "./query";
import { defaultOption, isDone, statusOf } from "./traits";

/** Property name → the option names it may have (both as titleKey); an empty list: any. */
export type QuickFilter = Record<string, string[]>;

export interface TabSplit {
	open: Item[];
	aside: Item[];
	done: Item[];
	missingTypes: string[];
}

const filterable = (p: PropDef) =>
	(p.kind === "status" || p.kind === "select") && !!p.options?.length;

/** The names of the options an entry has in a status or select property (unset: its default). */
function chosen(item: Item, p: PropDef): string[] {
	const raw = item.props[p.id];
	const ids = Array.isArray(raw) ? raw.map(String) : raw == null ? [] : [String(raw)];
	const known = ids.filter((id) => p.options?.some((o) => o.id === id));
	const use = known.length ? known : [defaultOption(p)].flatMap((d) => (d ? [d] : []));
	return use.flatMap((id) => {
		const o = p.options?.find((x) => x.id === id);
		return o ? [titleKey(o.name)] : [];
	});
}

export function matchesQuick(item: Item, schema: TypeSchema | undefined, filter: QuickFilter) {
	for (const [name, options] of Object.entries(filter)) {
		if (!options.length) continue;
		const p = schema?.properties.find((x) => filterable(x) && titleKey(x.name) === name);
		if (!p || !chosen(item, p).some((o) => options.includes(o))) return false;
	}
	return true;
}

export function splitTab(view: ViewTab, ix: Index, filter: QuickFilter = {}): TabSplit {
	const res = runQuery(tabDef(undefined, view), { ix });
	const aside = new Set(view.aside ?? []);
	const out: TabSplit = { open: [], aside: [], done: [], missingTypes: res.missingTypes };
	for (const item of res.items) {
		const schema = ix.schemaOf(item);
		if (!matchesQuick(item, schema, filter)) continue;
		if (isDone(item, schema)) out.done.push(item);
		else if (aside.has(statusOf(item, schema)?.option.id ?? "")) out.aside.push(item);
		else out.open.push(item);
	}
	const at = (i: Item) => i.doneAt ?? i.updated;
	out.done.sort((a, b) => at(b) - at(a));
	return out;
}

/**
 * The properties a view's quick filter offers: the status and select ones of the types its entries
 * have, and of the type its filter names, by name, with their options.
 */
export function quickProps(view: ViewTab, ix: Index): { name: string; options: string[] }[] {
	const out = new Map<string, { name: string; options: string[] }>();
	const items = runQuery(tabDef(undefined, view), { ix }).items;
	const named = initFromWhere(view.where, ix)?.type;
	const schemas = new Set([
		...(named ? [ix.types.get(named)?.schema] : []),
		...items.map((i) => ix.schemaOf(i)),
	]);
	for (const schema of schemas)
		for (const p of schema?.properties.filter(filterable) ?? []) {
			const found = out.get(titleKey(p.name)) ?? { name: p.name, options: [] };
			for (const o of p.options ?? [])
				if (!found.options.some((x) => titleKey(x) === titleKey(o.name)))
					found.options.push(o.name);
			out.set(titleKey(p.name), found);
		}
	return [...out.values()];
}
