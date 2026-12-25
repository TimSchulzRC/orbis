// Where an entry may belong: what the pickers offer first, in the web app and on the phone.

import type { Index } from "./graph";
import type { Item } from "./model";
import { canPlaceIn } from "./placement";

export type PlaceReason = "agent" | "mentioned" | "parent" | "similar";

const LIMIT = 8;
const SIMILAR = 2;

/**
 * An agent's suggestion, then what the entry mentions, where that lies, and pages with entries
 * below that the search finds by the words of the title.
 */
export function placeSuggestions(
	item: Item,
	ix: Index,
	search: (words: string, limit: number) => Item[],
): { id: string; reason: PlaceReason }[] {
	const out: { id: string; reason: PlaceReason }[] = [];
	const add = (id: string | undefined, reason: PlaceReason) => {
		const target = ix.get(id);
		if (target && !out.some((o) => o.id === target.id) && canPlaceIn(item, target, ix))
			out.push({ id: target.id, reason });
	};
	for (const p of item.suggestion?.parents ?? []) add(p, "agent");
	const mentioned = [...ix.textLinks(item).map((l) => l.to), ...item.refs];
	for (const m of mentioned) add(m, "mentioned");
	for (const m of mentioned) for (const p of ix.parentsOf(m)) add(p, "parent");
	const words = item.title
		.split(/\s+/)
		.filter((w) => w.length > 3)
		.slice(0, 6)
		.join(" ");
	if (words)
		for (const hit of search(words, 20))
			if (
				hit.kind === "note" &&
				ix.childrenOf(hit.id).length > 0 &&
				out.filter((o) => o.reason === "similar").length < SIMILAR
			)
				add(hit.id, "similar");
	return out.slice(0, LIMIT);
}
