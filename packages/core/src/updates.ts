// A page's updates as one feed: its own and those of everything below it, newest first.

import type { Index } from "./graph";
import type { Item, UpdateEntry } from "./model";
import { parseOrigin } from "./origin";

/** `news`: an agent or somebody else wrote it, not oneself. */
export type FeedEntry = { u: UpdateEntry; from: Item; news: boolean };

/** Written by an agent, not by a person or an import. */
export function byAgent(by: string): boolean {
	return by !== "you" && !["web", "import"].includes(parseOrigin(by).kind);
}

export function updateFeed(ix: Index, id: string): FeedEntry[] {
	const isNews = (by: string) => {
		const { kind, person } = parseOrigin(by);
		return byAgent(by) || (kind === "web" && person?.id !== ix.me);
	};
	return ix
		.items([id, ...ix.descendants(id)])
		.flatMap((from) => from.updates.map((u) => ({ u, from, news: isNews(u.by) })))
		.sort((a, b) => b.u.at - a.u.at);
}

/**
 * What has been read of a page's updates: everything up to `at`, and the updates in `ids` after it
 * (read one by one, while older ones of the same page were still unread).
 */
export type ReadMark = { at: number; ids: string[] };

export const NOT_READ: ReadMark = { at: 0, ids: [] };

function isRead(e: FeedEntry, mark: ReadMark): boolean {
	return e.u.at <= mark.at || mark.ids.includes(e.u.id);
}

/** News not yet read on the page it was written on. */
export function unread(feed: FeedEntry[], markOf: (pageId: string) => ReadMark): FeedEntry[] {
	return feed.filter((e) => e.news && !isRead(e, markOf(e.from.id)));
}

/**
 * A page's mark after `onScreen` was read: when nothing of the page is left unread, everything up to
 * `now` counts as read; otherwise the read ones are added one by one.
 */
export function markRead(
	feed: FeedEntry[],
	pageId: string,
	mark: ReadMark,
	onScreen: Set<string>,
	now: number,
): ReadMark {
	const open = feed.filter((e) => e.from.id === pageId && e.news && !isRead(e, mark));
	if (open.every((e) => onScreen.has(e.u.id))) return { at: Math.max(mark.at, now), ids: [] };
	const ids = new Set(mark.ids);
	for (const e of open) if (onScreen.has(e.u.id)) ids.add(e.u.id);
	return { at: mark.at, ids: [...ids] };
}
