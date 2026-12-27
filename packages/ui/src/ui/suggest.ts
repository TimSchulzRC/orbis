import type { Item } from "@orbis/core/model";
import { type PlaceReason, placeSuggestions as suggest } from "@orbis/core/suggest";
import type { Repo } from "@orbis/sync";

/** Why the picker suggests an entry ("picker.reason.*"). */
export type PickReason = PlaceReason | "target";

export function placeSuggestions(item: Item, repo: Repo) {
	return suggest(item, repo.index(), (words, limit) => repo.search(words, limit));
}
