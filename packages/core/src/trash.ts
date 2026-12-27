// meta.deleted is `true` (deleted itself) or "via:<root>" (deleted with that root). A cascaded
// item only counts as deleted while the root is deleted, the root is still above it at any
// depth, and its parent is deleted. Every device computes this from the same data, so
// concurrent moves and deletes need no coordination: an item moved away from the root stays alive.

import type { Index } from "./graph";
import { type Item, isContentKind, META_TYPE, setMeta, VIA } from "./model";
import type { Writer } from "./setup";

/** The parent as stored, also a deleted one. */
function storedParent(r: Item, records: Map<string, Item>): Item | undefined {
	return r.place && r.place.parent !== r.id ? records.get(r.place.parent) : undefined;
}

/** Replaces the records that fall into the trash or come back with their root. Returns their ids. */
export function resolveCascade(records: Map<string, Item>): string[] {
	const via: Item[] = [];
	for (const r of records.values()) if (r.deletedVia) via.push(r);
	const memo = new Map<string, boolean>();
	const above = (root: Item, r: Item) => {
		const seen = new Set<Item>();
		for (let p = storedParent(r, records); p && !seen.has(p); p = storedParent(p, records)) {
			if (p === root) return true;
			seen.add(p);
		}
		return false;
	};
	const deleted = (r: Item | undefined): boolean => {
		if (!r?.deletedVia) return !!r?.deleted;
		const known = memo.get(r.id);
		if (known !== undefined) return known;
		memo.set(r.id, false); // cycle guard
		const root = records.get(r.deletedVia);
		const result = !!root && deleted(root) && above(root, r) && deleted(storedParent(r, records));
		memo.set(r.id, result);
		return result;
	};
	const flipped = via.filter((r) => deleted(r) !== r.deleted);
	for (const r of flipped) records.set(r.id, { ...r, deleted: !r.deleted });
	return flipped.map((r) => r.id);
}

/**
 * What lies below either goes along ("trash", restorable with the root) or stays ("inbox"). Kept
 * children keep their link to it: the index skips deleted parents, so untyped ones land in the
 * inbox, and restoring the item puts them back where they were.
 */
export function deleteItem(
	w: Writer,
	ix: Index,
	id: string,
	children: "trash" | "inbox" = "trash",
): string[] {
	// types go through deleteType, which lets the user choose what becomes of the values
	if (ix.get(id)?.type === META_TYPE)
		throw new Error("Types are deleted on the type page, not moved to the trash.");
	const below = [...ix.descendants(id)];
	w.change(id, (doc) => setMeta(doc, { deleted: true }));
	for (const c of below)
		if (children === "trash") w.change(c, (doc) => setMeta(doc, { deleted: VIA + id }));
		// a mark left from an older cascade would pull the kept child back into the trash
		else if (ix.all.get(c)?.deletedVia) w.change(c, (doc) => setMeta(doc, { deleted: null }));
	return below;
}

/**
 * Restores exactly what was deleted with the item. An item that still lies below another
 * deleted entry (nested deletes) stays in the trash with them.
 */
export function restoreItem(w: Writer, records: Map<string, Item>, id: string): string[] {
	const after = new Map(records);
	const cur = after.get(id);
	if (cur) after.set(id, { ...cur, deleted: false, deletedVia: undefined });
	const mine = [...records.values()].filter((r) => r.deletedVia === id);
	for (const r of mine) after.set(r.id, { ...r, deleted: false, deletedVia: undefined });
	resolveCascade(after);
	w.change(id, (doc) => setMeta(doc, { deleted: null }));
	const back: string[] = [];
	for (const r of mine) {
		const p = storedParent(r, after);
		if (p?.deleted) {
			// still below a deleted entry: join its cascade
			w.change(r.id, (doc) => setMeta(doc, { deleted: VIA + (p.deletedVia ?? p.id) }));
		} else {
			w.change(r.id, (doc) => setMeta(doc, { deleted: null }));
			back.push(r.id);
		}
	}
	return back;
}

/** Items deleted with this root that are still in the trash. */
export function cascadeCount(records: Map<string, Item>, id: string): number {
	let n = 0;
	for (const r of records.values()) if (r.deletedVia === id && r.deleted) n++;
	return n;
}

/** What the trash lists: deleted items, except those deleted with a root that is still in the trash (they show with it). */
export function trashRoots(records: Map<string, Item>): Item[] {
	const withRoot = (i: Item) => !!i.deletedVia && !!records.get(i.deletedVia)?.deleted;
	return [...records.values()].filter((i) => i.deleted && !withRoot(i) && isContentKind(i.kind));
}

/**
 * The ids that purging the deleted item `id` removes for good: it, what was deleted with it, and
 * what was deleted with any root and lies below these (else it would come back without a
 * parent). Items deleted on their own stay in the trash.
 */
export function purgeSet(records: Map<string, Item>, id: string): string[] {
	const out = new Set([id]);
	for (let grew = true; grew; ) {
		grew = false;
		for (const r of records.values()) {
			if (out.has(r.id) || !r.deleted || !r.deletedVia) continue;
			const parent = storedParent(r, records);
			if (r.deletedVia === id || (parent && out.has(parent.id))) {
				out.add(r.id);
				grew = true;
			}
		}
	}
	return [...out];
}
