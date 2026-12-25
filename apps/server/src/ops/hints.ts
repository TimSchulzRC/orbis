// Hints at the end of a writing call's answer: what its changes led to that the agent may not have
// meant – unresolved [[links]], ambiguous or unlinkable titles, relations outside their target,
// something done with open items below it – and what is no longer blocked.

import type { Index } from "@orbis/core/graph";
import { type Item, META_TYPE, titleKey } from "@orbis/core/model";
import { matches } from "@orbis/core/query";
import { parseQuery } from "@orbis/core/query-text";
import { isDone, statusOf } from "@orbis/core/traits";
import type { Store } from "../store";
import { quoted } from "./text";

/** Characters that end or split a [[link]] target: such titles can't be linked by title. */
const UNLINKABLE = /[#|[\]^]/;
const UNLINKABLE_ALL = /[#|[\]^]/g;

/** The workspace before a call, to compare with after it. */
interface Before {
	records: Map<string, Item>;
	ix: Index;
	blocked: string[];
}

export function stateBefore(store: Store): Before {
	store.flush();
	const ix = store.index();
	return {
		records: new Map(store.records),
		ix,
		blocked: ix.live.filter((i) => ix.isBlocked(i)).map((i) => i.id),
	};
}

export function hintsSince(store: Store, before: Before): string[] {
	const ix = store.index();
	const hints: string[] = [];
	for (const [id, now] of store.records) {
		const prev = before.records.get(id);
		if (prev === now || !ix.get(id) || now.kind !== "note") continue;
		const missing = ix
			.missingLinks(now)
			.filter((t) => !prev || !before.ix.missingLinks(prev).includes(t));
		for (const t of new Set(missing))
			hints.push(`[[${t}]] in "${now.title}" does not match any item (yet).`);
		if (!prev || prev.title !== now.title) hints.push(...titleHints(ix, now));
		hints.push(...offTargetHints(ix, now, prev));
		const wasDone = !!prev && isDone(prev, before.ix.schemaOf(prev));
		if (!wasDone && isDone(now, ix.schemaOf(now))) hints.push(...openBelow(ix, now));
	}
	const unblocked = ix.items(before.blocked).filter((i) => !ix.isBlocked(i));
	if (unblocked.length) hints.push(`No longer blocked: ${quoted(unblocked)}.`);
	return hints;
}

function titleHints(ix: Index, now: Item): string[] {
	const hints: string[] = [];
	const same = ix.live.find(
		(x) => x.id !== now.id && x.type !== META_TYPE && titleKey(x.title) === titleKey(now.title),
	);
	if (now.title.trim() && same)
		hints.push(
			`Another item is also called "${now.title}" [${same.id}]: [[${now.title}]] links become ambiguous. Link exactly with [[id|Label]].`,
		);
	if (UNLINKABLE.test(now.title))
		hints.push(
			`"${now.title}" contains # | [ ] or ^ and can't be linked by title; link it as [[${now.id}|${now.title.replace(UNLINKABLE_ALL, " ").replace(/\s+/g, " ").trim()}]].`,
		);
	return hints;
}

/** A relation value outside the property's target is kept, with a hint (like the app's ⚠). */
function offTargetHints(ix: Index, now: Item, prev: Item | undefined): string[] {
	const hints: string[] = [];
	for (const p of ix.schemaOf(now)?.properties ?? []) {
		if (p.kind !== "relation" || !p.target) continue;
		const added = (now.rels[p.id] ?? []).filter((r) => !prev?.rels[p.id]?.includes(r));
		const where = added.length ? parseQuery(p.target, ix).def.where : undefined;
		if (!where) continue;
		const off = ix.items(added).filter((x) => !matches(x, where, { ix, thisId: now.id }));
		if (off.length)
			hints.push(
				`"${p.name}" of "${now.title}" is meant for ${p.target}; ${quoted(off)} ${off.length > 1 ? "don't" : "doesn't"} match. Saved anyway.`,
			);
	}
	return hints;
}

/** For an item just marked done: the open items still below it. */
function openBelow(ix: Index, done: Item): string[] {
	const open = ix.items(ix.descendants(done.id)).filter((d) => {
		const s = statusOf(d, ix.schemaOf(d));
		return s && s.group !== "done";
	});
	if (!open.length) return [];
	return [
		`"${done.title}" is marked done, but ${open.length} open item(s) are below it: ${quoted(open.slice(0, 5))}${open.length > 5 ? " …" : ""}.`,
	];
}
