// Comments about an entry, for agents: the conversations as `get` lists them, and writing in them.

import { addComment, closeThread, deleteComment, passageOf, threadsOf } from "@orbis/core/comments";
import { mentionedIn, withMentions } from "@orbis/core/mentions";
import type { CommentRecord, Item } from "@orbis/core/model";
import { originText, parseOrigin } from "@orbis/core/origin";
import { peopleText } from "@orbis/core/people";
import { OpError, type Ops } from "../ops";
import type { CommentInput } from "../schemas";
import { minute, onlyPlace } from "./text";

/** Conversations in one answer; the rest with comments_offset. */
const THREADS = 15;

/** The open conversations first, then the closed ones, each newest first. */
export function commentInfo(i: Item, offset = 0) {
	const all = threadsOf(i).sort((a, b) => Number(!!a.closed) - Number(!!b.closed));
	const said = ({ at, by, text }: CommentRecord) =>
		text ? { at: minute(at), by: originText(by), text } : { deleted: true };
	const end = Math.min(all.length, offset + THREADS);
	return {
		comments: all.length
			? all.slice(offset, end).map(({ id, first, answers, closed }) => ({
					id,
					...said(first),
					about: first.passage?.words,
					closed: closed ? minute(closed) : undefined,
					answers: answers.length ? answers.map((a) => ({ id: a.id, ...said(a) })) : undefined,
				}))
			: undefined,
		comments_range:
			offset || end < all.length
				? `${offset + 1}–${end} of ${all.length}${end < all.length ? ` – more with comments_offset: ${end}` : ""}`
				: undefined,
	};
}

/** Writes, answers, closes, opens or deletes a comment. Returns the entry and what happened. */
export function comment(
	ops: Ops,
	{ ref, text, about, answer_to, closed, delete: gone }: CommentInput,
	origin: string,
): { item: Item; said: string } {
	const item = ops.target(ref, "comment");
	const first = answer_to && threadOf(item, answer_to);
	const done: string[] = [];
	if (gone) {
		if (text || about || answer_to || closed !== undefined)
			throw new OpError("delete goes alone, without text, about, answer_to or closed.");
		const c = item.comments?.[gone] ?? unknownComment(item, gone);
		if (parseOrigin(c.by).person?.id !== parseOrigin(origin).person?.id)
			throw new OpError(
				`That comment is by ${originText(c.by)}. Only the user's own comments and yours can be deleted; close the conversation instead.`,
			);
		const now = ops.change(item.id, origin, (doc) => deleteComment(doc, gone));
		return { item: now, said: "Comment deleted" };
	}
	if (closed !== undefined && !first)
		throw new OpError("closed needs answer_to: the id of the conversation.");
	if (!text?.trim() && closed === undefined) throw new OpError("The comment has no text.");
	if (about && first) throw new OpError("An answer is about what the first comment is about.");
	const at = about ? onlyPlace(item.body, about, "about") : 0;
	const body = withMentions(text?.trim() ?? "", ops.index().members());
	const now = ops.change(item.id, origin, (doc) => {
		if (body) {
			const passage = about ? passageOf(doc.getText("body"), at, at + about.length) : undefined;
			const id = addComment(doc, { by: origin, text: body, to: first, passage });
			const names = peopleText(ops.index(), mentionedIn(body));
			done.push(`${first ? "Answered" : "Commented"} [${id}]${names && `, for ${names}`}`);
		}
		if (first && closed !== undefined) {
			closeThread(doc, first, closed);
			done.push(closed ? "Conversation closed" : "Conversation open again");
		}
	});
	return { item: now, said: done.join(". ") };
}

/** The conversation that a comment belongs to; its first one may be gone. */
const threadOf = (item: Item, id: string): string =>
	threadsOf(item).find((t) => t.id === id || t.answers.some((a) => a.id === id))?.id ??
	unknownComment(item, id);

function unknownComment(item: Item, id: string): never {
	throw new OpError(`"${item.title}" has no comment "${id}". get lists its comments with ids.`);
}
