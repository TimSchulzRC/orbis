import type { Item } from "@orbis/core/model";
import type { Repo } from "@orbis/sync";

/**
 * Entries of several workspaces for a search field: `count` hits for the query, or without one the
 * `recent` last changed. `n` says which workspace.
 */
export function findIn(
	repos: Repo[],
	query: string,
	count: number,
	recent = count,
): { item: Item; n: number }[] {
	const lists = repos.map((repo, n) =>
		(query ? repo.search(query, count) : repo.live()).map((item) => ({ item, n })),
	);
	if (!query)
		return lists
			.flat()
			.sort((a, b) => b.item.updated - a.item.updated)
			.slice(0, recent);
	// each list is ranked by its own search: one of each in turn
	return Array.from({ length: count }, (_, i) => lists.map((list) => list[i]))
		.flat()
		.filter((x) => !!x)
		.slice(0, count);
}
