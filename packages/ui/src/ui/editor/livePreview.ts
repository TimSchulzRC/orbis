// Makes the Markdown read like a page. Inline marks stay hidden unless the cursor is inside them.
import { syntaxTree } from "@codemirror/language";
import {
	EditorSelection,
	EditorState,
	type Extension,
	type Line,
	Prec,
	type Range,
} from "@codemirror/state";
import {
	Decoration,
	type DecorationSet,
	EditorView,
	keymap,
	ViewPlugin,
	type ViewUpdate,
	WidgetType,
} from "@codemirror/view";
import { DRAWING_INFO } from "@orbis/core/drawing";
import { isQueryInfo } from "@orbis/core/query-blocks";
import { tr } from "../../i18n";
import { cn } from "../../lib/utils";
import { blockAt, kindName, type SyntaxNode } from "./blocks";
import { el } from "./dom";

class BulletWidget extends WidgetType {
	constructor(readonly depth: number) {
		super();
	}
	override eq(o: BulletWidget) {
		return o.depth === this.depth;
	}
	toDOM() {
		return el("span", "cm-bullet", ["•", "◦", "▪"][this.depth % 3]!);
	}
}

class CheckWidget extends WidgetType {
	constructor(
		readonly checked: boolean,
		readonly pos: number,
	) {
		super();
	}
	override eq(o: CheckWidget) {
		return o.checked === this.checked && o.pos === this.pos;
	}
	toDOM(view: EditorView) {
		// CodeMirror puts the cursor of an empty item at the widget's edge; an inline span that spans the
		// marker column ends where the text starts and is as tall as text, so the cursor stands there
		const box = el("span", this.checked ? "cm-check checked" : "cm-check");
		const slot = el("span", "cm-check-slot", box);
		box.setAttribute("role", "checkbox");
		box.setAttribute("aria-checked", String(this.checked));
		box.setAttribute("aria-label", tr("editor.block.todo"));
		box.addEventListener("mousedown", (e) => {
			e.preventDefault();
			if (view.state.readOnly) return;
			// flip the middle character of "[ ]" / "[x]"
			// the box starts where a nested item's hidden indentation starts
			const at = view.posAtDOM(slot);
			const text = view.state.doc.sliceString(at, view.state.doc.lineAt(at).to);
			const i = text.indexOf("[");
			if (i < 0) return;
			view.dispatch({
				changes: { from: at + i + 1, to: at + i + 2, insert: this.checked ? " " : "x" },
			});
		});
		return slot;
	}
	override ignoreEvent() {
		return true;
	}
}

class RuleWidget extends WidgetType {
	override eq() {
		return true;
	}
	toDOM() {
		return el("span", "cm-rule");
	}
}

class HintWidget extends WidgetType {
	constructor(readonly text: string) {
		super();
	}
	override eq(o: HintWidget) {
		return o.text === this.text;
	}
	toDOM() {
		const span = el("span", "cm-line-hint", this.text);
		span.setAttribute("aria-hidden", "true");
		return span;
	}
}

const hide = Decoration.replace({});
/** Only with its space is "#" a heading. */
const HEADING = /^(#{1,6}) /;
const INLINE: Record<string, string> = {
	Emphasis: "EmphasisMark",
	StrongEmphasis: "EmphasisMark",
	Strikethrough: "StrikethroughMark",
	InlineCode: "CodeMark",
};
/** Levels 4 to 6 look like level 3. */
const HEADING_KINDS = ["h1", "h2", "h3"] as const;

/** `pos`, or one further when a space follows it. */
const pastSpace = (state: EditorState, pos: number) =>
	state.sliceDoc(pos, pos + 1) === " " ? pos + 1 : pos;

/** What the preview draws; `atomic` holds what the cursor steps over as one. */
class Drawn {
	deco: Range<Decoration>[] = [];
	atomic: Range<Decoration>[] = [];
	constructor(readonly state: EditorState) {}

	line(from: number, cls: string, style?: string) {
		const attributes = style ? { style } : undefined;
		this.deco.push(Decoration.line({ class: cls, attributes }).range(from));
	}
	piece(from: number, to: number, widget?: WidgetType) {
		const range = Decoration.replace({ widget }).range(from, to);
		this.deco.push(range);
		this.atomic.push(range);
	}
	hint(pos: number, text: string) {
		this.deco.push(Decoration.widget({ widget: new HintWidget(text), side: 1 }).range(pos));
	}
	linesOf({ from, to }: { from: number; to: number }): Line[] {
		const first = this.state.doc.lineAt(from).number;
		const count = this.state.doc.lineAt(to).number - first + 1;
		return Array.from({ length: count }, (_, i) => this.state.doc.line(first + i));
	}
}

/** `cursor`: where it is, null while the text has no focus or a selection. */
function drawHeading(out: Drawn, pos: number, cursor: number | null) {
	const { state } = out;
	const headLine = state.doc.lineAt(pos);
	const heading = HEADING.exec(headLine.text);
	if (!heading) return;
	const level = heading[1]!.length;
	const prefixEnd = headLine.from + heading[0].length;
	out.line(headLine.from, `cm-h cm-h${level}`);
	// the "#" show only while the cursor is at the start of the text, to change levels there
	const inPrefix = cursor !== null && cursor >= headLine.from && cursor <= prefixEnd;
	if (!inPrefix) out.deco.push(hide.range(headLine.from, prefixEnd));
	if (headLine.to === prefixEnd && !state.readOnly)
		out.hint(headLine.to, kindName(HEADING_KINDS[Math.min(level, 3) - 1]!));
}

function drawListItem(out: Drawn, item: SyntaxNode) {
	const { state } = out;
	const mark = item.getChild("ListMark");
	if (!mark) return;
	const listLine = state.doc.lineAt(item.from);
	// in "- 1. text" only the outer marker hangs; the inner one stays text
	const outer = item.parent?.parent;
	if (outer?.name === "ListItem" && outer.from >= listLine.from) return;
	let depth = -1;
	for (let p = item.parent; p; p = p.parent)
		if (p.name === "BulletList" || p.name === "OrderedList") depth++;
	// the line's padding indents a nested item, so its leading spaces hide
	const lead = /^[ \t]*$/.test(state.sliceDoc(listLine.from, mark.from))
		? listLine.from
		: mark.from;
	const listline = (cls = "", style = "") =>
		out.line(listLine.from, cn("cm-listline", cls), `--depth: ${depth};${style}`);
	const task = item.getChild("Task")?.getChild("TaskMarker");
	if (task) {
		const checked = /x/i.test(state.sliceDoc(task.from, task.to));
		out.piece(lead, pastSpace(state, task.to), new CheckWidget(checked, mark.from));
		listline(cn("cm-taskline", checked && "done"));
	} else if (item.parent?.name === "BulletList") {
		out.piece(lead, pastSpace(state, mark.to), new BulletWidget(depth));
		listline();
	} else {
		if (lead < mark.from) out.piece(lead, mark.from);
		out.deco.push(
			Decoration.mark({ class: "cm-ordered" }).range(mark.from, pastSpace(state, mark.to)),
		);
		// "10." needs a wider column than "1."; digits are 1ch wide (tabular-nums)
		const digits = mark.to - mark.from - 1;
		listline("", `--mark: max(var(--li), ${digits}ch + 0.8em)`);
	}
}

function build(view: EditorView): { deco: DecorationSet; atomic: DecorationSet } {
	const { state } = view;
	const sel = state.selection.main;
	const focus = view.hasFocus;
	const out = new Drawn(state);
	const touches = (from: number, to: number) => focus && sel.from <= to && sel.to >= from;
	for (const { from, to } of view.visibleRanges) {
		syntaxTree(state).iterate({
			from,
			to,
			enter: (n) => {
				if (n.name.startsWith("ATXHeading")) {
					drawHeading(out, n.from, focus && sel.empty ? sel.head : null);
					return false;
				}
				switch (n.name) {
					case "FencedCode": {
						const info = n.node.getChild("CodeInfo");
						const lang = info && state.sliceDoc(info.from, info.to).trim();
						// a query block and a drawing draw themselves
						if (lang && (isQueryInfo(lang) || lang === DRAWING_INFO)) return false;
						out.linesOf(n).forEach((l, i, all) => {
							const first = i === 0;
							const last = i === all.length - 1;
							const edges = cn(first && "first", last && "last", (first || last) && "fence");
							out.line(l.from, cn("cm-codeblock", edges));
						});
						return false;
					}
					case "Blockquote":
						for (const l of out.linesOf(n)) out.line(l.from, "cm-quote");
						return;
					case "QuoteMark":
						return out.piece(n.from, pastSpace(state, n.to));
					case "HorizontalRule":
						return out.piece(n.from, n.to, new RuleWidget());
					case "ListItem":
						return drawListItem(out, n.node);
					case "Link":
						return false; // drawn as a whole by links.ts
					default: {
						const markName = INLINE[n.name];
						if (!markName || touches(n.from, n.to)) return;
						for (const m of n.node.getChildren(markName)) out.deco.push(hide.range(m.from, m.to));
					}
				}
			},
		});
	}
	const cur = state.doc.lineAt(sel.head);
	if (focus && sel.empty && !cur.length && state.doc.length > 0 && !state.readOnly)
		out.hint(cur.from, tr("editor.lineHint"));
	return { deco: Decoration.set(out.deco, true), atomic: Decoration.set(out.atomic, true) };
}

const preview = ViewPlugin.fromClass(
	class {
		decorations: DecorationSet;
		atomic: DecorationSet;
		constructor(view: EditorView) {
			({ deco: this.decorations, atomic: this.atomic } = build(view));
		}
		update(u: ViewUpdate) {
			if (
				u.docChanged ||
				u.selectionSet ||
				u.viewportChanged ||
				u.focusChanged ||
				syntaxTree(u.startState) !== syntaxTree(u.state)
			)
				({ deco: this.decorations, atomic: this.atomic } = build(u.view));
		}
	},
	{
		decorations: (v) => v.decorations,
		provide: (p) => EditorView.atomicRanges.of((view) => view.plugin(p)?.atomic ?? Decoration.none),
	},
);

/** Line prefixes the preview hides. */
const HIDDEN = /^(\s*)(#{1,6} |[-*+] \[[ xX]\] |[-*+] |> ?)/;

function textStart(
	state: EditorState,
	pos: number,
): { line: Line; start: number; end: number } | null {
	const docLine = state.doc.lineAt(pos);
	const match = HIDDEN.exec(docLine.text);
	if (!match) return null;
	const block = blockAt(state, docLine.from);
	if (block.from !== docLine.from || block.to !== docLine.to) return null; // in a code block it is text
	return {
		line: docLine,
		start: docLine.from + match[1]!.length,
		end: docLine.from + match[0].length,
	};
}

/** The cursor never stands in front of a hidden prefix, where typing would undo the block's kind. */
const keepOutOfPrefix = EditorState.transactionFilter.of((transaction) => {
	if (!transaction.selection) return transaction;
	const { state } = transaction;
	const before =
		transaction.docChanged || transaction.isUserEvent("select.pointer")
			? null
			: transaction.startState.selection;
	let moved = false;
	const fix = (pos: number, was?: number) => {
		const prefix = textStart(state, pos);
		if (!prefix || pos < prefix.start || pos >= prefix.end || HEADING.test(prefix.line.text))
			return pos; // a heading's "#" show there
		moved = true;
		// stepping left from the text's start goes on to the line above instead of getting stuck
		if (was === prefix.end && prefix.start > 0) return prefix.start - 1;
		return prefix.end;
	};
	// non-empty selections keep their ends
	const ranges = transaction.selection.ranges.map((r, i) =>
		r.empty ? EditorSelection.cursor(fix(r.head, before?.ranges[i]?.head)) : r,
	);
	return moved
		? [
				transaction,
				{
					selection: EditorSelection.create(ranges, transaction.selection.mainIndex),
					sequential: true,
				},
			]
		: transaction;
});

/** A to-do item's prefix, with its indentation. */
const TASK = /^\s*[-*+] \[[ xX]\] /;

/** The hidden prefix the cursor stands right behind, if any. */
function prefixBefore({ state }: EditorView) {
	const sel = state.selection.main;
	const prefix = sel.empty ? textStart(state, sel.head) : null;
	return prefix?.end === sel.head ? prefix : null;
}

/**
 * Enter in front of a heading's text adds a line above it, and the heading stays one.
 * In front of a to-do's text it adds an empty, unticked to-do above, and the cursor goes there.
 */
function newlineAbove(view: EditorView) {
	const prefix = prefixBefore(view);
	if (!prefix || prefix.line.to === prefix.end) return false;
	const { from, text } = prefix.line;
	const box = TASK.exec(text)?.[0].replace(/\[[xX]\]/, "[ ]");
	if (!box && !HEADING.test(text)) return false;
	view.dispatch({
		changes: { from, insert: `${box ?? ""}\n` },
		selection: EditorSelection.cursor(box ? from + box.length : prefix.end + 1),
		scrollIntoView: true,
		userEvent: "input",
	});
	return true;
}

/** Backspace at the start of a heading's text takes one level away; after "# " it is text. */
function fewerLevels(view: EditorView) {
	const prefix = prefixBefore(view);
	const heading = prefix && HEADING.exec(prefix.line.text);
	if (!heading) return false;
	const { from } = prefix.line;
	const removed = heading[1]!.length > 1 ? 1 : prefix.end - from;
	view.dispatch({
		changes: { from, to: from + removed },
		selection: EditorSelection.cursor(prefix.end - removed),
		userEvent: "delete",
	});
	return true;
}

export const livePreview: Extension = [
	preview,
	keepOutOfPrefix,
	Prec.highest(
		keymap.of([
			{ key: "Enter", run: newlineAbove },
			{ key: "Backspace", run: fewerLevels },
		]),
	),
];
