// The conversations about a page, in its side panel: a field for a new one, the open ones, the closed
// ones on request.

import { type Comment, type Thread, threadsOf } from "@orbis/core/comments";
import { fmtDateTime, fmtRelative } from "@orbis/core/i18n";
import type { CommentRecord, Item, Passage } from "@orbis/core/model";
import { authorOf } from "@orbis/core/people";
import { Bot, Check, RotateCcw, Trash2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useDraft, useIndex, useRepo } from "../hooks";
import { useT } from "../i18n";
import { cn } from "../lib/utils";
import { type CommentDraft, CommentField, Quote } from "./CommentField";
import { notify } from "./feedback";
import { Markdown } from "./Markdown";
import { PersonAvatar } from "./PersonAvatar";
import { Button, IconButton, REVEAL } from "./primitives";
import { KEYS } from "./storage";
import { authorLabel } from "./UpdateList";

export const NO_COMMENT: CommentDraft = { text: "" };

export function CommentComposer({
	item,
	draft,
	onDraft,
	autoFocus,
	onPosted,
}: {
	item: Item;
	draft: CommentDraft;
	onDraft: (d: CommentDraft) => void;
	autoFocus: boolean;
	onPosted: () => void;
}) {
	const repo = useRepo();
	const { t } = useT();
	return (
		<CommentField
			autoFocus={autoFocus}
			draft={draft}
			entry={item.id}
			label={t("comments.writeOn", { title: item.title || t("untitled") })}
			onDraft={onDraft}
			onPost={() => {
				repo.addComment(item.id, { ...draft, text: draft.text.trim() });
				onDraft(NO_COMMENT);
				onPosted();
			}}
			placeholder={t("comments.placeholder")}
			post={t("comments.post")}
		/>
	);
}

/** A comment whose conversation to show; `beside`: the text beside it keeps the focus. */
export interface Focus {
	id: string;
	beside?: boolean;
}

/** How long a conversation stands out that does not get the focus. */
const LIT_MS = 1500;

/** `focus`: a comment whose conversation to show. `onPassage`: somebody goes to a passage in the text. */
export function CommentList({
	item,
	focus,
	onPassage,
}: {
	item: Item;
	focus?: Focus;
	onPassage: (p: Passage) => void;
}) {
	const { t } = useT();
	const threads = threadsOf(item);
	const open = threads.filter((x) => !x.closed);
	const closed = threads.filter((x) => x.closed);
	const [all, setAll] = useState(false);
	const list = useRef<HTMLUListElement>(null);
	const wanted = focus && (item.comments?.[focus.id]?.to ?? focus.id);
	const inClosed = closed.some((x) => x.id === wanted);
	const [lit, setLit] = useState<string>();
	// biome-ignore lint/correctness/useExhaustiveDependencies: `focus` is a new object each time somebody asks for it
	useEffect(() => {
		if (!wanted) return;
		if (inClosed) setAll(true);
		// after the closed ones are there, too
		requestAnimationFrame(() => {
			const talk = list.current?.querySelector<HTMLElement>(`[data-talk="${CSS.escape(wanted)}"]`);
			if (!focus.beside) return talk?.focus();
			talk?.scrollIntoView({ block: "nearest" });
			setLit(wanted);
		});
		const off = setTimeout(() => setLit(undefined), LIT_MS);
		return () => clearTimeout(off);
	}, [focus]);
	return (
		<>
			{!open.length && <p className="pt-1 text-sm text-muted-foreground">{t("comments.empty")}</p>}
			<ul className="space-y-3" ref={list}>
				{[...open, ...(all ? closed : [])].map((thread) => (
					<Talk
						item={item}
						key={thread.id}
						lit={thread.id === lit}
						onPassage={onPassage}
						thread={thread}
					/>
				))}
			</ul>
			{closed.length > 0 && (
				<Button
					aria-expanded={all}
					className="tap-y mt-4 text-[13px] text-muted-foreground hover:text-fg"
					onClick={() => setAll(!all)}
					variant="plain"
				>
					{t(all ? "comments.hideClosed" : "comments.showClosed", { count: closed.length })}
				</Button>
			)}
		</>
	);
}

/** One conversation. */
function Talk({
	item,
	thread,
	lit,
	onPassage,
}: {
	item: Item;
	thread: Thread;
	lit: boolean;
	onPassage: (p: Passage) => void;
}) {
	const repo = useRepo();
	const { t } = useT();
	const { id, first, answers, closed } = thread;
	const [draft, setDraft] = useDraft(KEYS.commentDraft(id), NO_COMMENT);
	const [answering, setAnswering] = useState(!!draft.text);
	const { passage } = first;
	return (
		<li
			className={cn(
				"group rounded-[10px] border border-line px-3 py-2.5 outline-none transition-[background-color,box-shadow] duration-700 focus:bg-hover focus:shadow-[0_0_0_3px_var(--hover)]",
				closed && "opacity-70",
				lit && "bg-hover shadow-[0_0_0_3px_var(--hover)]",
			)}
			data-talk={id}
			tabIndex={-1}
		>
			{passage && (
				<Button
					className="mb-2 block w-full text-left hover:text-fg"
					onClick={() => onPassage(passage)}
					title={t("comments.showPassage")}
					variant="plain"
				>
					<Quote passage={passage} />
				</Button>
			)}
			<Said comment={{ ...first, id }} item={item} />
			{answers.length > 0 && (
				<ul className="mt-3 space-y-3 border-l border-line pl-3">
					{answers.map((c) => (
						<li key={c.id}>
							<Said comment={c} item={item} />
						</li>
					))}
				</ul>
			)}
			{answering ? (
				<div className="mt-2.5">
					<CommentField
						autoFocus
						draft={draft}
						entry={item.id}
						label={t("comments.answer")}
						onCancel={() => setAnswering(false)}
						onDraft={setDraft}
						onPost={() => {
							repo.addComment(item.id, { text: draft.text.trim(), to: id });
							setDraft(NO_COMMENT);
							setAnswering(false);
						}}
						placeholder={t("comments.answerPlaceholder")}
						post={t("comments.answer")}
					/>
				</div>
			) : (
				<div className="mt-2 flex items-center gap-3 text-[13px] text-muted-foreground">
					{!closed && (
						<Button
							className="tap-y hover:text-fg"
							onClick={() => setAnswering(true)}
							variant="plain"
						>
							{t("comments.answer")}
						</Button>
					)}
					<Button
						className="tap-y inline-flex items-center gap-1 hover:text-fg"
						onClick={() => repo.closeThread(item.id, id, !closed)}
						variant="plain"
					>
						{closed ? <RotateCcw aria-hidden size={13} /> : <Check aria-hidden size={13} />}
						{t(closed ? "comments.reopen" : "comments.close")}
					</Button>
				</div>
			)}
		</li>
	);
}

/** Who said it, when, and what. Their own comments people can delete. */
function Said({ comment, item }: { comment: Comment; item: Item }) {
	const repo = useRepo();
	const ix = useIndex();
	const { t, lang } = useT();
	const { at, by, text } = comment as CommentRecord;
	if (!text) return <p className="text-sm text-muted-foreground italic">{t("comments.deleted")}</p>;
	const { person, agent } = authorOf(ix, by);
	return (
		<div className="group/said relative">
			<div className="flex items-center gap-1.5 pr-7 text-xs text-muted-foreground">
				{agent !== undefined ? (
					<Bot aria-hidden size={16} />
				) : (
					person && <PersonAvatar aria-hidden person={person} size={18} />
				)}
				<span className="truncate font-medium text-fg">{authorLabel(by, t, ix)}</span>
				<time
					className="shrink-0"
					dateTime={new Date(at).toISOString()}
					title={fmtDateTime(lang, at)}
				>
					{fmtRelative(lang, at)}
				</time>
			</div>
			{person?.id === ix.me && (
				<IconButton
					className={cn("absolute -top-1 right-0 hover:text-destructive", REVEAL.any)}
					icon={Trash2}
					iconSize={13}
					label={t("comments.delete")}
					onClick={() => notify.undo(t("comments.gone"), repo.deleteComment(item.id, comment.id))}
					size="sm"
				/>
			)}
			<Markdown className="comment-text mt-0.5 text-[15px]" src={text} />
		</div>
	);
}
