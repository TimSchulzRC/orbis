// What people and agents say about an entry, beside its text. Comments lie in the entry's document, so
// they are there offline and merge like the rest, but they are no change of the entry itself. One can
// be about a passage of the text; others answer it, and the conversation can be closed.

import type * as Y from "yjs";
import { mentionedIn, mentionsIn } from "./mentions";
import {
	type CommentRecord,
	type Item,
	newId,
	type Passage,
	readComments,
	type Said,
} from "./model";
import { parseOrigin } from "./origin";
import { findPlace, placeIn } from "./text-place";

export interface Comment extends CommentRecord {
	id: string;
}

/** A comment and what was answered. */
export interface Thread {
	/** The id of the first comment: what an answer names in `to`. */
	id: string;
	/** Without a text once deleted. */
	first: CommentRecord;
	answers: Comment[];
	/** Since when, unless somebody answered after that. */
	closed?: number;
}

const commentsOf = (doc: Y.Doc) => doc.getMap<CommentRecord>("comments");
const closedIn = (doc: Y.Doc) => doc.getMap<number>("closed");

/** The conversations about an entry, the newest first. */
export function threadsOf(item: Pick<Item, "comments" | "closed">): Thread[] {
	const comments = new Map(Object.entries(item.comments ?? {}));
	const threads = new Map<string, Comment[]>();
	for (const [id, c] of comments) {
		const list = threads.get(c.to ?? id) ?? [];
		threads.set(c.to ?? id, [...list, { ...c, id }]);
	}
	return [...threads]
		.map(([id, list]) => {
			const answers = list.filter((c) => c.to).sort((a, b) => a.at - b.at);
			// deleted on another device while it was answered here
			const gone = { at: answers[0]?.at ?? 0, by: "", text: "" };
			const at = item.closed?.[id];
			const closed = at && at >= (answers.at(-1)?.at ?? 0) ? at : undefined;
			return { id, first: comments.get(id) ?? gone, answers, closed };
		})
		.sort((a, b) => b.first.at - a.first.at);
}

export interface NewComment {
	/** Who writes it (see origin.ts). */
	by: string;
	text: string;
	/** The conversation it answers. */
	to?: string;
	passage?: Passage;
}

/**
 * Writes a comment; an answer opens a closed conversation again. Whom it names and whoever took part
 * in the conversation finds the entry in their inbox. Returns its id.
 */
export function addComment(doc: Y.Doc, { by, text, to, passage }: NewComment, at = Date.now()) {
	const id = newId();
	const all = Object.entries(readComments(doc));
	const part = to ? all.filter(([x, c]) => x === to || c.to === to) : [];
	commentsOf(doc).set(id, { at, by, text, ...(to && { to }), ...(passage && { passage }) });
	if (to) closedIn(doc).delete(to);
	const heard = part.flatMap(([, c]) => parseOrigin(c.by).person?.id || []);
	for (const person of new Set([...mentionedIn(text), ...heard])) tell(doc, person, by, at, id);
	return id;
}

/** `id`: the first comment. */
export function closeThread(doc: Y.Doc, id: string, closed: boolean, now = Date.now()) {
	if (!closed) return closedIn(doc).delete(id);
	// not before an answer that is here already, whatever the clock where it was written
	const answers = Object.values(readComments(doc)).filter((c) => c.to === id);
	closedIn(doc).set(id, Math.max(now, ...answers.map((c) => c.at)));
}

/**
 * Deletes a comment. An answered one only loses its text: the answers keep what they are about.
 * Returns the comments as they were, for putBackComments.
 */
export function deleteComment(doc: Y.Doc, id: string): Record<string, CommentRecord> {
	const comments = commentsOf(doc);
	const all = new Map(Object.entries(readComments(doc)));
	const comment = all.get(id);
	if (!comment) return {};
	const answers = [...all].filter(([x]) => x !== id).map(([, c]) => c.to);
	const was = { [id]: comment };
	if (answers.includes(id)) comments.set(id, { ...comment, text: "" });
	else comments.delete(id);
	const first = comment.to && all.get(comment.to);
	if (comment.to && first && !first.text && !answers.includes(comment.to)) {
		was[comment.to] = first;
		comments.delete(comment.to);
	}
	return was;
}

export function putBackComments(doc: Y.Doc, was: Record<string, CommentRecord>) {
	for (const [id, comment] of Object.entries(was)) commentsOf(doc).set(id, comment);
}

/**
 * Puts the entry into the inbox of `person`, whom `by` named or answered: in a comment, or without one
 * in the text. Nobody tells themselves something, but one's own agent does.
 */
export function tell(doc: Y.Doc, person: string, by: string, at = Date.now(), comment?: string) {
	const writer = parseOrigin(by);
	if (writer.kind !== "agent" && writer.person?.id === person) return;
	const said: Said = { at, by, to: person, ...(comment && { comment }) };
	doc.getMap<Said>("said").set(`${person} ${comment ?? ""}`, said);
}

/** Tells whom the entry's text names more often `now` than before. */
export function tellNamed(doc: Y.Doc, before: string, now: string, by: string) {
	const was = mentionsIn(before);
	const is = mentionsIn(now);
	const times = (list: string[], person: string) => list.filter((x) => x === person).length;
	for (const person of new Set(is))
		if (times(is, person) > times(was, person)) tell(doc, person, by);
}

/** A passage longer than twice this is quoted by its beginning and its end, each this long. */
const QUOTE = 1000;
const GAP = "\n…\n";

function quote(words: string): string {
	if (words.length <= 2 * QUOTE) return words;
	// never between the two halves of an emoji
	const head = words.slice(0, QUOTE).replace(/[\ud800-\udbff]$/, "");
	return head + GAP + words.slice(-QUOTE).replace(/^[\udc00-\udfff]/, "");
}

/** The one place in the text that such a quote is from. */
function findQuote(all: string, words: string): { from: number; to: number } | undefined {
	const only = (part: string, after = 0) => {
		const at = part ? all.indexOf(part, after) : -1;
		return at < 0 || all.includes(part, at + 1) ? undefined : { from: at, to: at + part.length };
	};
	if (words.length <= 2 * QUOTE) return only(words);
	const gap = words.indexOf(GAP, QUOTE - 1);
	const head = only(words.slice(0, gap));
	const tail = head && only(words.slice(gap + GAP.length), head.to);
	return tail && { from: head.from, to: tail.to };
}

/** The passage from `from` to `to`. What is typed at its edges is not part of it. */
export function passageOf(text: Y.Text, from: number, to: number): Passage {
	return {
		words: quote(text.toString().slice(from, to)),
		from: placeIn(text, from),
		to: placeIn(text, to, true),
	};
}

/** Where a passage is now: undefined once its words are gone. */
export function findPassage(text: Y.Text, p: Passage): { from: number; to: number } | undefined {
	const from = p.from && findPlace(text, p.from);
	const to = p.to && findPlace(text, p.to);
	const there = typeof from === "number" && typeof to === "number" && from < to;
	if (there && to - from >= p.words.length) return { from, to };
	const all = text.toString();
	const left = there ? all.slice(from, to) : "";
	const cut = p.words.startsWith(left) || p.words.endsWith(left);
	// moved, written anew with the text around it (a piece may be left), or copied to another
	// document: its words
	return (cut && findQuote(all, p.words)) || (there ? { from, to } : undefined);
}
