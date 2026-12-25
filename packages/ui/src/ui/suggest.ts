import type { Item } from "@orbis/core/model";
import { type PlaceReason, placeSuggestions as suggest } from "@orbis/core/suggest";
import type { Repo } from "@orbis/sync";
import { repo as current } from "../repo";

/** Why the picker suggests an entry ("picker.reason.*"). */
export type PickReason = PlaceReason | "target" | "recent";

export function placeSuggestions(item: Item, repo: Repo = current) {
	return suggest(item, repo.index(), (words, limit) => repo.search(words, limit));
}
