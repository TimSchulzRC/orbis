// The views of a type's page as agents read and write them: by the names people see.

import { translate } from "@orbis/core/i18n";
import { statusGroupOf } from "@orbis/core/input";
import {
	propByName,
	shortId,
	type TypeItem,
	titleKey,
	type ViewKind,
	type ViewTab,
} from "@orbis/core/model";
import type { QueryDef } from "@orbis/core/query";
import { parseQuery, printQuery } from "@orbis/core/query-text";
import { typeTabs } from "@orbis/core/setup";
import { statusProp } from "@orbis/core/traits";
import { OpError, type Ops } from "../ops";
import type { ViewInput } from "../schemas";

/** The name an unnamed view shows: that of its kind ("Calendar"). */
const kindName = (ops: Ops, kind: ViewKind) => translate(ops.store.lang(), `view.${kind}`);

export function viewInfo(ops: Ops, t: ViewTab) {
	return {
		name: t.name || kindName(ops, t.kind),
		hidden_groups: t.hiddenGroups,
		group_order: t.groupOrder,
		query: printQuery(
			{ where: t.where, sort: t.sort, group: t.group, columns: t.columns, view: t.kind },
			ops.store.lang(),
			ops.ix,
		),
		subgroup: t.subgroup,
		hide_empty_groups: t.hideEmpty,
		date: t.date,
	};
}

/** A view with the same name keeps its id. */
export function toTabs(ops: Ops, views: ViewInput[], type: TypeItem): Omit<ViewTab, "pos">[] {
	if (!views.length) throw new OpError("A type's page needs at least one view.");
	const current = typeTabs(type, ops.store.lang());
	return views.map((v, n) => {
		const p = v.query ? parseQuery(v.query, ops.ix) : { def: {} as QueryDef, errors: [] };
		if (p.errors.length)
			throw new OpError(`View "${v.name ?? n + 1}": query not understood: ${p.errors.join(", ")}.`);
		const kind = v.view ?? p.def.view ?? "table";
		// an unnamed tab is named by its kind in schema: that name finds it again and keeps it unnamed
		const unnamed = !v.name || v.name === kindName(ops, kind);
		const same =
			current.find((t) => v.name && t.name === v.name) ??
			(unnamed ? current.find((t) => !t.name && t.kind === kind) : undefined);
		// a board without a grouping of its own (or by place) shows status columns, as BoardView does
		const by =
			kind === "board" && (!p.def.group || p.def.group === "path") ? "status" : p.def.group;
		const groupIds = (names?: string[]) =>
			names?.length ? names.map((g) => groupId(ops, type, by, g)) : undefined;
		return {
			id: same?.id ?? shortId("v"),
			name: (same ?? v).name || undefined,
			kind,
			where: p.def.where,
			sort: p.def.sort,
			group: p.def.group,
			columns: p.def.columns,
			subgroup: v.subgroup,
			hideEmpty: v.hide_empty_groups || undefined,
			hiddenGroups: groupIds(v.hidden_groups),
			groupOrder: groupIds(v.group_order),
			date: v.date,
		};
	});
}

/** How a view stores a group: option id, entry id or status group. */
function groupId(ops: Ops, type: TypeItem, by: string | undefined, name: string): string {
	if (by === "statusGroup") return statusGroupOf(name) ?? name;
	const p = by === "status" ? statusProp(type.schema) : propByName(type.schema, by ?? "");
	const option = p?.options?.find((o) => titleKey(o.name) === titleKey(name));
	return option?.id ?? ops.ix.resolveTitle(name) ?? name;
}
