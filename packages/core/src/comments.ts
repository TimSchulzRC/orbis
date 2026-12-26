// What people and agents say about an entry, beside its text. Comments lie in the entry's document, so
// they are there offline and merge like the rest, but they are no change of the entry itself. One can
// be about a passage of the text; others answer it, and the conversation can be closed.

import type * as Y from "yjs";
import { mentionedIn } from "./mentions";
import {
	type CommentRecord,
	type InboxMark,
	type Item,
	metaMap,
	newId,
	type Passage,
	setInboxMark,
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
}

const commentsOf = (doc: Y.Doc) => doc.getMap<CommentRecord>("comments");

/** The conversations about an entry, the newest first. */
export function threadsOf(item: Pick<Item, "comments">): Thread[] {
	const threads = new Map<string, Comment[]>();
	for (const [id, c] of Object.entries(item.comments ?? {})) {
		const list = threads.get(c.to ?? id) ?? [];
		threads.set(c.to ?? id, [...list, { ...c, id }]);
	}
	return [...threads]
		.map(([id, list]) => {
			const answers = list.filter((c) => c.to).sort((a, b) => a.at - b.at);
			// deleted on another device while it was answered here
			const gone = { at: answers[0]?.at ?? 0, by: "", text: "" };
			return { id, first: item.comments?.[id] ?? gone, answers };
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
	const comments = commentsOf(doc);
	const id = newId();
	const part = to ? [...comments.entries()].filter(([x, c]) => x === to || c.to === to) : [];
	comments.set(id, { at, by, text, ...(to && { to }), ...(passage && { passage }) });
	if (to) closeThread(doc, to, false);
	const heard = part.flatMap(([, c]) => parseOrigin(c.by).person?.id || []);
	for (const person of new Set([...mentionedIn(text), ...heard])) tell(doc, person, by, at, id);
	return id;
}

export function closeThread(doc: Y.Doc, id: string, closed: boolean, at = Date.now()) {
	const comments = commentsOf(doc);
	const first = comments.get(id);
	if (!first || !!first.closed === closed) return;
	const { closed: _was, ...open } = first;
	comments.set(id, closed ? { ...open, closed: at } : open);
}

/**
 * Deletes a comment. An answered one only loses its text: the answers keep what they are about.
 * Returns the comments as they were, for putBackComments.
 */
export function deleteComment(doc: Y.Doc, id: string): Record<string, CommentRecord> {
	const comments = commentsOf(doc);
	const comment = comments.get(id);
	if (!comment) return {};
	const answered = (first: string) => [...comments.values()].some((c) => c.to === first);
	const was = { [id]: comment };
	if (answered(id)) comments.set(id, { ...comment, text: "" });
	else comments.delete(id);
	const first = comment.to && comments.get(comment.to);
	if (comment.to && first && !first.text && !answered(comment.to)) {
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
	const everybodys = metaMap(doc).get("inbox") as number | undefined;
	const mark = doc.getMap<InboxMark>("inboxes").get(person) ?? { since: everybodys };
	const said = { at, by, ...(comment && { comment }) };
	// one put off comes back with it
	setInboxMark(doc, person, { ...mark, later: undefined, said });
}

/** Tells whom the entry's text names `now` and did not before. */
export function tellNamed(doc: Y.Doc, before: string, now: string, by: string) {
	const was = mentionedIn(before);
	for (const person of mentionedIn(now)) if (!was.includes(person)) tell(doc, person, by);
}

/** The passage from `from` to `to`. What is typed at its edges is not part of it. */
export function passageOf(text: Y.Text, from: number, to: number): Passage {
	return {
		words: text.toString().slice(from, to),
		from: placeIn(text, from),
		to: placeIn(text, to, true),
	};
}

/** Where a passage is now: undefined once its words are gone. */
export function findPassage(text: Y.Text, p: Passage): { from: number; to: number } | undefined {
	if (!p.from || !p.to) {
		// copied to another document: its words
		const from = p.words ? text.toString().indexOf(p.words) : -1;
		return from < 0 ? undefined : { from, to: from + p.words.length };
	}
	const from = findPlace(text, p.from);
	const to = findPlace(text, p.to);
	return from !== undefined && to !== undefined && from < to ? { from, to } : undefined;
}
