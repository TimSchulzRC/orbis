// "/" opens the block menu (also for tables).

import {
	type CompletionContext,
	type CompletionResult,
	startCompletion,
} from "@codemirror/autocomplete";
import { EditorSelection } from "@codemirror/state";
import type { EditorView } from "@codemirror/view";
import { addDrawing, drawingFence } from "@orbis/core/drawing";
import { newId } from "@orbis/core/model";
import { foldUmlauts, plainVowels } from "@orbis/core/text";
import {
	Code,
	ImagePlus,
	Lightbulb,
	Link2,
	ListFilter,
	Minus,
	Paperclip,
	Table,
} from "lucide-react";
import type { ComponentType } from "react";
import { tr } from "../../i18n";
import { DRAWING_ICON } from "../icons";
import { KINDS, kindName, setKind } from "./blocks";
import type { Option } from "./completion";
import { editorNode, repoOf } from "./context";
import { chooseFiles } from "./insertFiles";
import { insertQueryBlock } from "./queryBlocks";
import { insertTable } from "./tables";

interface SlashItem {
	id: string;
	icon: ComponentType<{ size?: number }>;
	section: "basic" | "insert";
	/** What to type instead, where that makes the same block. */
	typed?: string;
	run: (view: EditorView, pos: number) => void;
}

/** Uses the line itself if it is empty, else a new line below. */
function insertBlock(view: EditorView, pos: number, text: string, cursor: number) {
	const line = view.state.doc.lineAt(pos);
	const at = line.length ? line.to : line.from;
	const lead = line.length ? "\n" : "";
	const next = view.state.doc.length > line.to ? "" : "\n";
	view.dispatch({
		changes: { from: at, to: line.length ? at : line.to, insert: lead + text + next },
		selection: EditorSelection.cursor(at + lead.length + cursor),
		scrollIntoView: true,
	});
}

const ITEMS: SlashItem[] = [
	...KINDS.map((k) => ({
		id: k.kind,
		icon: k.icon,
		section: "basic" as const,
		// "[] " is the editor's own shortcut for "- [ ] " (Editor.tsx)
		typed: k.kind === "todo" ? "[]" : k.prefix.trim(),
		run: (view: EditorView, pos: number) => setKind(view, pos, k.kind),
	})),
	{
		id: "callout",
		icon: Lightbulb,
		section: "basic",
		run: (view, pos) => {
			setKind(view, pos, "quote");
			const line = view.state.doc.lineAt(view.state.selection.main.head);
			view.dispatch({
				changes: { from: line.from + 2, insert: "💡 " },
				selection: EditorSelection.cursor(line.to + 3),
			});
		},
	},
	{
		id: "link",
		icon: Link2,
		section: "insert",
		typed: "@",
		run: (view, pos) => {
			// the "@" search: no brackets to see while choosing the page
			view.dispatch({
				changes: { from: pos, insert: "@" },
				selection: EditorSelection.cursor(pos + 1),
			});
			startCompletion(view);
		},
	},
	{ id: "image", icon: ImagePlus, section: "insert", run: (view) => chooseFiles(view, "image/*") },
	{ id: "file", icon: Paperclip, section: "insert", run: (view) => chooseFiles(view, "") },
	// "***", not "---": "---" right under a line of text turns that line into a heading (Setext)
	{
		id: "divider",
		icon: Minus,
		section: "insert",
		typed: "***",
		run: (view, pos) => insertBlock(view, pos, "***\n", 4),
	},
	{
		id: "code",
		icon: Code,
		section: "insert",
		typed: "```",
		run: (view, pos) => insertBlock(view, pos, "```\n\n```", 4),
	},
	{ id: "table", icon: Table, section: "insert", run: insertTable },
	{ id: "drawing", icon: DRAWING_ICON, section: "insert", run: insertDrawing },
	{ id: "query", icon: ListFilter, section: "insert", run: (view) => insertQueryBlock(view) },
];

/**
 * A drawing as a block of this text: a fence naming it, its scene kept in the note's document
 * (drawing.ts). A click on the block opens it to draw.
 */
function insertDrawing(view: EditorView, pos: number) {
	const note = view.state.facet(editorNode);
	if (!note) return;
	const id = newId();
	let added = false;
	repoOf(view.state).change(note, (d) => {
		addDrawing(d, id);
		added = true;
	});
	// a workspace this app may only read (it says why)
	if (!added) return;
	const fence = drawingFence(id);
	insertBlock(view, pos, `${fence}\n`, fence.length + 1);
}

const SECTIONS = {
	basic: { name: "editor.section.basic", rank: 0 },
	insert: { name: "editor.section.insert", rank: 1 },
};

/** Umlauts match typed either way: "ueber", "über" and "uber" all find the German "Überschrift". */
const hasWord = (words: string, query: string) =>
	[foldUmlauts, plainVowels].some((f) => f(words).includes(f(query)));

export function slashCompletion(ctx: CompletionContext): CompletionResult | null {
	if (ctx.state.readOnly) return null;
	const match = ctx.matchBefore(/(?:^|\s)\/[\p{L}\p{N}]*$/u);
	if (!match) return null;
	const from = match.from + match.text.indexOf("/");
	const query = ctx.state.sliceDoc(from + 1, ctx.pos);
	const options: Option[] = [];
	const note = ctx.state.facet(editorNode);
	for (const item of ITEMS) {
		// a drawing is kept in its note: a text of no note has none
		if (item.id === "drawing" && !note) continue;
		const kind = KINDS.find((k) => k.kind === item.id)?.kind;
		const label = kind ? kindName(kind) : tr(`editor.slash.${item.id}`);
		if (query && !hasWord(`${label} ${tr(`editor.slash.${item.id}.keys`)}`, query)) continue;
		const section = SECTIONS[item.section];
		options.push({
			label,
			icon: item.icon,
			typed: item.typed,
			section: { name: tr(section.name), rank: section.rank },
			boost: -ITEMS.indexOf(item),
			apply: (view) => {
				// remove the typed "/…" before the block changes
				view.dispatch({ changes: { from, to: ctx.pos, insert: "" } });
				item.run(view, from);
			},
		});
	}
	return { from, options, filter: false };
}
