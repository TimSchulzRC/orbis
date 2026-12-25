// The entries of a query result in groups: by place, status, type or any property.
import {
	type Item,
	type OptionDef,
	optionNames,
	type PropDef,
	propByName,
	STATUS_GROUPS,
} from "./model";
import {
	asIds,
	type Cond,
	conjuncts,
	type EvalCtx,
	fieldOf,
	isEmpty,
	type StatusKey,
} from "./query";
import { hasOptions, statusOf, statusProp } from "./traits";

export interface Group {
	key: string;
	path?: string[]; // ids, for group "path"
	label?: string; // for status/type/property groups
	statusGroup?: string;
	option?: OptionDef; // grouped by a status or select option: its color
	ref?: string; // grouped by an entry (project, area, relation): its id
	items: Item[];
}

/** Status groups in a list, top to bottom: what is being worked on, what is still open, what is done. */
const WORK_FIRST: Record<string, number> = { active: 0, todo: 1, done: 2 };
/** Board columns, left to right, as the work moves: open, active, done. */
const FLOW: Record<string, number> = { todo: 0, active: 1, done: 2 };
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

/**
 * Path groups are relative to `base`; sub-items stay with a listed parent. Status groups come
 * active, todo, done (with `flow`, as board columns: todo, active, done), then in option order.
 * Items without a value come last. With `empty`, every option of the grouped property is a group
 * even without items, unless the query's status rules it out.
 */
export function groupItems(
	items: Item[],
	by: string | undefined,
	ctx: EvalCtx,
	base?: string,
	empty?: { types: string[]; where?: Cond },
	{ flow = false }: { flow?: boolean } = {},
): Group[] {
	const stage = flow ? FLOW : WORK_FIRST;
	if (!by) return [{ key: "", items }];
	const ix = ctx.ix;
	const groups = new Map<string, Group>();
	const add = (key: string, g: Omit<Group, "items" | "key">, item?: Item) => {
		let x = groups.get(key);
		if (!x) {
			x = { key, ...g, items: [] };
			groups.set(key, x);
		}
		if (item) x.items.push(item);
	};
	const rank = new Map<string, number>(); // option order, for status and select groups
	const byStatus = by === "status" || by === "statusGroup";
	const ranked = (p: PropDef | undefined) =>
		p?.options?.forEach((o, n) => {
			if (!rank.has(o.name))
				rank.set(o.name, (byStatus ? (stage[o.group ?? "todo"] ?? 0) * 100 : 0) + n);
		});
	const listed = new Set(items.map((x) => x.id));
	for (const i of items) {
		if (by === "path") {
			let path = base ? (ix.relPath(base, i.id) ?? ix.ancestors(i.id)) : ix.ancestors(i.id);
			// A sub-task shows with its parent task's group: cut the path at the first listed ancestor.
			const inList = path.findIndex((p) => listed.has(p));
			if (inList >= 0) path = path.slice(0, inList);
			add(path.join("/"), { path }, i);
		} else if (by === "status") {
			const s = statusOf(i, ix.schemaOf(i));
			ranked(statusProp(ix.schemaOf(i)));
			add(
				s ? s.option.name : "",
				{ label: s?.option.name, statusGroup: s?.group, option: s?.option },
				i,
			);
		} else if (by === "statusGroup") {
			const s = statusOf(i, ix.schemaOf(i));
			add(s ? s.group : "", { statusGroup: s?.group }, i);
		} else if (by === "type") {
			add(i.type ?? "", { label: ix.typeName(i.type) }, i);
		} else {
			const hit = fieldOf(i, by, ix);
			if (hit?.prop?.options) ranked(hit.prop);
			if (!hit || isEmpty(hit.value)) add("", {}, i);
			else if (hit.prop?.options) {
				const ids = asIds(hit.value);
				const opts = ids.map((id) => hit.prop!.options!.find((o) => o.id === id));
				const label = optionNames(hit.prop, ids).join(", ");
				add(label, { label, option: opts.length === 1 ? opts[0] : undefined }, i);
			} else if (hit.kind === "item") {
				const id = String(hit.value);
				add(id, { label: ix.get(id)?.title ?? "", ref: id }, i);
			} else if (hit.kind === "relation") {
				const ids = hit.value as string[];
				add(
					ids.join(","),
					{
						label: ids.map((id) => ix.get(id)?.title ?? "").join(", "),
						ref: ids.length === 1 ? ids[0] : undefined,
					},
					i,
				);
			} else {
				const label = Array.isArray(hit.value) ? hit.value.join(", ") : String(hit.value);
				add(label, { label }, i);
			}
		}
	}
	// empty option groups give a drop target and a "+ New" button
	if (empty?.types.length && by !== "path" && by !== "type") {
		const schemas = empty.types.map((id) => ix.types.get(id)?.schema).filter(Boolean);
		if (by === "statusGroup") {
			if (schemas.some((sc) => statusProp(sc)))
				for (const g of STATUS_GROUPS) add(g, { statusGroup: g });
		} else
			for (const sc of schemas) {
				const p = by === "status" ? statusProp(sc) : propByName(sc, by, hasOptions);
				ranked(p);
				for (const o of p?.options ?? [])
					add(o.name, {
						label: o.name,
						statusGroup: by === "status" ? (o.group ?? "todo") : undefined,
						option: o,
					});
			}
	}
	const allowed = statusGroupsAllowed(empty?.where);
	const out = [...groups.values()].filter(
		(g) => g.items.length || !allowed || !g.statusGroup || allowed.has(g.statusGroup),
	);
	const emptyLast = (a: Group, b: Group) => (a.key === "" ? 1 : 0) - (b.key === "" ? 1 : 0);
	const pathOrder = (a: Group, b: Group) => {
		if (a.key === "") return -1;
		if (b.key === "") return 1;
		return ix.pathText(a.path ?? []).localeCompare(ix.pathText(b.path ?? []));
	};
	if (by === "path") out.sort(pathOrder);
	else if (by === "statusGroup")
		out.sort((a, b) => emptyLast(a, b) || (stage[a.key] ?? 3) - (stage[b.key] ?? 3));
	else if (rank.size)
		out.sort(
			(a, b) =>
				emptyLast(a, b) ||
				(rank.get(a.key) ?? UNRANKED) - (rank.get(b.key) ?? UNRANKED) ||
				a.key.localeCompare(b.key),
		);
	else
		out.sort(
			(a, b) =>
				emptyLast(a, b) ||
				(a.label ?? a.key).localeCompare(b.label ?? b.key, undefined, { numeric: true }),
		);
	return out;
}

/**
 * Status groups the query's top-level conditions allow; undefined when it has none. Hides empty
 * groups like "Erledigt · 0" under "offene Tasks".
 */
function statusGroupsAllowed(where: Cond | undefined): Set<string> | undefined {
	let out: Set<string> | undefined;
	for (const c of where ? conjuncts(where) : []) {
		if (!("status" in c)) continue;
		const g = new Set(statusKeyGroups(c.status));
		out = out ? new Set([...out].filter((x) => g.has(x))) : g;
	}
	return out;
}

function statusKeyGroups(key: StatusKey): string[] {
	if (key === "open") return ["todo", "active"];
	if (key === "new") return ["todo"];
	return [key];
}
