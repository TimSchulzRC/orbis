// Passages of the text with an open conversation about them: marked, and a click on one opens it.
// The button above a selection starts a new one.

import { Facet, StateEffect } from "@codemirror/state";
import {
	Decoration,
	type DecorationSet,
	EditorView,
	ViewPlugin,
	type ViewUpdate,
} from "@codemirror/view";
import { findPassage, passageOf, threadsOf } from "@orbis/core/comments";
import { sameValue } from "@orbis/core/equal";
import type { Item, Passage } from "@orbis/core/model";
import type { Repo } from "@orbis/sync";
import { ySyncAnnotation, ySyncFacet } from "y-codemirror.next";

/** What to talk about: a passage somebody wants to comment, or a conversation there is. */
export type Topic = { passage: Passage } | { thread: string };

/** Set where the text belongs to a page that shows its comments. */
export const onTopic = Facet.define<(topic: Topic) => void>();

/** Offers the selected text as a passage to comment, without the line breaks and spaces around it. */
export function commentSelection(view: EditorView) {
	const { from, to } = view.state.selection.main;
	const words = view.state.sliceDoc(from, to);
	const start = from + words.length - words.trimStart().length;
	const end = start + words.trim().length;
	if (start === end) return;
	const passage = passageOf(view.state.facet(ySyncFacet).ytext, start, end);
	for (const open of view.state.facet(onTopic)) open({ passage });
	holdInput(view.contentDOM);
}

/** What is typed before the field for the comment has the focus must not replace the passage. */
function holdInput(text: HTMLElement) {
	const until = new AbortController();
	for (const type of ["keydown", "beforeinput"])
		text.addEventListener(
			type,
			(e) => {
				e.preventDefault();
				e.stopImmediatePropagation();
			},
			{ capture: true, signal: until.signal },
		);
	text.addEventListener("blur", () => until.abort(), { signal: until.signal });
	setTimeout(() => until.abort(), 1000);
}

const commentsChanged = StateEffect.define<null>();

/** Marks the passages of entry `id`. */
export const passages = (repo: Repo, id: string) =>
	ViewPlugin.fromClass(
		class {
			decorations: DecorationSet;
			private shown?: Pick<Item, "comments" | "closed">;
			/** Passages that are not in the text, or not yet: what others write or an undo may bring them. */
			private missing = false;
			private stop: () => void;
			constructor(view: EditorView) {
				this.decorations = this.find(view);
				this.stop = repo.subscribe(() => {
					const { comments, closed } = repo.get(id) ?? {};
					if (!sameValue(this.shown, { comments, closed }))
						view.dispatch({ effects: commentsChanged.of(null) });
				});
			}
			update(u: ViewUpdate) {
				// what is typed here only moves them: looking them up takes long in a long text
				const news = u.transactions.some(
					(tr) =>
						tr.effects.some((e) => e.is(commentsChanged)) ||
						(this.missing && tr.annotation(ySyncAnnotation)),
				);
				const before = this.decorations;
				this.decorations = news ? this.find(u.view) : before.map(u.changes);
				if (!news) this.missing ||= this.decorations.size < before.size;
			}
			destroy() {
				this.stop();
			}
			private find(view: EditorView): DecorationSet {
				const { ytext } = view.state.facet(ySyncFacet);
				const { comments, closed } = repo.get(id) ?? {};
				this.shown = { comments, closed };
				this.missing = false;
				const marks = threadsOf(this.shown).flatMap(({ id, first, closed }) => {
					if (!first.passage || closed) return [];
					const at = findPassage(ytext, first.passage);
					this.missing ||= !at;
					if (!at || at.to > view.state.doc.length) return [];
					const mark = Decoration.mark({
						class: "cm-commented",
						attributes: { "data-thread": id },
					});
					return [mark.range(at.from, at.to)];
				});
				return Decoration.set(marks, true);
			}
		},
		{
			decorations: (plugin) => plugin.decorations,
			eventHandlers: {
				click(e, view) {
					const el = (e.target as HTMLElement).closest<HTMLElement>("[data-thread]");
					if (!el || !view.state.selection.main.empty) return;
					for (const open of view.state.facet(onTopic)) open({ thread: el.dataset.thread! });
				},
			},
		},
	);

/** Scrolls to a passage, in the text of the page that shows its comments. */
export function showPassage(passage: Passage) {
	for (const el of document.querySelectorAll<HTMLElement>(".cm-editor")) {
		const view = EditorView.findFromDOM(el);
		if (!view?.state.facet(onTopic).length) continue;
		const at = findPassage(view.state.facet(ySyncFacet).ytext, passage);
		if (at) view.dispatch({ effects: EditorView.scrollIntoView(at.from, { y: "center" }) });
	}
}
