import type { Group } from "@orbis/core/groups";
import type { Item } from "@orbis/core/model";
import { useMemo, useRef, useState } from "react";
import { useStable } from "../hooks";
import { titleOf, useT } from "../i18n";
import { type DropZone, dropZone, left } from "../lib/drag";
import { repo } from "../repo";
import { notify } from "./feedback";
import { groupSetter } from "./group-value";
import { treeOrder } from "./Row";
import type { ViewProps } from "./view-props";

/** The row a drag is over, the key of its group, and whether its sub-items show below it. */
type RowTarget = [item: Item, group: string, openKids: boolean];

/**
 * The rows of a table, dragged by their title. On another row's middle: below that entry. Between
 * two rows: on their level, and there in the order – kept in the view, so only while it has no sort
 * of its own. Into another group: its value too. Rows stay in their table. `openRow` shows an
 * entry's sub-items.
 */
export function useRowDrag(
	groups: Group[],
	{ def, ctx: { ix }, look }: ViewProps,
	openRow: (id: string) => void,
) {
	const { t } = useT();
	const by = def.group;
	// the group the row comes from, and the entry it is listed below there
	const dragged = useRef<{ id: string; group: string; from?: string } | null>(null);
	const [aim, setAim] = useState<{ row: string; zone: DropZone } | { group: string } | null>(null);
	const end = useStable(() => {
		dragged.current = null;
		setAim(null);
	});
	const leave = useStable((e: React.DragEvent) => {
		if (left(e)) setAim(null);
	});
	/** The entry of this group the row is shown below (as `treeOrder` nests them). */
	const listedParent = (g: Group, id: string) => {
		const parent = ix.parentOf(id);
		return g.items.find((x) => x.id === parent)?.id;
	};
	/** What a drop at this point of a row does, unless it is the dragged one or lies below it. */
	const landing = (e: React.DragEvent, target: Item, group: string, openKids: boolean) => {
		const d = dragged.current;
		const g = groups.find((x) => x.key === group);
		if (!d || !g || d.id === target.id) return;
		const box = e.currentTarget.getBoundingClientRect();
		const zone = dropZone(e.clientY - box.top, box.height);
		// below an open row with sub-items is the place of its first one
		const into = zone === "inside" || (zone === "after" && openKids);
		const parent = into ? target.id : listedParent(g, target.id);
		if (parent && ix.wouldCycle(d.id, parent)) return;
		return { ...d, g, zone, parent };
	};
	const land = (
		target: Item,
		{ id, group, from, g, zone, parent }: NonNullable<ReturnType<typeof landing>>,
	) => {
		const item = ix.get(id);
		if (!item) return;
		if (parent !== from) {
			// out to the top level: beside the outermost entry listed above it
			const listed = new Set(groups.flatMap((x) => x.items.map((i) => i.id)));
			const top = ix.ancestors(id).find((a) => listed.has(a));
			if (!repo.place(id, parent ?? ix.parentOf(top ?? id) ?? null)) return;
		}
		if (by && group !== g.key) groupSetter(item, by, g)?.();
		if (zone === "inside") return openRow(target.id);
		if (!look?.onLook) return;
		// a sorted view keeps its order: say so where the drop changed nothing else
		if (def.sort?.length) {
			if (parent === from && group === g.key) notify(t("table.sorted"));
			return;
		}
		// the rows as they are shown (sub-items after their parent), without the dragged one
		const rows = new Map<string, number>();
		for (const { item: i, depth } of groups.flatMap((x) => treeOrder(x.items, ix)))
			if (i.id !== id && !rows.has(i.id)) rows.set(i.id, depth);
		const order = [...rows.keys()];
		const depths = [...rows.values()];
		let at = order.indexOf(target.id);
		if (zone === "after") {
			at++;
			// after the row and everything below it – unless it lands there as the first sub-item
			if (parent !== target.id) while (at < order.length && depths[at]! > depths[at - 1]!) at++;
		}
		order.splice(at, 0, id);
		look.onLook({ order });
	};
	/** Gives the dragged row the value of a group it does not come from. */
	const intoGroup = (g: Group) => {
		const d = dragged.current;
		const item = d && d.group !== g.key && ix.get(d.id);
		return by && item ? groupSetter(item, by, g) : undefined;
	};
	const start = useStable((e: React.DragEvent, item: Item, group: string) => {
		const g = groups.find((x) => x.key === group);
		dragged.current = { id: item.id, group, from: g && listedParent(g, item.id) };
		e.dataTransfer.setData("text/plain", titleOf(item, t));
		e.dataTransfer.effectAllowed = "copyMove";
	});
	const over = useStable((e: React.DragEvent, ...target: RowTarget) => {
		const at = landing(e, ...target);
		if (!at) return;
		e.preventDefault();
		e.stopPropagation();
		setAim({ row: target[0].id, zone: at.zone });
	});
	const drop = useStable((e: React.DragEvent, ...target: RowTarget) => {
		const at = landing(e, ...target);
		if (!at) return;
		e.preventDefault();
		e.stopPropagation();
		end();
		land(target[0], at);
	});
	return {
		aim,
		/** What the rows call. It stays the same, so a row renders again only for what it shows. */
		rows: useMemo(() => ({ start, end, leave, over, drop }), [start, end, leave, over, drop]),
		group: (g: Group) => ({
			onDragLeave: leave,
			onDragOver: (e: React.DragEvent) => {
				if (!intoGroup(g)) return;
				e.preventDefault();
				setAim({ group: g.key });
			},
			onDrop: (e: React.DragEvent) => {
				const set = intoGroup(g);
				end();
				if (!set) return;
				e.preventDefault();
				set();
			},
		}),
	};
}
