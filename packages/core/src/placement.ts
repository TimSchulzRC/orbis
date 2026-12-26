// Done items are hidden in the sidebar but stay in "Below", the type's page and search. Pinning
// counts as a place: a pinned item never lands in the inbox by itself, and pinning takes an entry
// kept there out of it (see inbox.ts).

import type * as Y from "yjs";
import { type Index, perIndex } from "./graph";
import { inboxMark, setAside } from "./inbox";
import {
	type Item,
	isContent,
	META_TYPE,
	type PropDef,
	type Said,
	SETTINGS_ID,
	setInboxMark,
	setMeta,
	setPlace,
	setRel,
	type TreeMode,
} from "./model";
import { isLoose, liesInInbox, makerOf, matches } from "./query";
import { cmpKey } from "./sortkey";
import { isDone } from "./traits";

export function hasPlace(item: Item, ix: Index): boolean {
	return !!item.pinned || !!ix.parentOf(item.id);
}

/** Can be in the inbox at all. */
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
export function laterItems(ix: Index): Item[] {
	return ix.live.filter((i) => inboxable(i) && setAside(i, ix.me) && liesInInbox(i, ix));
}

/**
 * Sorting never takes an entry out of an inbox: one there only because it is loose (also one back
 * tomorrow) is kept from now on, since it was made, whoever sorts it. Call in the change that gives it
 * a type or a place, with the item as it was before. Pinning is no sorting: it takes the entry out
 * (setPinned). One checked off while loose is sorted now: losing its place later, it is back.
 */
export function keepInInbox(doc: Y.Doc, item: Item | undefined, ix: Index) {
	if (!item || !inboxable(item) || !isLoose(item, ix)) return;
	const maker = makerOf(item, ix);
	const mark = inboxMark(item, maker);
	if (mark.since === undefined) setInboxMark(doc, maker, { ...mark, since: item.created });
	else if (mark.since === 0) {
		// kept for everybody, it would be back at once without its maker's own mark
		if (!item.inbox) setInboxMark(doc, maker, null);
		if (item.inbox === 0) setInboxMark(doc, undefined, null);
	}
}

/**
 * Pins at `key`, or unpins with null. Pinning puts an entry at the top of the sidebar on purpose, so
 * it leaves the inbox of who pins it, also one kept there. It stays in that of another who made it.
 */
export function setPinned(doc: Y.Doc, item: Item, key: string | null, ix: Index) {
	const maker = makerOf(item, ix);
	if (key && maker && maker !== ix.me) keepInInbox(doc, item, ix);
	setMeta(doc, { pinned: key });
	if (key) checkOff(doc, { ...item, pinned: key }, ix);
}

/** Has a type, a place or a pin: it can be found outside the inbox. */
export function isSorted(item: Item, ix: Index): boolean {
	return ix.typeOf(item) !== null || hasPlace(item, ix);
}

/** "Done": out of one's own inbox, also an entry that is still loose and would come straight back. */
export function checkOff(doc: Y.Doc, item: Item, ix: Index) {
	const { me } = ix;
	const { [me ?? ""]: _mine, ...others } = item.inboxes ?? {};
	const unmarked = me
		? { ...item, inboxes: others, said: undefined }
		: { ...item, inbox: undefined };
	setInboxMark(doc, me, liesInInbox(unmarked, ix) ? { since: 0 } : null);
	const said = doc.getMap<Said>("said");
	for (const key of saidKeys(item, me)) said.delete(key);
}

const saidKeys = (item: Item, me: string | undefined) =>
	Object.keys(item.said ?? {}).filter((key) => item.said![key]!.to === me);

/** Out of one's own inbox until `later` ("Back tomorrow"), or somebody says more; null: back now. */
export function putOff(doc: Y.Doc, item: Item, later: number | null, { me }: Index) {
	// back now also where it was set aside for everybody
	const back = me && item.later ? 0 : undefined;
	setInboxMark(doc, me, { ...inboxMark(item, me), later: later ?? back });
	if (!later) return;
	const said = doc.getMap<Said>("said");
	for (const key of saidKeys(item, me)) said.set(key, { ...item.said![key]!, seen: true });
}

/** Undo: one's own inbox holds of it what it did in `was`, and what was said since. */
export function putBackInInbox(doc: Y.Doc, was: Item, { me }: Index) {
	setInboxMark(doc, me, (me ? was.inboxes?.[me] : inboxMark(was, me)) ?? null);
	const said = doc.getMap<Said>("said");
	for (const key of saidKeys(was, me)) said.set(key, was.said![key]!);
}

export function canPlaceIn(item: Item, target: Item, ix: Index): boolean {
	return (
		target.kind === "note" && item.place?.parent !== target.id && !ix.wouldCycle(item.id, target.id)
	);
}

/**
 * A relation that follows the place (a task's project, PropDef.above) is set by placing the entry
 * below the new value, so it never needs syncing with the place. Emptying works only where the value
 * is the parent. Errors: `target` is not of type `of` (or no note), lies below the entry, or the
 * value comes `via` another entry and cannot be emptied.
 */
export function planAbove(
	ix: Index,
	id: string,
	of: string,
	target: string | null,
): { parent: string | null } | { error: "type" | "cycle" | "via"; via?: string } {
	if (!target) {
		const parent = ix.parentOf(id);
		return parent === ix.above(id, of) ? { parent: null } : { error: "via", via: parent };
	}
	const to = ix.get(target);
	if (to?.kind !== "note" || to.type !== of) return { error: "type" };
	return ix.wouldCycle(id, target) ? { error: "cycle" } : { parent: target };
}

/** One write that sets a relation value: a stored link on entry `id`, or a move of `id` (planAbove). */
export type RelWrite =
	{ id: string; prop: string; target: string; on: boolean } | { id: string; parent: string | null };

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
		return "error" in move ? move : [{ id, ...move }];
	}
	const own = item.rels[p.id] ?? [];
	// a symmetric relation may be stored on the other side
	if (!on && !own.includes(target)) return [{ id: target, prop: p.id, target: id, on }];
	const drop = on && !p.multiple ? own.map((x) => ({ id, prop: p.id, target: x, on: false })) : [];
	return [...drop, { id, prop: p.id, target, on }];
}

/** Applies a relation write to the document of its entry. */
export function applyRelWrite(doc: Y.Doc, w: RelWrite) {
	if ("parent" in w) setPlace(doc, w.parent);
	else setRel(doc, w.prop, w.target, w.on);
}

/** The top of the tree: the pinned entries. A pinned type is a tile above it (isTypePinned). */
export const sidebarRoots = perIndex((ix) =>
	ix.live
		.filter((i) => i.pinned && i.type !== META_TYPE)
		.sort((a, b) => cmpKey(a.pinned!, b.pinned!) || a.title.localeCompare(b.title)),
);

/** "Below": what sits below an item. */
export function belowOf(id: string, ix: Index): Item[] {
	return ix.items(ix.childrenOf(id));
}

/** Done children are hidden, except those in `keep` (the path to the open page). */
export function sidebarChildren(id: string, ix: Index, keep: string[] = []): Item[] {
	return belowOf(id, ix).filter((c) => keep.includes(c.id) || !isDone(c, ix.schemaOf(c)));
}

/** The files' row among the types in the sidebar, and their group in the tree. */
export const FILES = "files";
/** The same for the notes without a type: the base every type builds on, no type itself. */
export const NOTES = "notes";

/** A row of "Types" that is no type: what is set on it lies in the settings, under its name. */
export function isFixedRow(id: string): id is typeof FILES | typeof NOTES {
	return id === FILES || id === NOTES;
}

/** Is a type (or NOTES, FILES) pinned? Then it is also a tile at the top of the sidebar. */
export function isTypePinned(id: string, ix: Index): boolean {
	return !!(isFixedRow(id)
		? ix.all.get(SETTINGS_ID)?.settings?.[`${id}Pinned`]
		: ix.get(id)?.pinned);
}

/**
 * The rows of "Types" in the sidebar: NOTES, the type ids and FILES, in the order dragged there
 * (stored on each type and in the settings); never placed, the notes come first, a type and the
 * files last, types by age before the files.
 */
export function typeRows(ix: Index): string[] {
	const settings = ix.all.get(SETTINGS_ID)?.settings;
	return [
		{ id: NOTES, pos: settings?.notesPos ?? "" },
		...ix.typesInOrder().map((t) => ({ id: t.id, pos: t.schema.pos })),
		{ id: FILES, pos: settings?.filesPos },
	]
		.sort((a, b) => cmpKey(a.pos ?? "~", b.pos ?? "~"))
		.map((r) => r.id);
}

/** The group of an entry in the tree: a file is a file, whatever its type; a note its type or NOTES. */
export function treeGroupOf(item: Item, ix: Index): string {
	return item.kind === "file" ? FILES : (ix.typeOf(item) ?? NOTES);
}

/** Whether a group is hidden in the tree, set with its row in "Types". */
export function treeModeOf(group: string, ix: Index): TreeMode | undefined {
	if (isFixedRow(group)) return ix.all.get(SETTINGS_ID)?.settings?.[`${group}Tree`];
	return ix.get(group)?.schema?.tree;
}

interface TreeGroup {
	key: string;
	items: Item[];
}

/**
 * What the sidebar shows below an item (sidebarChildren), grouped in the order of "Types", each
 * in the order dragged below the item. A hidden group keeps only what lies in `keep`, so the way to
 * the open page stays visible.
 */
export function sidebarGroups(id: string, ix: Index, keep: string[] = []): TreeGroup[] {
	const by = new Map<string, Item[]>();
	for (const c of sidebarChildren(id, ix, keep)) {
		const g = treeGroupOf(c, ix);
		(by.get(g) ?? by.set(g, []).get(g)!).push(c);
	}
	const out: TreeGroup[] = [];
	for (const key of typeRows(ix)) {
		const all = by.get(key);
		if (!all) continue;
		const items = treeModeOf(key, ix) === "hide" ? all.filter((c) => keep.includes(c.id)) : all;
		if (items.length) out.push({ key, items });
	}
	return out;
}
