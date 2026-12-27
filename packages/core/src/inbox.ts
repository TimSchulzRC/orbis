// The inbox is where the user works, and everyone has their own. By itself, what belongs nowhere yet
// lands in the inbox of who made it (liesInInbox in query.ts). An entry made in the inbox, or sorted
// while it lies there, is kept (`since` in its mark): with whatever type or place it gets, until it is
// checked off ("Done"), pinned or its status is done. So is one that somebody assigns to a person, in
// that person's inbox (`by`). Checked off without a type and a place, a note stays out although it is
// loose (`since` 0) and is found under "Notes". "Back tomorrow" (`later`) wins over all of it.

import type { Index, KnownPerson } from "./graph";
import type { InboxMark, Item } from "./model";

/** What the entry is to the inbox of `me`; without one (a workspace on this device alone) to the only one. */
export function inboxMark(item: Item, me: string | undefined): InboxMark {
	const own = me && item.inboxes?.[me];
	// "Back tomorrow" alone does not say whether it is kept: what counts for everybody does
	return own
		? { ...own, since: own.since ?? item.inbox }
		: { since: item.inbox, later: item.later };
}

/** Out of the inbox until tomorrow ("Back tomorrow"). */
export function setAside(item: Item, me: string | undefined, now = Date.now()): boolean {
	return (inboxMark(item, me).later ?? 0) > now;
}

/** Since when an entry lies in the inbox: kept there since, else since it was made. */
export function inboxSince(item: Item, me: string | undefined): number {
	return inboxMark(item, me).since || item.created;
}

/**
 * The account that put it into the inbox of `me` by assigning it, as long as a property still names
 * them: the property may be gone, or have changed on another device at the same time.
 */
export function assignerOf(item: Item, ix: Index, me = ix.me): string | undefined {
	const { by } = inboxMark(item, me);
	if (!by) return undefined;
	const people = ix.schemaOf(item)?.properties.filter((p) => p.kind === "person") ?? [];
	const named = people.some((p) => ix.peopleIn(item.props[p.id]).some((x) => x.id === me));
	return named ? by : undefined;
}

/** Who that is for one's own inbox. */
export function assignedBy(item: Item, ix: Index): KnownPerson | undefined {
	const by = assignerOf(item, ix);
	return by ? ix.peopleIn([by])[0] : undefined;
}

/** When "Back tomorrow" brings an entry back: start of the next local day. */
export function tomorrow(now = new Date()): number {
	return new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1).getTime();
}
