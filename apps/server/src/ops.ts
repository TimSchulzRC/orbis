// What the tools behind the MCP server share: finding items by name, naming them in answers, and
// one call as one step. The tools themselves are functions in ops/, by topic. No type is special in
// code: agents read the schema and work through names. The web app does not use this; it edits its
// replica directly.

import { dateOf } from "@orbis/core/date";
import type { Index } from "@orbis/core/graph";
import { inboxReason } from "@orbis/core/inbox";
import { type Item, isContentKind, META_TYPE, type TypeItem, titleKey } from "@orbis/core/model";
import { isInInbox, isSorted } from "@orbis/core/placement";
import { searchIds } from "@orbis/core/search";
import type { Writer } from "@orbis/core/setup";
import { doneAt, dueOf, statusOf } from "@orbis/core/traits";
import type * as Y from "yjs";
import type { Blobs } from "./blobs";
import { hintsSince, stateBefore } from "./ops/hints";
import { bareRef, progressText, quoted, titleOf } from "./ops/text";
import { storeWriter } from "./setup";
import type { Store } from "./store";

/** A call that can't be carried out, with the reason for the agent. */
export class OpError extends Error {}

/** What an untyped item is, by its place. */
export const placeKind = (i: Item, ix: Index) => (isInInbox(i, ix) ? "inbox" : "note");

export class Ops {
	constructor(
		readonly store: Store,
		readonly blobs: Blobs,
		/** The workspace's file API (…/w/<id>/api/files), for download and upload commands in answers. */
		readonly filesUrl: string,
		/** The account whose access is used. */
		readonly me: string,
	) {}

	get ix(): Index {
		this.store.flush(); // tools always see edits that arrived moments ago
		return this.index();
	}

	/** Without the edits that arrived moments ago. */
	index(): Index {
		return this.store.index().as(this.me);
	}

	/** Changes an item; returns it as it is afterwards. */
	change(id: string, origin: string, fn: (doc: Y.Doc) => void): Item {
		this.store.change(id, origin, fn);
		this.store.flush();
		return this.store.records.get(id)!;
	}

	/** For the functions in core that write. */
	writer(origin: string): Writer {
		return storeWriter(this.store, origin, false);
	}

	/** By id, exact title or unique partial title. Ambiguity throws with candidates instead of guessing. */
	resolve(ref: string): Item {
		const ix = this.ix;
		const r = bareRef(ref);
		const direct = ix.get(r);
		if (direct) return direct;
		const pool = ix.live.filter((i) => i.type !== META_TYPE);
		const key = titleKey(r);
		const exact = pool.filter(
			(i) => titleKey(i.title) === key || titleKey(i.file?.name ?? "") === key,
		);
		if (exact.length === 1) return exact[0]!;
		const candidates = (items: Item[]) =>
			items.map((i) => `- ${this.label(i)} (id ${i.id})`).join("\n");
		if (exact.length > 1)
			throw new OpError(`Several items are titled "${r}". Use an id:\n${candidates(exact)}`);
		const contains = pool.filter((i) => titleKey(i.title).includes(key));
		if (contains.length === 1) return contains[0]!;
		const sugg = (
			contains.length ? contains : ix.items(searchIds(this.store.searchIndex, r, 8))
		).slice(0, 8);
		if (!sugg.length) throw new OpError(`Nothing matches "${r}".`);
		throw new OpError(
			`${contains.length ? `"${r}" matches several items` : `No item is titled "${r}"`}. Use one of these ids:\n` +
				candidates(sugg),
		);
	}

	/** An item by id also when it is in the trash (its history and activity stay readable); else as resolve(). */
	resolveAny(ref: string): Item {
		const byId = this.store.records.get(bareRef(ref));
		return byId && isContentKind(byId.kind) ? byId : this.resolve(ref);
	}

	/** Refuses types: they change only through update_type and are deleted only in the app. */
	target(ref: string, action: string): Item {
		const item = this.resolve(ref);
		if (item.type === META_TYPE)
			throw new OpError(
				action === "delete"
					? `"${item.title}" is a type. Types are not deleted with delete: call update_type with delete_preview to see what it would affect; deleting is confirmed in the app (type page › … › Delete type), where values stay as free properties.`
					: `"${item.title}" is a type. Change types with update_type, not with ${action}.`,
			);
		return item;
	}

	resolveType(ref: string): TypeItem {
		const ix = this.ix;
		const t = ix.types.get(ref) ?? ix.types.get(ix.typeByName(ref) ?? "");
		if (!t)
			throw new OpError(
				`Unknown type "${ref}". Types: ${[...ix.types.values()].map((x) => x.schema.name).join(", ") || "none"}. Use schema, or define_type.`,
			);
		return t;
	}

	/**
	 * Product decision: in the inbox agents only suggest, the user accepts with one click. An entry
	 * already sorted (with a type, a place or a pin) is theirs to change like any other. It counts for
	 * everybody's inbox, not only the user's.
	 */
	guardInbox(item: Item, what: string) {
		const ix = this.store.index();
		if (isInInbox(item, ix) && !isSorted(item, ix))
			throw new OpError(
				`"${item.title}" is in the inbox. Agents don't sort the inbox themselves (${what}); use suggest to propose a type and place – the user accepts with one click.`,
			);
	}

	label(i: Item) {
		const ix = this.index();
		const kind = i.kind === "file" ? "file" : (ix.typeName(i.type) ?? placeKind(i, ix));
		return `${titleOf(i)} [${kind}]`;
	}

	/** Tool answer format: Title [id] · Type · Status (group) · due … · Path › Home · ⚠ blocked by "X" */
	line(i: Item, base?: string): string {
		const ix = this.index();
		const schema = ix.schemaOf(i);
		const parts = [`${titleOf(i)} [${i.id}]`];
		const tn = ix.typeName(i.type);
		parts.push(
			i.kind === "file" ? `file ${i.file?.filetype ?? ""}`.trim() : (tn ?? placeKind(i, ix)),
		);
		if (i.pinned) parts.push("pinned");
		// an entry kept in the inbox with a type or a place, or put there by somebody
		const reason = inboxReason(i, ix);
		if ((reason || tn || ix.parentOf(i.id)) && isInInbox(i, ix)) {
			const by = reason && (reason.agent ?? reason.person?.name);
			parts.push(by ? `in inbox, ${reason.why} by ${by}` : "in inbox");
		}
		const st = statusOf(i, schema);
		if (st) parts.push(`${st.option.name} (${st.group})`);
		const due = dueOf(i, schema);
		if (due && st?.group !== "done") parts.push(`due ${due}`);
		const done = doneAt(i, schema);
		if (done) parts.push(`done ${dateOf(done)}`);
		const pr = ix.progressOf(i);
		if (pr?.total) parts.push(progressText(pr));
		const path = base ? ix.relPath(base, i.id) : ix.ancestors(i.id);
		if (path?.length) parts.push(ix.pathText(path));
		const b = ix.blockers(i);
		if (b.by.length) parts.push(`⚠ blocked by ${quoted(b.by)}`);
		if (b.waiting) parts.push(`⚠ waiting for "${b.waiting}"`);
		return parts.join(" · ");
	}

	lines(items: Item[], base?: string): string {
		return items.map((i) => `- ${this.line(i, base)}`).join("\n");
	}

	/** A writing call: all or nothing, one step for undo, its answer with hints and the step. */
	call(origin: string, fn: () => string): string {
		return this.store.step(origin, (step) => {
			const before = stateBefore(this.store);
			let out = this.store.atomic(fn);
			const hints = hintsSince(this.store, before);
			if (hints.length) out += `\n\nHints:\n${hints.map((h) => `- ${h}`).join("\n")}`;
			return this.store.steps.docs(step).length
				? `${out}\n(step ${step} – undo it with the undo tool)`
				: out;
		});
	}
}
