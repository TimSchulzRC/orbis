// What an edit changed in a document, field by field, as the activity shows it.

import { threadsOf } from "@orbis/core/comments";
import { sameValue } from "@orbis/core/equal";
import type { Item } from "@orbis/core/model";
import type { ActivityEvent, FieldChange } from "@orbis/core/protocol";

/** All that changed in one document between two flushes. `prev` is missing for a new one. */
export interface Edit {
	doc: string;
	prev?: Item;
	next: Item;
	origin: string;
	step?: string;
	ts: number;
}

function setDiff(field: string, a: string[], b: string[], out: FieldChange[]) {
	const added = b.filter((x) => !a.includes(x));
	const removed = a.filter((x) => !b.includes(x));
	if (added.length || removed.length) out.push({ field, from: removed, to: added });
}

export function diffRecords(
	prev: Item | undefined,
	next: Item,
): { kind: ActivityEvent["kind"]; changes: FieldChange[] } {
	if (!prev) return { kind: next.deleted ? "deleted" : "created", changes: [] };
	const changes: FieldChange[] = [];
	for (const f of ["title", "type", "pinned"] as const)
		if (prev[f] !== next[f])
			changes.push({ field: f, from: prev[f] ?? undefined, to: next[f] ?? undefined });
	const parents = (i: Item) => (i.place ? [i.place.parent] : []);
	setDiff("parents", parents(prev), parents(next), changes);
	setDiff("tags", prev.tags, next.tags, changes);
	setDiff("refs", prev.refs, next.refs, changes);
	for (const k of new Set([...Object.keys(prev.props), ...Object.keys(next.props)]))
		if (!sameValue(prev.props[k], next.props[k]))
			changes.push({ field: `p:${k}`, from: prev.props[k], to: next.props[k] });
	for (const k of new Set([...Object.keys(prev.extra), ...Object.keys(next.extra)]))
		if (!sameValue(prev.extra[k], next.extra[k]))
			changes.push({ field: `x:${k}`, from: prev.extra[k]?.v, to: next.extra[k]?.v });
	for (const k of new Set([...Object.keys(prev.rels), ...Object.keys(next.rels)]))
		setDiff(`r:${k}`, prev.rels[k] ?? [], next.rels[k] ?? [], changes);
	if (prev.body !== next.body)
		changes.push({ field: "body", from: prev.body.length, to: next.body.length });
	if (prev.rules !== next.rules)
		changes.push({ field: "rules", from: prev.rules.length, to: next.rules.length });
	// by id: an update written has only `to`, one deleted only `from`
	const had = new Set(prev.updates.map((u) => u?.id));
	const has = new Set(next.updates.map((u) => u?.id));
	for (const e of next.updates)
		if (e && !had.has(e.id)) changes.push({ field: "update", to: e.text, id: e.id });
	for (const e of prev.updates)
		if (e && !has.has(e.id)) changes.push({ field: "update", from: e.text, id: e.id });
	for (const id of new Set([
		...Object.keys(prev.comments ?? {}),
		...Object.keys(next.comments ?? {}),
	])) {
		// a deleted one that was answered stays there without a text
		const from = prev.comments?.[id]?.text || undefined;
		const to = next.comments?.[id]?.text || undefined;
		if (from !== to) changes.push({ field: "comment", from, to, id });
	}
	const wasClosed = new Set(threadsOf(prev).flatMap((t) => (t.closed ? [t.id] : [])));
	for (const { id, closed } of threadsOf(next))
		if (wasClosed.has(id) !== !!closed) changes.push({ field: "thread", to: !!closed, id });
	// views count separately from the schema so their changes show in the activity and can be undone
	if (prev.schema || next.schema) {
		const { views: va, ...sa } = prev.schema ?? ({} as NonNullable<Item["schema"]>);
		const { views: vb, ...sb } = next.schema ?? ({} as NonNullable<Item["schema"]>);
		if (!sameValue(sa, sb)) changes.push({ field: "schema" });
		if (!sameValue(va, vb)) changes.push({ field: "views" });
	}
	if (prev.file?.hash !== next.file?.hash && prev.file)
		changes.push({ field: "file", from: prev.file?.name, to: next.file?.name });
	if (!sameValue(prev.suggestion, next.suggestion))
		changes.push({ field: "suggestion", to: next.suggestion ? true : undefined });
	if (!sameValue(prev.op, next.op))
		changes.push({ field: "op", to: next.op?.undone ? "undone" : undefined });
	let kind: ActivityEvent["kind"] = "updated";
	if (!prev.deleted && next.deleted) kind = "deleted";
	if (prev.deleted && !next.deleted) kind = "restored";
	return { kind, changes };
}
