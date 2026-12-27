// Dragging in the tree moves an entry. Over a row's upper or lower edge the dragged row goes before or
// after it at once, and the drop keeps what is shown; over its middle it goes into it. A link to an
// item dragged in from the page moves the item below a row, or pins it where it lies. Dropped into
// another workspace's tree, an item moves there.

import type { Item } from "@orbis/core/model";
import { treeGroupOf } from "@orbis/core/placement";
import { keyAt } from "@orbis/core/sortkey";
import { useCallback, useRef, useState } from "react";
import { useRepo, useSpaceId } from "../hooks";
import { dropZone, left } from "../lib/drag";
import { moveTo } from "../move";
import { useSlide } from "./live-order";
import { placeWithUndo } from "./PageParts";
import { type DraggedEntry, dragged, movable, useDragEnd } from "./sidebar-drag";

/** A drag as the tree shows it, before anything is dropped. */
export interface TreeDrag extends Pick<DraggedEntry, "id" | "from" | "link"> {
	/**
	 * Where it stands now: below `parent` (null: at the top), before the entry `before` (null: last).
	 * null: it has not left its place.
	 */
	slot: { parent: string | null; before: string | null } | null;
	/** the key of the row it would go into */
	inside: string | null;
}

/**
 * `listOf`: the entries of one list of the tree, the pinned ones or those of one group below
 * `parent`. `openRow` shows what lies below a row.
 */
export function useTreeDrag(
	listOf: (parent: string | null, group: string) => Item[],
	openRow: (key: string, depth: number) => void,
) {
	const repo = useRepo();
	const space = useSpaceId()!;
	const ix = repo.index();
	const area = useRef<HTMLDivElement>(null);
	const slide = useSlide(area, "[data-tree-slide]");
	const [drag, setDrag] = useState<TreeDrag | null>(null);
	// what counts at the drop: the state can lag a render behind
	const now = useRef<TreeDrag | null>(null);
	const pointer = useRef("");
	const show = (next: TreeDrag | null) => {
		if (JSON.stringify(next) === JSON.stringify(now.current)) return;
		slide();
		now.current = next;
		setDrag(next);
	};
	/** Back to where the drag began; the row stays folded until it ends. */
	const back = () => {
		pointer.current = "";
		const d = dragged.entry;
		show(
			movable(d) && d.space === space ? { id: d.id, from: d.from, slot: null, inside: null } : null,
		);
	};
	useDragEnd(back);

	/** Is the pointer below all rows? Told from the layout: a sliding row leaves a hole behind. */
	const empty = (e: React.DragEvent) =>
		![...e.currentTarget.children].some((el) => {
			const box = el.getBoundingClientRect();
			return e.clientY >= box.top && e.clientY < box.bottom;
		});
	/** What the tree shows with the pointer here. Where nothing can go, the slot stays as it is. */
	const aim = (e: React.DragEvent, d: DraggedEntry): TreeDrag => {
		const other = d.space !== space;
		const base = { id: d.id, from: d.from, link: d.link };
		const stay: TreeDrag = { ...base, slot: now.current?.slot ?? null, inside: null };
		// the empty space of the tree: pinned at the end
		if (!other && empty(e)) return { ...base, slot: { parent: null, before: null }, inside: null };
		// the row at this height as they lie, not the one drawn there on its way to another place
		let hit: { key: string; y: number; height: number; room: boolean; gap: boolean } | undefined;
		for (const el of e.currentTarget.querySelectorAll<HTMLElement>("[data-tree-row]")) {
			const y = e.clientY - el.getBoundingClientRect().top;
			if (y < 0 || y >= el.offsetHeight) continue;
			const height = el.querySelector<HTMLElement>("[data-tree-slide]")!.offsetHeight;
			const last = el.lastElementChild as HTMLElement;
			const room = "treeGap" in last.dataset;
			const gap = room && y >= el.offsetHeight - last.offsetHeight;
			if (y < height || gap) hit = { key: el.dataset.treeRow!, y, height, room, gap };
		}
		if (!hit) return stay;
		const [above, id] = hit.key.split(">") as [string, string];
		const parent = above || null;
		const item = ix.get(id);
		if (!item || id === d.id) return stay;
		// from another workspace only into this item (a move)
		if (other && !movable(d)) return stay;
		// below a parent the entries stand by group: one of another group only goes inside
		const entry = ix.get(d.id);
		const group = treeGroupOf(item, ix);
		const only = other || (parent !== null && !!entry && treeGroupOf(entry, ix) !== group);
		if (only && !other && item.kind !== "note") return stay;
		let zone = dropZone(hit.y, hit.height);
		if (hit.gap) {
			// the room below an open row's entries: after that row
			if (only) return stay;
			zone = "after";
		} else if (only) zone = "inside";
		// after an open row is below its entries, where it has room for that: here it goes into it
		else if (zone === "after" && hit.room) zone = "inside";
		// nothing goes below itself
		const into = zone === "inside" ? id : parent;
		if (!other && into && ix.wouldCycle(d.id, into)) return stay;
		if (zone === "inside") return { ...stay, inside: hit.key };
		const rest = listOf(parent, group).filter((s) => s.id !== d.id);
		const before =
			zone === "before" ? id : (rest[rest.findIndex((s) => s.id === id) + 1]?.id ?? null);
		return { ...base, slot: { parent, before }, inside: null };
	};
	const over = (e: React.DragEvent) => {
		const d = dragged.entry;
		if (!d || d.from === "types") return;
		// the browser repeats this while the pointer rests: only its own way moves anything
		const y = e.clientY - e.currentTarget.getBoundingClientRect().top;
		const at = `${e.clientX} ${y}`;
		if (at !== pointer.current) {
			pointer.current = at;
			show(aim(e, d));
		}
		if (now.current?.slot || now.current?.inside || (movable(d) && empty(e))) e.preventDefault();
	};

	const placeBelow = (d: DraggedEntry, parent: string) => {
		// where a link's item lay is out of sight: the notice says what happened and takes it back
		if (d.link) return placeWithUndo(repo, ix.get(d.id)!, parent);
		repo.place(d.id, parent);
		if (d.from === null) repo.pin(d.id, false); // from the top: no longer pinned
	};
	const dropInto = (d: DraggedEntry, key: string) => {
		const [parent, id] = key.split(">") as [string, string];
		if (d.space !== space) return void moveTo(d.id, d.space, space, id);
		placeBelow(d, id);
		openRow(key, parent ? 1 : 0);
	};
	const dropAt = (d: DraggedEntry, slot: NonNullable<TreeDrag["slot"]>) => {
		const { parent, before } = slot;
		const item = ix.get(d.id);
		if (!item) return;
		const siblings = listOf(parent, treeGroupOf(item, ix));
		const rest = siblings.filter((s) => s.id !== d.id);
		const found = rest.findIndex((s) => s.id === before);
		const at = found < 0 ? rest.length : found;
		// a link dragged in does not say where it came from: is the item below this parent already?
		const there = d.link && parent ? item.place?.parent === parent : d.from === parent;
		// let go where it was
		if (there && siblings[at]?.id === d.id) return;
		const sortOf = (x: Item) => (parent ? x.place?.sort : x.pinned) ?? "";
		// where two have the same key, all get fresh ones
		const { key: sort, all } = keyAt(rest.map(sortOf), at);
		if (parent && !there) placeBelow(d, parent);
		else if (!parent && d.from) repo.place(d.id, null);
		repo.setSort(d.id, parent, sort);
		all?.forEach((k, i) => {
			const s = i < at ? rest[i] : rest[i - 1];
			if (i !== at && s && sortOf(s) !== k) repo.setSort(s.id, parent, k);
		});
	};

	const slot = drag?.slot;
	const entry = slot ? ix.get(drag.id) : undefined;
	const entryGroup = entry && treeGroupOf(entry, ix);
	/** One list as the drag shows it: with the dragged entry at its slot. */
	const arranged = useCallback(
		(items: Item[], parent: string | null, group?: string): Item[] => {
			if (!entry || slot?.parent !== parent || (parent && entryGroup !== group)) return items;
			const rest = items.filter((i) => i.id !== entry.id);
			const at = rest.findIndex((i) => i.id === slot.before);
			rest.splice(at < 0 ? rest.length : at, 0, entry);
			return rest;
		},
		[slot, entry, entryGroup],
	);
	// the place it leaves for another list: hidden, not gone, since it carries the drag
	const leaving = slot && !drag.link && slot.parent !== drag.from ? drag.from : undefined;
	return {
		drag,
		arranged,
		leaving,
		/** For the element that holds the tree. */
		area: {
			ref: area,
			onDragEnter: over,
			onDragLeave: (e: React.DragEvent) => left(e) && back(),
			onDragOver: over,
			onDragStart: () => {
				// folds the dragged row; not at once, or the browser breaks the drag off
				const d = dragged.entry;
				setTimeout(() => d && dragged.entry === d && !now.current && back());
			},
			onDrop: (e: React.DragEvent) => {
				over(e);
				const d = dragged.entry;
				const at = now.current;
				if (!d || d.from === "types") return;
				e.preventDefault();
				dragged.entry = null;
				back();
				if (at?.inside) dropInto(d, at.inside);
				else if (d.space !== space) {
					if (movable(d) && empty(e)) void moveTo(d.id, d.space, space);
				} else if (at?.slot) dropAt(d, at.slot);
			},
		},
	};
}
