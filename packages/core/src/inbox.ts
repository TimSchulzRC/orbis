// The inbox is where the user works. By itself, what belongs nowhere yet lands there (isLoose in
// query.ts). An entry made in the inbox, or sorted while it lies there, is kept (meta.inbox): with
// whatever type or place it gets, until it is checked off ("Done"), pinned or its status is done.
// Checked off without a type and a place, a note stays out although it is loose (meta.inbox 0) and
// is found under "Notes". "Later" is the entry's own state and wins over both ("Back tomorrow").

import type { Item } from "./model";

/** Out of the inbox until tomorrow ("Back tomorrow"). */
export function setAside(item: Item, now = Date.now()): boolean {
	return (item.later ?? 0) > now;
}

/** Since when an entry lies in the inbox: kept there since, else since it was made. */
export function inboxSince(item: Item): number {
	return item.inbox || item.created;
}

/** When "Back tomorrow" brings an entry back: start of the next local day. */
export function tomorrow(now = new Date()): number {
	return new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1).getTime();
}
