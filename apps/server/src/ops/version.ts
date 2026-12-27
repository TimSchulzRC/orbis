// Protection against lost updates: an item's version, and the check of the one an agent read.

import { createHash } from "node:crypto";
import type { Item } from "@orbis/core/model";
import { originText } from "@orbis/core/origin";
import { blocksAsText } from "@orbis/core/query-blocks";
import { OpError, type Ops } from "../ops";
import type { UpdateInput } from "../schemas";
import { changeTexts } from "./activity";
import { cut, minute } from "./text";

/** Objects with sorted keys, so the same content always serializes the same way. */
const canonical = (x: unknown): unknown =>
	Array.isArray(x)
		? x.map(canonical)
		: x && typeof x === "object"
			? Object.fromEntries(
					Object.entries(x)
						.sort(([a], [b]) => (a < b ? -1 : 1))
						.map(([k, v]) => [k, canonical(v)]),
				)
			: x;

/**
 * Version of what `update` can overwrite: title, type, body, rules for agents, properties, relations,
 * tags, refs. Places, pins, dated updates and timestamps are left out, so moving an item does not
 * make a read copy stale.
 */
export function versionOf(i: Item): string {
	const content = [i.title, i.type, i.body, i.rules, i.props, i.rels, i.extra, i.tags, i.refs];
	return createHash("sha256")
		.update(JSON.stringify(canonical(content)))
		.digest("hex")
		.slice(0, 12);
}

/** The answer of a writing tool: one line per entry, with its version (base_version for the next update). */
export function written(ops: Ops, items: Item[]): string {
	return items.map((i) => `- ${ops.line(i)} · version ${versionOf(i)}`).join("\n");
}

/**
 * Replacing the whole body needs the version the agent read (base_version). Given with any other
 * change, base_version is checked as well. A stale one is rejected with who changed the item, when,
 * and – for a body – the lines that differ.
 */
export function checkVersion(ops: Ops, item: Item, input: UpdateInput) {
	const base = input.base_version?.trim();
	const replaces = input.body !== undefined && (input.body_mode ?? "replace") === "replace";
	if (!base) {
		if (replaces)
			throw new OpError(
				`Replacing the whole body of "${item.title}" needs base_version, so no one else's edit is lost. Read the item first (get shows its version) and pass it as base_version, or change only a part: old_text/new_text, or body with body_mode "append" or "prepend".`,
			);
		return;
	}
	const now = versionOf(item);
	if (base === now) return;
	const parts = [
		`"${item.title}" [${item.id}] changed since you read it (base_version ${base}, now ${now}).`,
	];
	const events = ops.store.events.list({ doc: item.id, limit: 3 }).map((e) => {
		const what = e.changes.length ? `: ${changeTexts(ops, e).join(", ")}` : ` (${e.kind})`;
		return `- ${minute(e.ts)} by ${originText(e.origin)}${what}`;
	});
	if (events.length) parts.push(`Last changes:\n${events.join("\n")}`);
	if (replaces) parts.push(...linesThatDiffer(ops, item, input.body!));
	parts.push(
		`Get it again, merge your change into what is there now, and pass the new version as base_version – or change only your part with old_text/new_text or body_mode "append".`,
	);
	throw new OpError(parts.join("\n"));
}

function linesThatDiffer(ops: Ops, item: Item, body: string): string[] {
	const lines = (s: string) =>
		s
			.split("\n")
			.map((l) => l.trim())
			.filter(Boolean);
	const excerpt = (head: string, xs: string[]) => {
		if (!xs.length) return [];
		const first = xs.slice(0, 6).map((l) => `  ${cut(l, 160)}`);
		if (xs.length > 6) first.push(`  … ${xs.length - 6} more line(s)`);
		return [`${head}:\n${first.join("\n")}`];
	};
	const current = lines(blocksAsText(item.body, ops.store.lang(), ops.store.index()));
	const yours = lines(body);
	return [
		...excerpt(
			"Only in the current body (your replace would drop it)",
			current.filter((l) => !yours.includes(l)),
		),
		...excerpt(
			"Only in your body",
			yours.filter((l) => !current.includes(l)),
		),
	];
}
