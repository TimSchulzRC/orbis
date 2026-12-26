// The entries of a query result in groups: by place, status, type or any property.
import type { Index } from "./graph";
import {
	type Item,
	isEmpty,
	type OptionDef,
	optionNames,
	type PropDef,
	propByName,
	STATUS_GROUPS,
	type StatusGroup,
} from "./model";
import { peopleText } from "./people";
import { asIds, type Cond, conjuncts, type EvalCtx, fieldOf, statusKeyGroups } from "./query";
import { compareNames } from "./text";
import { hasOptions, statusOf, statusProp } from "./traits";

export interface Group {
	key: string;
	path?: string[]; // ids, for group "path"
	label?: string; // for status/type/property groups
	statusGroup?: string;
	option?: OptionDef; // grouped by a status or select option: its color
	ref?: string; // grouped by an entry (project, area, relation): its id
	people?: string[]; // grouped by people: their ids
	items: Item[];
}

/** Status groups in a list, top to bottom: what is being worked on, what is still open, what is done. */
const WORK_FIRST: Record<StatusGroup, number> = { active: 0, todo: 1, done: 2 };
/** Board columns, left to right, as the work moves: open, active, done. */
const FLOW: Record<StatusGroup, number> = { todo: 0, active: 1, done: 2 };
const UNRANKED = 9999;

/** Hidden groups are stored by option or entry id, so a rename keeps them hidden. */
export function groupId(g: Group): string {
	return g.option?.id ?? g.ref ?? g.key;
}

/**
 * The groups in the order a view keeps by hand (group ids, see `groupId`). A group the order does
 * not name keeps its own place among the others, so a new option shows where it would anyway.
 */
export function orderGroups(groups: Group[], order: string[] | undefined): Group[] {
	if (!order?.length) return groups;
	const at = new Map(order.map((id, n) => [id, n]));
	const named = groups.filter((g) => at.has(groupId(g)));
	named.sort((a, b) => at.get(groupId(a))! - at.get(groupId(b))!);
	let next = 0;
	return groups.map((g) => (at.has(groupId(g)) ? named[next++]! : g));
}

type Slot = Omit<Group, "items">;

const noKey = (g: Group) => (g.key === "" ? 1 : 0);

/**
 * The group an entry falls into by anything but its place. `ranked`: the property whose options
 * put the groups in order.
 */
function slotOf(item: Item, by: string, ix: Index): { slot: Slot; ranked?: PropDef } {
	if (by === "type") return { slot: { key: item.type ?? "", label: ix.typeName(item.type) } };
	if (by === "status" || by === "statusGroup") {
		const schema = ix.schemaOf(item);
		const s = statusOf(item, schema);
		if (by === "statusGroup") return { slot: { key: s?.group ?? "", statusGroup: s?.group } };
		const label = s?.option.name;
		return {
			slot: { key: label ?? "", label, statusGroup: s?.group, option: s?.option },
			ranked: statusProp(schema),
		};
	}
	const hit = fieldOf(item, by, ix);
	if (hit?.kind === "person" && !isEmpty(hit.value)) {
		const people = [...asIds(hit.value)].sort();
		return { slot: { key: people.join(","), label: peopleText(ix, people), people } };
	}
	const ranked = hit?.prop && hasOptions(hit.prop) ? hit.prop : undefined;
	if (!hit || isEmpty(hit.value)) return { slot: { key: "" }, ranked };
	const ids = asIds(hit.value);
	if (ranked) {
		const label = optionNames(ranked, ids).join(", ");
		const option = ids.length === 1 ? ranked.options!.find((o) => o.id === ids[0]) : undefined;
		return { slot: { key: label, label, option }, ranked };
	}
	if (hit.kind === "item" || hit.kind === "relation") {
		const label = ids.map((id) => ix.get(id)?.title ?? "").join(", ");
		return { slot: { key: ids.join(","), label, ref: ids.length === 1 ? ids[0] : undefined } };
	}
	const label = ids.join(", ");
	return { slot: { key: label, label } };
}

/**
 * Path groups are relative to `base`; sub-items stay with a listed parent. Status groups come
 * active, todo, done (with `flow`, as board columns: todo, active, done), then in option order.
 * Items without a value come last. With `empty`, every option of the grouped property and every
 * member is a group even without items, unless the query's status rules it out.
 */
export function groupItems(
	items: Item[],
	by: string | undefined,
	{ ix }: Pick<EvalCtx, "ix">,
	base?: string,
	empty?: { types: string[]; where?: Cond },
	{ flow = false }: { flow?: boolean } = {},
): Group[] {
	if (!by) return [{ key: "", items }];
	const groups = new Map<string, Group>();
	const add = (slot: Slot, item?: Item) => {
		let g = groups.get(slot.key);
		if (!g) {
			g = { ...slot, items: [] };
			groups.set(slot.key, g);
		}
		if (item) g.items.push(item);
	};
	const sorted = (compare: (a: Group, b: Group) => number) => [...groups.values()].sort(compare);

	if (by === "path") {
		const listed = new Set(items.map((i) => i.id));
		for (const i of items) {
			const path = (base && ix.relPath(base, i.id)) || ix.ancestors(i.id);
			// a sub-task shows with its parent task's group: cut the path at the first listed ancestor
			const cut = path.findIndex((p) => listed.has(p));
			const shown = cut < 0 ? path : path.slice(0, cut);
			add({ key: shown.join("/"), path: shown }, i);
		}
		const text = (g: Group) => ix.pathText(g.path ?? []);
		return sorted((a, b) => noKey(b) - noKey(a) || text(a).localeCompare(text(b)));
	}

	const stage = flow ? FLOW : WORK_FIRST;
	const rank = new Map<string, number>(by === "statusGroup" ? Object.entries(stage) : []);
	const rankOptions = (p: PropDef | undefined) =>
		p?.options?.forEach((o, n) => {
			const first = by === "status" ? stage[o.group ?? "todo"] * 100 : 0;
			if (!rank.has(o.name)) rank.set(o.name, first + n);
		});
	for (const i of items) {
		const { slot, ranked } = slotOf(i, by, ix);
		rankOptions(ranked);
		add(slot, i);
	}
	// empty groups give a drop target and a "+ New" button
	for (const id of by === "type" ? [] : (empty?.types ?? [])) {
		const schema = ix.types.get(id)?.schema;
		if (by === "statusGroup") {
			if (statusProp(schema)) for (const g of STATUS_GROUPS) add({ key: g, statusGroup: g });
			continue;
		}
		if (propByName(schema, by)?.kind === "person")
			for (const { id, name } of ix.members()) add({ key: id, label: name, people: [id] });
		const p = by === "status" ? statusProp(schema) : propByName(schema, by, hasOptions);
		rankOptions(p);
		for (const o of p?.options ?? [])
			add({
				key: o.name,
				label: o.name,
				statusGroup: by === "status" ? (o.group ?? "todo") : undefined,
				option: o,
			});
	}

	const allowed = statusGroupsAllowed(empty?.where);
	const byRank = (a: Group, b: Group) =>
		(rank.get(a.key) ?? UNRANKED) - (rank.get(b.key) ?? UNRANKED) || a.key.localeCompare(b.key);
	const byLabel = (a: Group, b: Group) => compareNames(a.label ?? a.key, b.label ?? b.key);
	const order = rank.size ? byRank : byLabel;
	return sorted((a, b) => noKey(a) - noKey(b) || order(a, b)).filter(
		(g) => g.items.length || !allowed || !g.statusGroup || allowed.has(g.statusGroup),
	);
}

/**
 * Status groups the query's top-level conditions allow; undefined when it has none. Hides empty
 * groups like "Erledigt · 0" under "offene Tasks".
 */
function statusGroupsAllowed(where: Cond | undefined): Set<string> | undefined {
	let out: Set<string> | undefined;
	for (const c of where ? conjuncts(where) : []) {
		if (!("status" in c)) continue;
		const g = new Set<string>(statusKeyGroups(c.status));
		out = out ? new Set([...out].filter((x) => g.has(x))) : g;
	}
	return out;
}
