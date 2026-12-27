// The other members in a text: a thin caret in their colour with their name, and what they have
// selected. Drawn on layers above and below the text, like CodeMirror's own selection, so the text
// itself (and what the live preview made of it) stays untouched.

import { EditorSelection, type Extension, StateEffect, type Transaction } from "@codemirror/state";
import {
	BlockType,
	type EditorView,
	type LayerMarker,
	layer,
	RectangleMarker,
	ViewPlugin,
	type ViewUpdate,
} from "@codemirror/view";
import { sameValue } from "@orbis/core/equal";
import type { Person } from "@orbis/core/origin";
import { fromB64, type TextSelection, toB64 } from "@orbis/core/protocol";
import type { Peer, Peers } from "@orbis/sync";
import { ySyncAnnotation, ySyncFacet } from "y-codemirror.next";
import * as Y from "yjs";
import { pal } from "../item-look";
import { personColor } from "../PersonAvatar";

/** The name goes to the left of a caret closer than this to the text's right edge. */
const FLAG_ROOM = 140;

/** Somebody came, moved or left. */
const othersMoved = StateEffect.define<null>();

interface Other {
	who: Person;
	anchor: number;
	head: number;
	/** Counts their own moves, not the shifts by what others write before them. */
	moves: number;
}

/** A piece of what somebody has: their caret with the name, or a rectangle of their selection. */
class Mark implements LayerMarker {
	constructor(
		readonly other: Other,
		readonly box: RectangleMarker,
		/** On a caret: which side of it the name is on. */
		readonly flag?: "left" | "right",
	) {}
	eq(mark: Mark) {
		return (
			this.box.eq(mark.box) &&
			this.flag === mark.flag &&
			this.other.moves === mark.other.moves &&
			sameValue(this.other.who, mark.other.who)
		);
	}
	draw() {
		const el = this.box.draw();
		el.style.setProperty("--person", pal(personColor(this.other.who.id)));
		if (this.flag) {
			el.dataset.flag = this.flag;
			const name = el.appendChild(document.createElement("div"));
			name.className = "cm-other-name";
			name.textContent = this.other.who.name;
		}
		return el;
	}
	update(el: HTMLElement, old: Mark) {
		if (!sameValue(this.other.who, old.other.who) || !this.box.update(el, old.box)) return false;
		if (this.flag) el.dataset.flag = this.flag;
		// they moved: the name shows again from the start of its fading
		if (this.other.moves !== old.other.moves)
			for (const fade of el.getAnimations({ subtree: true })) fade.currentTime = 0;
		return true;
	}
}

/** Shows the others in the text of entry `id`, and them where the caret is here. */
export function othersInText(peers: Peers, id: string): Extension {
	const plugin = ViewPlugin.fromClass(
		class {
			others: Other[] = [];
			private seen: Peer[] = [];
			private stop: () => void;
			constructor(private view: EditorView) {
				this.others = this.find();
				this.stop = peers.subscribe(() => {
					if (!sameValue(this.seen, peers.on(id))) view.dispatch({ effects: othersMoved.of(null) });
				});
			}
			update(u: ViewUpdate) {
				if (u.focusChanged || u.selectionSet || u.docChanged) this.tell();
				if (!movesOthers(u)) return;
				if (!this.others.length && !peers.on(id).length) {
					this.seen = []; // one who comes back to the same place is news again
					return;
				}
				// what is typed here only moves them along; to look their places up takes long in a long
				// text, and one where the typing is would run ahead with it
				const news = u.transactions.some((tr) => tr.annotation(ySyncAnnotation) || told(tr));
				this.others = news
					? this.find(u)
					: this.others.map((other) => ({ ...other, ...along(other, u) }));
			}
			destroy() {
				this.stop();
				peers.stopWriting(id);
			}

			private tell() {
				if (!this.view.hasFocus) return peers.stopWriting(id);
				peers.write(id, () => {
					const { ytext } = this.view.state.facet(ySyncFacet);
					const { anchor, head } = this.view.state.selection.main;
					const place = (at: number) =>
						toB64(Y.encodeRelativePosition(Y.createRelativePositionFromTypeIndex(ytext, at)));
					return { anchor: place(anchor), head: place(head) };
				});
			}

			/** Where they are now, after `u`. */
			private find(u?: ViewUpdate): Other[] {
				this.seen = peers.on(id);
				return this.seen.flatMap(({ who, at }) => {
					if (!at.sel) return [];
					const last = this.others.find((other) => other.who.id === who.id);
					const before = last && along(last, u);
					// a caret can be ahead of the text typed with it: until that comes it stays where it was
					const now = placesOf(this.view, at.sel) ?? before;
					if (!now) return [];
					const moved = !sameValue(now, before);
					return [{ who, ...now, moves: (last?.moves ?? 0) + (moved ? 1 : 0) }];
				});
			}
		},
	);
	const drawn = (above: boolean, marks: (view: EditorView, other: Other) => Mark[]) =>
		layer({
			above,
			class: "cm-others",
			update: movesOthers,
			markers: (view) => view.plugin(plugin)?.others.flatMap((other) => marks(view, other)) ?? [],
		});
	return [
		plugin,
		drawn(false, (view, other) =>
			other.anchor === other.head
				? []
				: RectangleMarker.forRange(
						view,
						"cm-other-selection",
						EditorSelection.range(other.anchor, other.head),
					).map((box) => new Mark(other, box)),
		),
		drawn(true, (view, other) =>
			RectangleMarker.forRange(view, "cm-other", caretOf(view, other)).map(
				(box) =>
					new Mark(
						other,
						box,
						view.scrollDOM.clientWidth - box.left < FLAG_ROOM ? "left" : "right",
					),
			),
		),
	];
}

/** Where to draw a caret: at the end of a selection beside it, not at the start of the next row. */
function caretOf(view: EditorView, { anchor, head }: Other) {
	const block = view.lineBlockAt(head);
	// in a table or another block drawn whole: along its left edge
	if (block.type === BlockType.WidgetRange) return EditorSelection.cursor(block.from);
	return EditorSelection.cursor(head, head > anchor ? -1 : 1);
}

const told = (tr: Transaction) => tr.effects.some((e) => e.is(othersMoved));
const movesOthers = (u: ViewUpdate) => u.docChanged || u.transactions.some(told);

/** Where they are after `u` when they did not move themselves. */
function along({ anchor, head }: Other, u?: ViewUpdate) {
	const shift = (pos: number) => u?.changes.mapPos(pos) ?? pos;
	return { anchor: shift(anchor), head: shift(head) };
}

/** Undefined while the text here lacks what the selection refers to. */
function placesOf(view: EditorView, sel: TextSelection) {
	const { ytext } = view.state.facet(ySyncFacet);
	const place = (at: string) => {
		try {
			const found = Y.createAbsolutePositionFromRelativePosition(
				Y.decodeRelativePosition(fromB64(at)),
				ytext.doc!,
			);
			return found && found.type === ytext
				? Math.min(found.index, view.state.doc.length)
				: undefined;
		} catch {
			return; // not a position
		}
	};
	const anchor = place(sel.anchor);
	const head = place(sel.head);
	return anchor === undefined || head === undefined ? undefined : { anchor, head };
}
