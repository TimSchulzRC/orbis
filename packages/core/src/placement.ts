// Done items are hidden in the sidebar but stay in "Below", the type's page and search. Pinning
// counts as a place: the inbox rule never takes a pinned item, and pinning takes an entry kept in the
// inbox out of it (see inbox.ts).

import type * as Y from "yjs";
import type { Index } from "./graph";
import {
	addParent,
	type Item,
	isContent,
	META_TYPE,
	type PropDef,
	removeParent,
	SETTINGS_ID,
	setHome,
	setMeta,
	setRel,
	type TreeMode,
} from "./model";
import { liesInInbox, matches } from "./query";
import { cmpKey } from "./sortkey";
import { isDone } from "./traits";

export function hasPlace(item: Item, ix: Index): boolean {
	return !!item.pinned || ix.parentsOf(item.id).length > 0;
}

/** Can be in the inbox at all. A drawing is part of the note it is drawn in, never sorted on its own. */
function inboxable(item: Item): boolean {
	return isContent(item) && item.type !== META_TYPE;
}

export function isInInbox(item: Item, ix: Index): boolean {
	return inboxable(item) && matches(item, { inbox: true }, { ix });
}

export function inbox(ix: Index): Item[] {
	return ix.live.filter((i) => isInInbox(i, ix));
}

/** Inbox items set aside with "Back tomorrow" that are not back yet. */
export function laterItems(ix: Index, now = Date.now()): Item[] {
	return ix.live.filter((i) => inboxable(i) && (i.later ?? 0) > now && liesInInbox(i, { ix }));
}

/**
 * Sorting never takes an entry out of the inbox: one there by the rule alone (also one back
 * tomorrow) is kept from now on, since it was made. Call in the change that gives it a type or a
 * place, with the item as it was before. Pinning is no sorting: it takes the entry out (setPinned).
 */
export function keepInInbox(doc: Y.Doc, item: Item | undefined, ix: Index) {
	if (item && !item.inbox && inboxable(item) && liesInInbox(item, { ix }))
		setMeta(doc, { inbox: item.created });
}

/**
 * Pins at `key`, or unpins with null. Pinning puts an entry at the top of the sidebar on purpose, so
 * it leaves the inbox, also one kept there.
 */
export function setPinned(doc: Y.Doc, key: string | null) {
	setMeta(doc, key ? { pinned: key, inbox: null } : { pinned: null });
}

/** Has a type, a place or a pin: it can be found outside the inbox. */
export function isSorted(item: Item, ix: Index): boolean {
	return ix.typeOf(item) !== null || hasPlace(item, ix);
}

/**
 * "Done" takes a sorted entry kept in the inbox out of it. Not a loose note (it would be found
 * nowhere else), nor one the rule would take straight back.
 */
export function canCheckOff(item: Item, ix: Index): boolean {
	return !!item.inbox && isSorted(item, ix) && !liesInInbox({ ...item, inbox: undefined }, { ix });
}

export function canPlaceIn(item: Item, target: Item, ix: Index): boolean {
	return target.kind === "note" && !item.parents[target.id] && !ix.wouldCycle(item.id, target.id);
}

/** What changes when a relation that follows the place is set (planAbove): the new home, added if new, and the place that goes. */
export interface AboveMove {
	home?: string;
	remove?: string;
}

/**
 * A relation that follows the place (a task's project, PropDef.above) is set by placing the entry,
 * so it never needs syncing with the place. The new value becomes the home, or the entry's place that already lies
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
	// what a place gives: itself if it fits, else the nearest fitting entry above it
	const gives = (p: string) => (!of || ix.get(p)?.type === of ? p : ix.above(p, of));
	if (!target) {
		if (!remove) return { error: "via", via: home };
		// the place that becomes the home may lie in the same one: then the value stays
		const next = id ? ix.home(id, remove) : undefined;
		return next && gives(next) === now ? { error: "via", via: next } : { remove };
	}
	const to = ix.get(target);
	if (!to || to.deleted || to.kind !== "note" || (of && to.type !== of)) return { error: "type" };
	const placed = id ? ix.parentsOf(id).find((p) => gives(p) === target) : undefined;
	if (!placed && id && ix.wouldCycle(id, target)) return { error: "cycle" };
	return { home: placed ?? target, remove };
}

export function applyAbove(doc: Y.Doc, move: AboveMove) {
	if (move.home) addParent(doc, move.home);
	if (move.remove) removeParent(doc, move.remove);
	if (move.home) setHome(doc, move.home);
}

/** One write that sets a relation value: a stored link on entry `id`, or a move of `id` (planAbove). */
export type RelWrite =
	| { id: string; prop: string; target: string; on: boolean }
	| { id: string; move: AboveMove };

export interface RelError {
	error: "type" | "cycle" | "via" | "gone";
	via?: string;
}

/**
 * What adding (`on`) or removing `target` as a value of relation `p` on entry `id` writes. One
 * that follows the place moves the entry (planAbove). A mirror writes on the other entry, into the
 * relation it mirrors, so both sides always agree. A single relation lets its old value go first.
 */
export function planRelation(
	ix: Index,
	id: string,
	p: PropDef,
	target: string,
	on: boolean,
): RelWrite[] | RelError {
	const item = ix.get(id);
	if (!item) return { error: "gone" };
	const now = ix.relValues(item, p);
	if (now.includes(target) === on) return [];
	if (p.mirror) {
		const src = ix.mirrored(p);
		if (!src) return { error: "gone" };
		if (ix.get(target)?.type !== p.mirror.type) return { error: "type" };
		const out: RelWrite[] = [];
		for (const [x, set] of [
			...(on && !p.multiple ? now.map((x) => [x, false] as const) : []),
			[target, on] as const,
		]) {
			const w = planRelation(ix, x, src, id, set);
			if ("error" in w) return w;
			out.push(...w);
		}
		return out;
	}
	if (p.above) {
		const move = planAbove(ix, id, p.above, on ? target : null);
		return "error" in move ? move : [{ id, move }];
	}
	const own = item.rels[p.id] ?? [];
	// a symmetric relation may be stored on the other side
	if (!on && !own.includes(target)) return [{ id: target, prop: p.id, target: id, on }];
	const drop = on && !p.multiple ? own.map((x) => ({ id, prop: p.id, target: x, on: false })) : [];
	return [...drop, { id, prop: p.id, target, on }];
}

/** Applies a relation write to the document of its entry. */
export function applyRelWrite(doc: Y.Doc, w: RelWrite) {
	if ("move" in w) applyAbove(doc, w.move);
	else setRel(doc, w.prop, w.target, w.on);
}

/** The files' row among the types in the sidebar, and their group in the tree. */
export const FILES = "files";
/** The group of the notes without a type in the tree. */
export const NOTES = "notes";

/** "Files" among the pinned: a row without an item of its own, so the app names it. */
export interface FilesRow {
	id: typeof FILES;
	title: "";
	pinned: string;
}

/** The pinned, in their order: entries, types and "Files". */
export function sidebarRoots(ix: Index): (Item | FilesRow)[] {
	const files = ix.all.get(SETTINGS_ID)?.settings?.filesPinned;
	return [
		...ix.live.filter((i) => i.pinned),
		...(files ? [{ id: FILES, title: "", pinned: files } satisfies FilesRow] : []),
	].sort((a, b) => cmpKey(a.pinned!, b.pinned!) || a.title.localeCompare(b.title));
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

/**
 * The type ids and FILES in the order of the sidebar: the pinned ones as they stand among the
 * pinned, then the rows of "Types" as dragged there (stored on each type and in the settings); a row
 * never placed comes last, types by age before the files.
 */
export function typeRows(ix: Index): string[] {
	const s = ix.all.get(SETTINGS_ID)?.settings;
	return [
		...ix.typesInOrder().map((t) => ({ id: t.id, pinned: t.pinned, pos: t.schema.pos })),
		{ id: FILES, pinned: s?.filesPinned, pos: s?.filesPos },
	]
		.sort((a, b) => cmpKey(a.pinned ?? "~", b.pinned ?? "~") || cmpKey(a.pos ?? "~", b.pos ?? "~"))
		.map((r) => r.id);
}

/** The rows of "Types" in the sidebar: those of typeRows that are not pinned. */
export function unpinnedTypeRows(ix: Index): string[] {
	const pinned = new Set<string>(sidebarRoots(ix).map((r) => r.id));
	return typeRows(ix).filter((id) => !pinned.has(id));
}

/** The group of an entry in the tree: a file is a file, whatever its type; a note its type or NOTES. */
export function treeGroupOf(item: Item, ix: Index): string {
	return item.kind === "file" ? FILES : (ix.typeOf(item) ?? NOTES);
}

/** Whether a group is hidden in the tree, set with the type's row in "Types"; notes without a type always show. */
export function treeModeOf(group: string, ix: Index): TreeMode | undefined {
	if (group === FILES) return ix.all.get(SETTINGS_ID)?.settings?.filesTree;
	return group === NOTES ? undefined : ix.get(group)?.schema?.tree;
}

export interface TreeGroup {
	key: string;
	items: Item[];
}

/**
 * What the sidebar shows below an item (sidebarChildren), grouped: notes without a type first,
 * then the types in the order of "Types", each in the order dragged below the item. A hidden group
 * keeps only what lies in `keep`, so the way to the open page stays visible.
 */
export function sidebarGroups(id: string, ix: Index, keep: string[] = []): TreeGroup[] {
	const by = new Map<string, Item[]>();
	for (const c of sidebarChildren(id, ix, keep)) {
		const g = treeGroupOf(c, ix);
		(by.get(g) ?? by.set(g, []).get(g)!).push(c);
	}
	const out: TreeGroup[] = [];
	for (const key of [NOTES, ...typeRows(ix)]) {
		const all = by.get(key);
		if (!all) continue;
		const items = treeModeOf(key, ix) === "hide" ? all.filter((c) => keep.includes(c.id)) : all;
		if (items.length) out.push({ key, items });
	}
	return out;
}
