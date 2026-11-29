// Done items are hidden in the sidebar but stay in "Below", the type's page and search. Pinning counts as a place, so pinned
// items are never in the inbox.

import type * as Y from "yjs";
import type { Index } from "./graph";
import { inboxWhere } from "./inbox";
import { addParent, type Item, isContent, META_TYPE, removeParent, setHome } from "./model";
import { matches } from "./query";
import { cmpKey } from "./sortkey";
import { isDone } from "./traits";

export function hasPlace(item: Item, ix: Index): boolean {
	return !!item.pinned || ix.parentsOf(item.id).length > 0;
}

export function isInInbox(item: Item, ix: Index): boolean {
	if (!isContent(item) || item.type === META_TYPE) return false;
	return matches(item, { inbox: true }, { ix });
}

export function inbox(ix: Index): Item[] {
	return ix.live.filter((i) => isInInbox(i, ix));
}

/** Inbox items set aside with "Back tomorrow" that are not back yet. */
export function laterItems(ix: Index, now = Date.now()): Item[] {
	return ix.live.filter(
		(i) =>
			isContent(i) &&
			i.type !== META_TYPE &&
			!i.pinned &&
			(i.later ?? 0) > now &&
			matches(i, inboxWhere(ix), { ix, inInbox: true }),
	);
}

export function canPlaceIn(item: Item, target: Item, ix: Index): boolean {
	return target.kind === "note" && !item.parents[target.id] && !ix.wouldCycle(item.id, target.id);
}

/** What changes when a computed "above" property is set (planAbove): the new home, added if new, and the place that goes. */
export interface AboveMove {
	home?: string;
	remove?: string;
}

/**
 * A computed "above" property (a task's project) is set by placing the entry, so it never needs
 * syncing with the place. The new value becomes the home, or the entry's place that already lies
 * below it. If the old value was the home, it goes; otherwise the entry keeps its places. Emptying
 * works only where the value is the home: the entry leaves it. Errors: `target` is not of type
 * `of` (or no note), lies below the entry, or the value comes `via` another entry and cannot be
 * emptied. `id` undefined: an entry about to be created.
 */
export function planAbove(
	ix: Index,
	id: string | undefined,
	of: string | undefined,
	target: string | null,
): AboveMove | { error: "type" | "cycle" | "via"; via?: string } {
	const now = id ? ix.above(id, of) : undefined;
	if ((target ?? undefined) === now) return {};
	const home = id ? ix.home(id) : undefined;
	const remove = now !== undefined && now === home ? now : undefined;
	if (!target) return remove ? { remove } : { error: "via", via: home };
	const to = ix.get(target);
	if (!to || to.deleted || to.kind !== "note" || (of && to.type !== of)) return { error: "type" };
	// what a place gives: itself if it fits, else the nearest fitting entry above it
	const gives = (p: string) => (!of || ix.get(p)?.type === of ? p : ix.above(p, of));
	const placed = id ? ix.parentsOf(id).find((p) => gives(p) === target) : undefined;
	if (!placed && id && ix.wouldCycle(id, target)) return { error: "cycle" };
	return { home: placed ?? target, remove };
}

export function applyAbove(doc: Y.Doc, move: AboveMove) {
	if (move.home) addParent(doc, move.home);
	if (move.remove) removeParent(doc, move.remove);
	if (move.home) setHome(doc, move.home);
}

export function sidebarRoots(ix: Index): Item[] {
	return ix.live
		.filter((i) => i.pinned)
		.sort((a, b) => cmpKey(a.pinned!, b.pinned!) || a.title.localeCompare(b.title));
}

/** "Below": what sits below an item. */
export function belowOf(id: string, ix: Index): Item[] {
	return ix.items(ix.childrenOf(id)).filter((c) => !c.deleted);
}

/** Done children are hidden, except those in `keep` (the path to the open page). */
export function sidebarChildren(id: string, ix: Index, keep: string[] = []): Item[] {
	return ix
		.childrenOf(id)
		.map((c) => ix.get(c)!)
		.filter((c) => keep.includes(c.id) || !isDone(c, ix.schemaOf(c)));
}
