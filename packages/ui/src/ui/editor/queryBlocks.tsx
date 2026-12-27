// Live query blocks inside a text: ```query … ``` is stored as JSON with ids and shown
// as its results. Text-form blocks (typed by hand or by an agent) are normalised to JSON.

import {
	type EditorState,
	type Extension,
	RangeSetBuilder,
	StateEffect,
	StateField,
} from "@codemirror/state";
import {
	Decoration,
	type DecorationSet,
	EditorView,
	ViewPlugin,
	WidgetType,
} from "@codemirror/view";
import type { QueryDef } from "@orbis/core/query";
import { blockSource, findBlocks, queryFence, readBlock } from "@orbis/core/query-blocks";
import { StrictMode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { repo } from "../../repo";
import { QueryBlockView } from "../QueryBlock";
import { findEntries } from "../queries";

/** The `n`th query block in the editor's current text. */
const blockAt = (view: EditorView, n: number) => findBlocks(view.state.doc.toString())[n];

/** Kept per element so a changed block keeps its React root in updateDOM. */
const roots = new WeakMap<HTMLElement, Root>();

class BlockWidget extends WidgetType {
	root?: Root;
	constructor(
		readonly src: string,
		readonly n: number,
		readonly thisId?: string,
	) {
		super();
	}
	override eq(o: BlockWidget) {
		return o.src === this.src && o.n === this.n;
	}
	toDOM(view: EditorView) {
		const el = document.createElement("div");
		el.className = "cm-queryblock";
		this.root = createRoot(el);
		roots.set(el, this.root);
		this.mount(view);
		return el;
	}
	/** A changed block keeps its element and React state (editing, chosen tab): only new props. */
	override updateDOM(dom: HTMLElement, view: EditorView) {
		const root = roots.get(dom);
		if (!root) return false;
		this.root = root;
		this.mount(view);
		return true;
	}
	mount(view: EditorView) {
		const replace = (text: string) => {
			const block = blockAt(view, this.n);
			if (block) view.dispatch({ changes: { from: block.from, to: block.to, insert: text } });
		};
		const { wasText, def } = readBlock(this.src, repo.index());
		if (wasText) queueMicrotask(() => replace(queryFence(blockSource(def))));
		this.root!.render(
			<StrictMode>
				<QueryBlockView
					n={this.n}
					onChange={(d) => replace(queryFence(blockSource(d)))}
					onDelete={() => {
						const block = blockAt(view, this.n);
						if (block)
							view.dispatch({
								changes: {
									from: block.from,
									to: Math.min(view.state.doc.length, block.to + 1),
									insert: "",
								},
							});
					}}
					src={this.src}
					thisId={this.thisId}
				/>
			</StrictMode>,
		);
	}
	override destroy() {
		const root = this.root;
		setTimeout(() => root?.unmount());
	}
	override ignoreEvent() {
		return true;
	}
}

function decos(state: EditorState, thisId?: string): DecorationSet {
	const builder = new RangeSetBuilder<Decoration>();
	findBlocks(state.doc.toString()).forEach((blk, n) => {
		builder.add(
			blk.from,
			blk.to,
			Decoration.replace({ widget: new BlockWidget(blk.src, n, thisId), block: true }),
		);
	});
	return builder.finish();
}

// A heading whose section holds only query blocks that hide when empty disappears with them
// when none of them has results ("Recently done" on a quiet week). It comes back as soon
// as one of them finds something.

const refresh = StateEffect.define<null>();

/** The level of a Markdown heading line (1–6), or undefined. */
const headingLevel = (text: string) => /^(#{1,6})\s/.exec(text)?.[1]?.length;

function emptySections(state: EditorState, thisId?: string): DecorationSet {
	const text = state.doc.toString();
	const blocks = findBlocks(text);
	const builder = new RangeSetBuilder<Decoration>();
	if (!blocks.some((x) => x.src.includes('"hideEmpty":true'))) return builder.finish();
	const ix = repo.index();
	const empty = (src: string) => {
		const { def } = readBlock(src, ix);
		return !!def.hideEmpty && findEntries(def, ix, thisId).total === 0;
	};
	const doc = state.doc;
	for (let n = 1; n <= doc.lines; n++) {
		const line = doc.line(n);
		const level = headingLevel(line.text);
		if (!level) continue;
		// the section: blank lines and blocks up to the next heading of this level or higher
		let pos = line.to + 1;
		let inSection = 0;
		let allEmpty = true;
		let end = line.to;
		while (pos <= doc.length) {
			const blk = blocks.find((x) => x.from === pos);
			if (blk) {
				inSection++;
				if (!empty(blk.src)) allEmpty = false;
				end = blk.to;
				pos = blk.to + 1;
				continue;
			}
			const next = doc.lineAt(pos);
			const nextLevel = headingLevel(next.text);
			if (nextLevel && nextLevel <= level) break;
			if (next.text.trim()) {
				allEmpty = false; // the section has text of its own
				break;
			}
			pos = next.to + 1;
		}
		if (!inSection || !allEmpty) continue;
		// hide the heading and the blank lines that belong to it (the blocks hide themselves)
		let from = line.from;
		while (from > 0) {
			const prev = doc.lineAt(from - 1);
			if (prev.text.trim()) break;
			from = prev.from;
		}
		const firstBlock = blocks.find((x) => x.from > line.to && x.to <= end)!;
		const to = Math.max(line.to, firstBlock.from - 1);
		if (from < to) builder.add(from, to, Decoration.replace({ block: true }));
	}
	return builder.finish();
}

export function queryBlocks(thisId?: string): Extension {
	const field = StateField.define<DecorationSet>({
		create: (s) => decos(s, thisId),
		update: (d, tr) => (tr.docChanged ? decos(tr.state, thisId) : d),
		provide: (f) => [
			EditorView.decorations.from(f),
			EditorView.atomicRanges.of((v) => v.state.field(f)),
		],
	});
	const sections = StateField.define<DecorationSet>({
		create: (s) => emptySections(s, thisId),
		update: (d, tr) =>
			tr.docChanged || tr.effects.some((e) => e.is(refresh)) ? emptySections(tr.state, thisId) : d,
		provide: (f) => [
			EditorView.decorations.from(f),
			EditorView.atomicRanges.of((v) => v.state.field(f)),
		],
	});
	// data changed (not the text): check again whether the sections are still empty
	const watch = ViewPlugin.define((view) => {
		let timer: ReturnType<typeof setTimeout> | undefined;
		const off = repo.subscribe(() => {
			clearTimeout(timer);
			timer = setTimeout(() => view.dispatch({ effects: refresh.of(null) }), 50);
		});
		return {
			destroy: () => {
				clearTimeout(timer);
				off();
			},
		};
	});
	return [field, sections, watch];
}

/** The new block opens in edit mode. */
export function insertQueryBlock(view: EditorView, def: QueryDef = {}) {
	const pos = view.state.selection.main.head;
	const line = view.state.doc.lineAt(pos);
	const at = line.length ? line.to : pos;
	const text = `${(line.length ? "\n" : "") + queryFence(blockSource(def))}\n`;
	view.dispatch({ changes: { from: at, insert: text } });
}
