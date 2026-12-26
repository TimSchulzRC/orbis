// Markdown editor bound directly to the node's Y.Text, so edits merge with
// other devices and agents character by character.

import { autocompletion } from "@codemirror/autocomplete";
import { defaultKeymap, indentWithTab } from "@codemirror/commands";
import { markdown, markdownLanguage } from "@codemirror/lang-markdown";
import { HighlightStyle, syntaxHighlighting } from "@codemirror/language";
import { searchKeymap } from "@codemirror/search";
import { Compartment, EditorState, type Extension, Prec } from "@codemirror/state";
import { drawSelection, EditorView, keymap, placeholder as placeholderExt } from "@codemirror/view";
import { tags as t } from "@lezer/highlight";
import { touchOnTextEdit } from "@orbis/core/model";
import { useEffect, useRef } from "react";
import { yCollab, yUndoManagerKeymap } from "y-codemirror.next";
import * as Y from "yjs";
import { tr } from "../i18n";
import { moveBy } from "./editor/blocks";
import { linkCompletion, mentionCompletion, renderOption } from "./editor/completion";
import { editorNode, editorSpace, repoOf } from "./editor/context";
import { embeds } from "./editor/embeds";
import { blockHandles } from "./editor/handles";
import { fileHandlers } from "./editor/insertFiles";
import { links } from "./editor/links";
import { livePreview } from "./editor/livePreview";
import { slashCompletion } from "./editor/slash";
import { tables } from "./editor/tables";
import { formatKeymap, formatToolbar } from "./editor/toolbar";

const highlight = HighlightStyle.define([
	{ tag: t.strong, fontWeight: "650" },
	{ tag: t.emphasis, fontStyle: "italic" },
	{ tag: t.strikethrough, textDecoration: "line-through" },
	{
		tag: t.monospace,
		fontFamily: "var(--font-mono)",
		fontSize: "0.86em",
		color: "var(--code-text)",
		background: "color-mix(in srgb, var(--muted-foreground) 14%, transparent)",
		borderRadius: "4px",
		padding: "0.15em 0.3em",
	},
	{ tag: [t.processingInstruction, t.meta], color: "var(--faint)" },
	{ tag: t.link, color: "var(--link)" },
	{ tag: t.url, color: "var(--muted-foreground)" },
	{ tag: t.quote, color: "inherit" },
	{ tag: t.list, color: "inherit" },
	{ tag: t.contentSeparator, color: "var(--faint)" },
]);

function endQuote(view: EditorView) {
	const { state } = view;
	const sel = state.selection.main;
	const line = state.doc.lineAt(sel.head);
	const atEndOfEmptyQuote = sel.empty && /^\s*>\s*$/.test(line.text) && sel.head === line.to;
	if (!atEndOfEmptyQuote) return false;
	view.dispatch({ changes: { from: line.from, to: line.to, insert: "" } });
	return true;
}

const moveBlockBy = (dir: -1 | 1) => (view: EditorView) => {
	moveBy(view, view.state.selection.main.head, dir);
	return true;
};

/** "[] " starts a to-do, a shortcut Markdown itself lacks. */
const shortcuts = EditorView.inputHandler.of((view, from, to, text) => {
	if (text !== " " || view.state.readOnly) return false;
	const line = view.state.doc.lineAt(from);
	const before = view.state.sliceDoc(line.from, from);
	if (!/^\s*\[\]$/.test(before)) return false;
	const start = line.from + before.indexOf("[");
	view.dispatch({ changes: { from: start, to, insert: "- [ ] " } });
	return true;
});

const editableState = (readOnly: boolean) => [
	EditorView.editable.of(!readOnly),
	EditorState.readOnly.of(readOnly),
];

export function Editor({
	doc,
	nodeId,
	space,
	placeholder,
	autoFocus,
	onView,
	extra = [],
	minHeight = "min-h-[30vh]",
	readOnly = false,
}: {
	minHeight?: string;
	readOnly?: boolean;
	doc: Y.Doc;
	nodeId?: string;
	/** The workspace of the text when it is not the open one. */
	space?: string;
	placeholder?: string;
	autoFocus?: boolean;
	onView?: (v: EditorView | null) => void;
	extra?: Extension[];
}) {
	const host = useRef<HTMLDivElement>(null);
	const viewRef = useRef<EditorView | null>(null);
	const editable = useRef(new Compartment());
	// the editor is built once per doc; the other props only set it up (readOnly then follows
	// through its compartment), so the effect reads them as they were at that render
	const setup = useRef({ nodeId, space, placeholder, autoFocus, onView, extra, readOnly });
	setup.current = { nodeId, space, placeholder, autoFocus, onView, extra, readOnly };
	useEffect(() => {
		viewRef.current?.dispatch({ effects: editable.current.reconfigure(editableState(readOnly)) });
	}, [readOnly]);
	useEffect(() => {
		const { nodeId, space, placeholder, autoFocus, onView, extra, readOnly } = setup.current;
		const ytext = doc.getText("body");
		const undoManager = new Y.UndoManager(ytext);
		const stopTouch = touchOnTextEdit(doc); // typing moves "updated"
		const extensions: Extension[] = [
			yCollab(ytext, null, { undoManager }),
			formatKeymap,
			// Markdown would continue the quote, an empty quote line ends it instead
			Prec.highest(keymap.of([{ key: "Enter", run: endQuote }])),
			keymap.of([
				...yUndoManagerKeymap,
				// ⌘⇧↑/↓ move the block, ⌥↑/↓ (default keymap) the line
				{ key: "Mod-Shift-ArrowUp", run: moveBlockBy(-1) },
				{ key: "Mod-Shift-ArrowDown", run: moveBlockBy(1) },
				...defaultKeymap,
				...searchKeymap,
				indentWithTab,
			]),
			drawSelection(),
			markdown({ base: markdownLanguage }),
			syntaxHighlighting(highlight),
			EditorView.lineWrapping,
			links,
			livePreview,
			tables,
			embeds,
			autocompletion({
				override: [
					linkCompletion(nodeId),
					slashCompletion,
					mentionCompletion(
						nodeId,
						(view, person) => nodeId && repoOf(view.state).mention(nodeId, person),
					),
				],
				icons: false,
				addToOptions: [renderOption],
				maxRenderedOptions: 40,
			}),
			editorNode.of(nodeId),
			editorSpace.of(space),
			blockHandles,
			formatToolbar,
			shortcuts,
			fileHandlers,
			placeholderExt(placeholder ?? tr("editor.placeholder")),
			EditorView.contentAttributes.of({
				spellcheck: "true",
				autocapitalize: "sentences",
				"aria-label": tr("editor.label"),
			}),
			editable.current.of(editableState(readOnly)),
			...extra,
		];
		const view = new EditorView({
			state: EditorState.create({ doc: ytext.toString(), extensions }),
			parent: host.current!,
		});
		viewRef.current = view;
		if (autoFocus) view.focus();
		onView?.(view);
		return () => {
			onView?.(null);
			viewRef.current = null;
			view.destroy();
			undoManager.destroy();
			stopTouch();
		};
	}, [doc]);
	return <div className={minHeight} ref={host} />;
}
