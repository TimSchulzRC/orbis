// The inbox is where the user works, and everyone has their own. By itself, what belongs nowhere yet
// lands in the inbox of who made it (liesInInbox in query.ts). An entry made in the inbox, or sorted
// while it lies there, is kept (`since` in its mark): with whatever type or place it gets, until it is
// checked off ("Done"), pinned or its status is done. So is one that somebody assigns to a person, in
// that person's inbox (`by`). Checked off without a type and a place, a note stays out although it is
// loose (`since` 0) and is found under "Notes". Naming or answering somebody puts it into theirs too
// (`said`), whatever else it is to them. "Back tomorrow" (`later`) wins over all of it.

import type { Index, KnownPerson } from "./graph";
import { mentionedIn } from "./mentions";
import type { InboxMark, Item } from "./model";
import { authorOf } from "./people";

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

/** What somebody said to `me` in it, as long as it is there to read. */
export function saidTo(item: Item, me: string | undefined): InboxMark["said"] {
	const said = me ? item.inboxes?.[me]?.said : undefined;
	if (!said) return undefined;
	const there = said.comment
		? item.comments?.[said.comment]?.text
		: mentionedIn(item.body).includes(me!);
	return there ? said : undefined;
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

/** Since when an entry lies in the inbox: kept there or spoken to since, else since it was made. */
export function inboxSince(item: Item, me: string | undefined): number {
	return Math.max(saidTo(item, me)?.at ?? 0, inboxMark(item, me).since || item.created);
}

/** Why an entry is in one's own inbox when somebody else put it there: the latest reason. */
export interface InboxReason {
	why: "assigned" | "mentioned" | "answered";
	person?: KnownPerson;
	/** Not they but their agent. */
	agent?: string;
	/** What they said (Markdown), when in a comment. */
	comment?: { id: string; text: string };
}

export function inboxReason(item: Item, ix: Index): InboxReason | undefined {
	const { me } = ix;
	const { since = 0 } = inboxMark(item, me);
	const by = assignerOf(item, ix);
	const said = saidTo(item, me);
	if (said && (!by || said.at >= since)) {
		const id = said.comment;
		const text = id && item.comments![id]!.text;
		return {
			why: !text || mentionedIn(text).includes(me!) ? "mentioned" : "answered",
			...authorOf(ix, said.by),
			comment: id && text ? { id, text } : undefined,
		};
	}
	const person = by && ix.peopleIn([by])[0];
	return person ? { why: "assigned", person } : undefined;
}

/** When "Back tomorrow" brings an entry back: start of the next local day. */
export function tomorrow(now = new Date()): number {
	return new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1).getTime();
}
