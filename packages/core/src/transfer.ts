// Workspaces share nothing, so moving to another workspace copies the item and what lies below
// it with new ids; the originals go to the trash so "Restore" brings them back.
// Parents, refs and relations to items left behind are dropped; [[id|…]] links to them become
// [[Label]] links. Types are matched by id or name, not merged; a missing type is copied. Values
// without a matching property become free properties. A note's drawings go with it.

import type * as Y from "yjs";
import { closeThread, putBackComments, threadsOf } from "./comments";
import {
	addDrawing,
	drawingImages,
	readScene,
	setDrawingFile,
	setDrawingState,
	writeElements,
} from "./drawing";
import type { Index } from "./graph";
import { inboxMark, inboxSince } from "./inbox";
import { mapWikiLinks } from "./links";
import {
	appendUpdate,
	type Item,
	initItem,
	initType,
	META_TYPE,
	newId,
	type PropDef,
	setExtra,
	setFileMeta,
	setInboxMark,
	setMeta,
	setPlace,
	setProp,
	setRel,
	type TypeSchema,
	titleKey,
} from "./model";
import { liesInInbox } from "./query";
import type { Writer } from "./setup";
import { statusProp } from "./traits";
import { mapValue, toFree } from "./typeops";

interface Moved {
	/** old id → new id, the root first */
	ids: Map<string, string>;
	/** file contents (originals, display versions, previews) the other workspace needs */
	hashes: string[];
	/** types created in the other workspace */
	types: string[];
}

/** The root and what lies below it, without types. */
export function movedItems(ix: Index, root: string): Item[] {
	return ix.items([root, ...ix.descendants(root)]).filter((r) => r.type !== META_TYPE);
}

/** Shown before a move. Empty lists and 0 mean it goes over unchanged. */
export interface MovePlan {
	items: number;
	files: number;
	copiedTypes: string[];
	/** no fitting property or option there, so values become free properties */
	freeProps: string[];
	/** links, refs and relations to items that stay behind */
	droppedLinks: number;
}

/** Dry run of copyToWorkspace. */
export function planMove(src: Index, root: string, dst: Index): MovePlan {
	const items = movedItems(src, root);
	const inside = new Set(items.map((r) => r.id));
	const copiedTypes = new Set<string>();
	const freeProps = new Set<string>();
	let droppedLinks = 0;
	for (const r of items) {
		const from = r.type ? src.get(r.type)?.schema : undefined;
		let to = from;
		if (from) {
			const same = sameType(r.type!, from, dst);
			if (same) to = dst.types.get(same)!.schema;
			else copiedTypes.add(from.name);
		}
		for (const [pid, v] of Object.entries(r.props)) {
			const p = propOf(from, pid);
			const q = p && to ? target(p, to) : undefined;
			if (p && (!q || mapValue(p, q, v, src, { byId: true, there: dst }) === undefined))
				freeProps.add(p.name);
		}
		const outside = (id: string) => !inside.has(id);
		droppedLinks +=
			r.refs.filter(outside).length +
			Object.values(r.rels).flat().filter(outside).length +
			src.textLinks(r).filter((l) => outside(l.to)).length;
	}
	return {
		items: items.length,
		files: items.filter((r) => r.file).length,
		copiedTypes: [...copiedTypes],
		freeProps: [...freeProps],
		droppedLinks,
	};
}

/** A type of the items that move, and what stands for it in the other workspace. */
interface MovedType {
	id: string;
	from: TypeSchema;
	to: TypeSchema;
}

/** Finds each type of the items in the other workspace, or copies it there (`created`). */
function moveTypes(
	src: Index,
	items: Item[],
	dst: { w: Writer; ix: Index },
	by: string,
	now: number,
): { types: Map<string, MovedType>; created: string[] } {
	const types = new Map<string, MovedType>();
	const created: string[] = [];
	for (const t of new Set(items.map((r) => r.type))) {
		const from = src.get(t)?.schema;
		if (!t || !from) continue;
		const same = sameType(t, from, dst.ix);
		if (same) {
			types.set(t, { id: same, from, to: dst.ix.types.get(same)!.schema });
			continue;
		}
		const id = newId();
		const { name, plural, icon, color, description, capabilities } = from;
		const properties = from.properties.map(({ sort: _s, ...p }) => p);
		dst.w.change(id, (doc) =>
			initType(
				doc,
				{ name, plural, icon, color, description, capabilities, properties },
				{ createdBy: by },
				now,
			),
		);
		created.push(id);
		types.set(t, { id, from, to: from });
	}
	return { types, created };
}

/** Values, relations and updates of an entry, as its type in the other workspace knows them. */
function copyValues(
	doc: Y.Doc,
	r: Item,
	type: MovedType | undefined,
	ids: Map<string, string>,
	src: Index,
	dst: Index,
	you: string,
) {
	/** The property there for one here. */
	const there = (p: PropDef | undefined) => (p && type ? target(p, type.to) : undefined);
	for (const [pid, v] of Object.entries(r.props)) {
		const p = propOf(type?.from, pid);
		if (!p) continue;
		const q = there(p);
		const value = q && mapValue(p, q, v, src, { byId: true, there: dst });
		if (q && value !== undefined) setProp(doc, q.id, value);
		else {
			const free = toFree(p, v, src);
			if (free && r.extra[p.name] === undefined) setExtra(doc, p.name, free);
		}
	}
	for (const [pid, targets] of Object.entries(r.rels)) {
		const q = there(type?.from.properties.find((x) => x.id === pid));
		for (const t of targets) if (q && ids.has(t)) setRel(doc, q.id, ids.get(t)!, true);
	}
	const status = statusProp(type?.from);
	const statusThere = there(status);
	const writer = (x: { by: string }) => (x.by === "you" ? you : x.by);
	for (const { id: _id, status: was, ...u } of r.updates) {
		const option =
			was && status && statusThere && mapValue(status, statusThere, was, src, { byId: true });
		appendUpdate(doc, {
			...u,
			by: writer(u),
			...(typeof option === "string" ? { status: option } : {}),
		});
	}
	// a passage is found by its words there: the text is a new one
	for (const [id, { passage, ...rest }] of Object.entries(r.comments ?? {})) {
		const c = { ...rest, by: writer(rest) };
		putBackComments(doc, { [id]: passage ? { ...c, passage: { words: passage.words } } : c });
	}
	for (const x of threadsOf(r)) if (x.closed) closeThread(doc, x.id, true, x.closed);
}

function copyDrawings(doc: Y.Doc, r: Item, from: Y.Doc) {
	for (const d of Object.keys(r.drawings ?? {})) {
		const scene = readScene(from, d);
		addDrawing(doc, d);
		writeElements(doc, d, scene.elements);
		for (const [fid, f] of Object.entries(scene.files)) setDrawingFile(doc, d, fid, f);
		setDrawingState(doc, d, scene.state);
	}
}

/**
 * The root lands below `place.parent`, pinned, or with neither in the inbox. The caller then
 * trashes the originals and copies the file contents (`hashes`).
 */
export function copyToWorkspace(
	src: Index,
	root: string,
	/** `author`: who writes there (UpdateEntry.by). */
	dst: { w: Writer; ix: Index; author: string },
	place: { parent?: string; pinned?: string },
	by: string,
	/** The source's documents, for what lives only there (a note's drawings). */
	docOf?: (id: string) => Y.Doc,
): Moved {
	const items = movedItems(src, root);
	const ids = new Map(items.map((r) => [r.id, newId()]));
	const now = Date.now();
	const { types, created } = moveTypes(src, items, dst, by, now);
	// "you" is whoever moves it, unless others are or were here too: it can be any of them
	const you = src.members().length + src.former().length > 1 ? "you" : dst.author;

	for (const r of items) {
		const type = r.type ? types.get(r.type) : undefined;
		dst.w.change(ids.get(r.id)!, (doc) => {
			initItem(
				doc,
				{
					kind: r.kind,
					title: r.title,
					type: type?.id ?? null,
					body: relink(r.body, src, ids),
					rules: r.rules,
					tags: r.tags,
					refs: r.refs.map((x) => ids.get(x)).filter((x): x is string => !!x),
					extra: r.extra,
					created: r.created,
					updated: now,
					createdBy: r.createdBy ?? by,
					source: r.source,
				},
				now,
			);
			if (r.id === root) {
				if (place.parent) setPlace(doc, place.parent, undefined, now);
				if (place.pinned) setMeta(doc, { pinned: place.pinned }, now);
				// waiting in the inbox here, it waits there too, also with a type or set aside until tomorrow
				if (!place.parent && !place.pinned && liesInInbox(r, src)) {
					// in one's own only: whoever made it may be nobody there, and it would be everybody's
					if (dst.ix.me) setInboxMark(doc, undefined, { since: 0 });
					setInboxMark(doc, dst.ix.me, {
						since: inboxSince(r, src.me),
						later: inboxMark(r, src.me).later,
					});
				}
			} else if (r.place) setPlace(doc, ids.get(r.place.parent) ?? null, r.place.sort, r.place.at);
			if (r.file) {
				const { history: _h, ...file } = r.file;
				setFileMeta(doc, file);
			}
			if (r.drawings && docOf) copyDrawings(doc, r, docOf(r.id));
			copyValues(doc, r, type, ids, src, dst.ix, you);
		});
	}

	const hashes = [
		...new Set(
			items
				.flatMap((r) => [
					...(r.file ? [r.file.hash, r.file.display, r.file.thumb] : []),
					...drawingImages(r.drawings),
				])
				.filter((h): h is string => !!h),
		),
	];
	return { ids, hashes, types: created };
}

/** [[id]] links to copied items get the new id; links to items left behind become [[Label]] links. */
function relink(body: string, src: Index, ids: Map<string, string>): string {
	return mapWikiLinks(body, (l) => {
		const id = l.target.trim();
		if (!src.get(id)) return l.raw; // a title: resolves by name in the other workspace
		const open = l.embed ? "![[" : "[[";
		const to = ids.get(id);
		// in a table the "|" stays escaped
		if (to)
			return `${open}${to}${l.section}${l.label !== undefined ? (l.raw.includes("\\|") ? "\\|" : "|") + l.label : ""}]]`;
		return `${open}${l.label || src.get(id)!.title}${l.section}]]`;
	});
}

/** Same id (shipped types), else same name. */
function sameType(id: string, from: TypeSchema, dst: Index): string | undefined {
	return dst.types.has(id) ? id : dst.typeByName(from.name);
}

/** Includes removed properties, whose values are still stored. */
function propOf(s: TypeSchema | undefined, id: string): PropDef | undefined {
	return s?.properties.find((x) => x.id === id) ?? s?.removedProperties.find((x) => x.id === id);
}

function target(p: PropDef, to: TypeSchema): PropDef | undefined {
	if (p.kind === "computed") return undefined;
	return (
		to.properties.find((q) => q.id === p.id && q.kind === p.kind) ??
		to.properties.find((q) => titleKey(q.name) === titleKey(p.name) && q.kind === p.kind)
	);
}
