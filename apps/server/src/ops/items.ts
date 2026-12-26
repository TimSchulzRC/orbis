// Writing items: create, change, place, updates and status, suggestions for the inbox, the trash.

import { tellNamed } from "@orbis/core/comments";
import type { Index } from "@orbis/core/graph";
import { statusGroupOf } from "@orbis/core/input";
import { parseWikiLinks, renameLinksIn } from "@orbis/core/links";
import { withMentions } from "@orbis/core/mentions";
import {
	appendUpdate,
	type Item,
	newId,
	replaceBody,
	setExtra,
	setMember,
	setMeta,
	setPlace,
	setRules,
	type TypeSchema,
	titleKey,
	touch,
	type Value,
} from "@orbis/core/model";
import { isInInbox, isSorted, keepInInbox, setPinned } from "@orbis/core/placement";
import { normalizeBlocks } from "@orbis/core/query-blocks";
import { nextPinKey } from "@orbis/core/sortkey";
import {
	firstOfGroup,
	hasUpdates,
	initEntry,
	isAboveProp,
	startWith,
	statusProp,
	template,
	writeProp,
	writeProps,
} from "@orbis/core/traits";
import { deleteItem, purgeSet, restoreItem, trashRoots } from "@orbis/core/trash";
import { OpError, type Ops } from "../ops";
import type { CreateInput, PlaceInput, SuggestInput, UpdateInput } from "../schemas";
import { onlyPlace } from "./text";
import { optionNamed, propNamed, readProps, setRelation, toValue, writeLinks } from "./values";
import { checkVersion } from "./version";

export function create(ops: Ops, input: CreateInput, origin: string): Item {
	const title = input.title.trim();
	if (!title) throw new OpError("title is required.");
	const ix = ops.ix;
	const type = input.type ? ops.resolveType(input.type) : undefined;
	const schema = type?.schema;
	const parent = input.parent ? ops.resolve(input.parent).id : undefined;
	const refs = (input.refs ?? []).map((r) => ops.resolve(r).id);
	const id = newId();
	const body = input.body ? readBody(input.body, ix) : (template(schema)?.body ?? "");
	noSelfLink(ix, body, id, title);
	const { values, links, later } = readProps(ops, undefined, schema, input.properties);
	const init = {
		title,
		type: type?.id ?? null,
		body,
		rules: input.agent_rules,
		tags: input.tags,
		refs,
		parent,
		pinned: input.pin ? nextPinKey(ops.store.live()) : undefined,
		inbox: input.inbox ? Date.now() : undefined,
		props: values,
		createdBy: origin,
	};
	ops.change(id, origin, (doc) => {
		initEntry(doc, schema, init, ops.index());
		if (input.body) tellNamed(doc, "", body, origin);
		writeLinks(doc, undefined, links);
	});
	for (const rel of later) setRelation(ops, id, rel, origin, id);
	return ops.store.records.get(id)!;
}

export function update(ops: Ops, ref: string, input: UpdateInput, origin: string): Item {
	const item = ops.target(ref, "update");
	const ix = ops.index();
	if (input.type !== undefined) {
		if (input.type && item.kind !== "note")
			throw new OpError(
				`"${item.title}" is a file. Files have no type, only the file type (filetype).`,
			);
		ops.guardInbox(item, "giving it a type");
	}
	// null or "" removes the type
	const newType =
		input.type === undefined ? undefined : input.type ? ops.resolveType(input.type) : null;
	const schema = newType === undefined ? ix.schemaOf(item) : newType?.schema;
	const title = input.title?.trim();
	if (title === "") throw new OpError("Title cannot be empty.");
	checkVersion(ops, item, input);
	const text = bodyAfter(item, input);
	const body = text === undefined ? undefined : readBody(text, ix, item.body);
	if (body !== undefined || title) noSelfLink(ix, body ?? item.body, item.id, title ?? item.title);
	const refsAdd = (input.refs_add ?? []).map((r) => ops.resolve(r).id);
	if (refsAdd.includes(item.id)) throw new OpError(`"${item.title}" cannot refer to itself.`);
	const refsRemove = (input.refs_remove ?? []).map((r) => ops.resolve(r).id);
	const ownsTitle = ix.ownsTitle(item);
	const { values, links, later } = readProps(ops, item, schema, input.properties);
	ops.store.change(item.id, origin, (doc) => {
		if (title) setMeta(doc, { title });
		if (newType !== undefined) {
			keepInInbox(doc, item, ix);
			setMeta(doc, { type: newType?.id ?? null });
			startWith(doc, schema, item, ix, values);
		} else writeProps(doc, schema, values, ix);
		writeLinks(doc, item, links);
		for (const k of input.free_properties_remove ?? []) {
			const name = Object.keys(item.extra).find((n) => titleKey(n) === titleKey(k));
			if (name) setExtra(doc, name, null);
		}
		for (const t of input.tags_add ?? []) setMember(doc, "tags", t, true);
		for (const t of input.tags_remove ?? []) setMember(doc, "tags", t, false);
		for (const r of refsAdd) setMember(doc, "refs", r, true);
		for (const r of refsRemove) setMember(doc, "refs", r, false);
		if (body !== undefined) {
			replaceBody(doc, body);
			tellNamed(doc, item.body, body, origin);
		}
		if (input.agent_rules !== undefined) setRules(doc, input.agent_rules);
		touch(doc);
	});
	if (ownsTitle && title && title !== item.title) renameLinks(ops, item.title, title, origin);
	ops.store.flush();
	for (const rel of later) setRelation(ops, item.id, rel, origin);
	return ops.store.records.get(item.id)!;
}

/** A body as an agent writes it: query blocks, and members named with "@". */
const readBody = (text: string, ix: Index, before?: string) =>
	withMentions(normalizeBlocks(text, ix), ix.members(), before);

/** The body as old_text/new_text or body with body_mode make it; undefined when it stays. */
function bodyAfter(item: Item, input: UpdateInput): string | undefined {
	const { old_text: old, body } = input;
	if (old !== undefined) {
		if (body !== undefined) throw new OpError("Use either old_text/new_text or body.");
		if (!old) throw new OpError("old_text must not be empty.");
		onlyPlace(item.body, old, "old_text");
		return item.body.replace(old, () => input.new_text ?? "");
	}
	if (body === undefined) return undefined;
	const before = item.body.trimEnd();
	if (input.body_mode === "append" && before) return `${before}\n\n${body}`;
	if (input.body_mode === "prepend" && item.body) return `${body}\n\n${item.body}`;
	return body;
}

function noSelfLink(ix: Index, body: string, id: string, title: string) {
	for (const l of parseWikiLinks(body))
		if (
			l.target === id ||
			titleKey(l.target) === titleKey(title) ||
			ix.resolveTitle(l.target) === id
		)
			throw new OpError(
				`The text of "${title}" links to itself ([[${l.target}]]). Links to the item itself are not allowed; remove the brackets or link another item.`,
			);
}

function renameLinks(ops: Ops, oldTitle: string, newTitle: string, origin: string) {
	for (const r of ops.store.live()) {
		const body = renameLinksIn(r.body, oldTitle, newTitle);
		if (body !== null) ops.store.change(r.id, origin, (doc) => replaceBody(doc, body));
	}
}

export function place(ops: Ops, ref: string, input: PlaceInput, origin: string) {
	const item = ops.target(ref, "place");
	const ix = ops.index();
	if (input.parent || input.pin) ops.guardInbox(item, input.pin ? "pinning it" : "placing it");
	const parent = input.parent ? ops.resolve(input.parent) : undefined;
	if (parent && ix.wouldCycle(item.id, parent.id))
		throw new OpError(
			`"${item.title}" cannot go below "${parent.title}": that is part of it (a cycle).`,
		);
	const now = ops.change(item.id, origin, (doc) => {
		// sorting never takes an entry out of the inbox, as in the app; pinning does
		if (parent) keepInInbox(doc, item, ix);
		if (input.parent !== undefined) setPlace(doc, parent?.id ?? null);
		if (input.pin === true && !item.pinned) setPinned(doc, item, nextPinKey(ops.store.live()), ix);
		if (input.pin === false) setPinned(doc, item, null, ix);
		touch(doc);
	});
	const after = ops.index();
	return {
		now,
		// in the inbox with no type and no place, not one kept there sorted
		in_inbox: isInInbox(now, after) && !isSorted(now, after),
	};
}

export function addUpdate(
	ops: Ops,
	ref: string,
	text: string,
	status: string | undefined,
	origin: string,
): Item {
	if (!text.trim()) throw new OpError("The update text is empty.");
	const item = ops.target(ref, "add_update");
	const ix = ops.index();
	const schema = ix.schemaOf(item);
	if (!hasUpdates(schema)) {
		const capable = [...ix.types.values()].map((t) => t.schema).filter(hasUpdates);
		throw new OpError(
			`"${item.title}" has no updates (its type doesn't have that capability). Types with updates: ${capable.map((s) => s.name).join(", ") || "none"}. Add the text to the body instead, or to a parent that has updates.`,
		);
	}
	const sp = status ? statusOrThrow(item, schema) : undefined;
	const option = sp && (toValue(ops, sp, status, item).value as string);
	const at = Date.now();
	return ops.change(item.id, origin, (doc) => {
		appendUpdate(doc, { at, text: text.trim(), by: origin, status: option });
		if (sp && option) writeProp(doc, schema, sp.id, option, ix, at);
		touch(doc);
	});
}

function statusOrThrow(item: Item, schema: TypeSchema | undefined) {
	const p = statusProp(schema);
	if (!p) throw new OpError(`"${item.title}" has no status.`);
	return p;
}

/** `group` is a status group or an option name. All or nothing. */
export function setStatusGroup(ops: Ops, refs: string[], group: string, origin: string): Item[] {
	const g = statusGroupOf(group);
	const ix = ops.index();
	const plan: { item: Item; schema: TypeSchema | undefined; prop: string; option: string }[] = [];
	const errors: string[] = [];
	for (const r of refs) {
		try {
			const item = ops.target(r, "set_status");
			const schema = ix.schemaOf(item);
			const sp = statusOrThrow(item, schema);
			const option =
				optionNamed(sp, group)?.id ??
				(g ? firstOfGroup(schema, g)?.id : undefined) ??
				(toValue(ops, sp, group, item).value as string);
			plan.push({ item, schema, prop: sp.id, option });
		} catch (e) {
			errors.push((e as Error).message);
		}
	}
	if (errors.length) throw new OpError(errors.join(" "));
	return plan.map(({ item, schema, prop, option }) =>
		ops.change(item.id, origin, (doc) => {
			writeProp(doc, schema, prop, option, ix);
			touch(doc);
		}),
	);
}

export function suggest(
	ops: Ops,
	ref: string,
	input: SuggestInput,
	by: string,
	origin: string,
	touched?: Set<string>,
): string {
	const item = ops.target(ref, "suggest");
	touched?.add(item.id);
	if (input.type && item.kind !== "note")
		throw new OpError(
			`"${item.title}" is a ${item.kind}. Files have no type; suggest a place instead.`,
		);
	const type = input.type ? ops.resolveType(input.type) : undefined;
	let parent = input.parent ? ops.resolve(input.parent).id : undefined;
	const ix = ops.index();
	const schema = type?.schema ?? ix.schemaOf(item);
	const props: Record<string, Value> = {};
	for (const [name, raw] of Object.entries(input.properties ?? {})) {
		const p = propNamed(schema, name);
		if (isAboveProp(p)) {
			// the project and the like are the place, unless the one suggested lies in it
			const to = ops.resolve(String(raw));
			if (to.type !== p.above) throw new OpError(`"${to.title}" is not a ${ix.typeName(p.above)}.`);
			if (!parent || ix.above(parent, p.above) !== to.id) parent = to.id;
			continue;
		}
		if (p.mirror)
			throw new OpError(
				`"${p.name}" lists the entries that point here; set it on those entries instead.`,
			);
		const v = toValue(ops, p, raw, item).value;
		if (v !== undefined && v !== null) props[p.id] = v;
	}
	if (parent) touched?.add(parent); // what applies there applies once it is accepted
	ops.change(item.id, origin, (doc) =>
		setMeta(doc, {
			suggestion: {
				type: type?.id,
				parent,
				props: Object.keys(props).length ? props : undefined,
				note: input.note,
				by,
				at: Date.now(),
			},
		}),
	);
	return `Suggested for "${item.title}": ${[type?.schema.name, ix.get(parent)?.title].filter(Boolean).join(" · ")}. The user accepts it in the inbox.`;
}

/** What lies below goes along to the trash or stays without this place until it is restored; if any exist, the caller must choose. */
export function remove(
	ops: Ops,
	ref: string,
	children: "trash" | "inbox" | undefined,
	origin: string,
) {
	const item = ops.target(ref, "delete");
	const ix = ops.ix;
	const below = [...ix.descendants(item.id)];
	if (below.length && !children) {
		const some = below.slice(0, 3).map((id) => `"${ix.get(id)?.title}"`);
		throw new OpError(
			`${below.length} item(s) lie below "${item.title}" (e.g. ${some.join(", ")}). Say children: "trash" to delete them too or "inbox" to keep them without this place.`,
		);
	}
	deleteItem(ops.writer(origin), ix, item.id, children ?? "trash");
	ops.store.flush();
	return { item, below: children === "inbox" ? 0 : below.length };
}

function inTrash(ops: Ops, ref: string): Item {
	const { records } = ops.store;
	const item =
		records.get(ref) ??
		[...records.values()].find((x) => x.deleted && titleKey(x.title) === titleKey(ref));
	if (!item?.deleted) throw new OpError(`Nothing in the trash matches "${ref}".`);
	return item;
}

/** Brings back exactly what was deleted together with it. */
export function restore(ops: Ops, ref: string, origin: string) {
	const item = inTrash(ops, ref);
	const back = restoreItem(ops.writer(origin), ops.store.records, item.id);
	ops.store.flush();
	return { item, back: back.length };
}

/**
 * Deletes an item in the trash for good, with what was deleted with it, its history and the file
 * contents nothing else uses. Without `ref`: everything in the trash. Returns the purged ids.
 */
export function purge(ops: Ops, ref?: string): string[] {
	const { records } = ops.store;
	const roots = ref === undefined ? trashRoots(records) : [inTrash(ops, ref)];
	const ids = [...new Set(roots.flatMap((r) => purgeSet(records, r.id)))];
	if (!ids.length) return [];
	const items = ids.map((id) => records.get(id)!);
	ops.store.purge(ids);
	ops.blobs.forget(items);
	return ids;
}
