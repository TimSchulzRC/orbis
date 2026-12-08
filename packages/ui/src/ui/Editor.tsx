// Markdown editor bound directly to the node's Y.Text, so edits merge with
// other devices and agents character by character.

import {
	autocompletion,
	type Completion,
	type CompletionContext,
	type CompletionResult,
} from "@codemirror/autocomplete";
import { defaultKeymap, indentWithTab } from "@codemirror/commands";
import { markdown, markdownLanguage } from "@codemirror/lang-markdown";
import { HighlightStyle, syntaxHighlighting } from "@codemirror/language";
import { searchKeymap } from "@codemirror/search";
import {
	Compartment,
	EditorState,
	type Extension,
	Prec,
	RangeSetBuilder,
	StateField,
} from "@codemirror/state";
import {
	Decoration,
	type DecorationSet,
	drawSelection,
	EditorView,
	keymap,
	placeholder as placeholderExt,
	WidgetType,
} from "@codemirror/view";
import { tags as t } from "@lezer/highlight";
import { findDrawings } from "@orbis/core/drawing";
import { parseWikiLinks, titleKey, touchOnTextEdit, wikiLinkRe } from "@orbis/core/model";
import { FilePlus } from "lucide-react";
import { useEffect, useRef } from "react";
import { yCollab, yUndoManagerKeymap } from "y-codemirror.next";
import * as Y from "yjs";
import { replica } from "../accounts";
import { drawingEmbedHTML, hydrateDrawings } from "../drawing/Drawing";
import { files } from "../files";
import { tr } from "../i18n";
import { repo } from "../repo";
import { moveBy } from "./editor/blocks";
import { imageMenu, oneEmbedPerLine } from "./editor/embeds";
import { blockHandles } from "./editor/handles";
import { links, refreshEmbeds } from "./editor/links";
import { livePreview } from "./editor/livePreview";
import {
	editorNode,
	editorSpace,
	mentionCompletion,
	onSlashFiles,
	pageOption,
	slashCompletion,
	slashRender,
} from "./editor/slash";
import { tables } from "./editor/tables";
import { formatKeymap, formatToolbar } from "./editor/toolbar";
import { notify } from "./feedback";
import { openLightbox } from "./Lightbox";
import { embedHTML, hydrateFiles } from "./Markdown";
import { kindHint, linkInner, placeHint } from "./text";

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
	{ tag: t.link, color: "var(--focus)" },
	{ tag: t.url, color: "var(--muted-foreground)" },
	{ tag: t.quote, color: "inherit" },
	{ tag: t.list, color: "inherit" },
	{ tag: t.contentSeparator, color: "var(--faint)" },
]);

/** Must render like embeds in read-only Markdown. */
class EmbedWidget extends WidgetType {
	constructor(readonly html: string) {
		super();
	}
	override eq(o: EmbedWidget) {
		return o.html === this.html;
	}
	toDOM(view: EditorView) {
		const wrap = document.createElement("div");
		wrap.className = "cm-embed";
		wrap.innerHTML = this.html;
		hydrateFiles(wrap);
		hydrateDrawings(wrap);
		wrap.addEventListener("click", (e) => {
			const img = (e.target as HTMLElement).closest<HTMLImageElement>(".embed-img img");
			if (!img) return;
			e.preventDefault();
			const ids = embeddedImages(view.state);
			openLightbox(ids, ids.indexOf(img.dataset.id!));
		});
		// the desktop app has no menu of its own on a right click, and the browser's copies the small copy shown
		wrap.addEventListener("contextmenu", (e) => {
			const img = (e.target as HTMLElement).closest<HTMLImageElement>(".embed-img img");
			if (!img?.dataset.id) return;
			e.preventDefault();
			imageMenu(img.dataset.id, { left: e.clientX, top: e.clientY + 4 }).focusFirst();
		});
		return wrap;
	}
	override ignoreEvent() {
		return true;
	}
}

/** In text order, so the full view can page through them. */
function embeddedImages(state: EditorState): string[] {
	const out: string[] = [];
	for (const link of parseWikiLinks(state.doc.toString())) {
		const id = link.embed ? repo.resolveTitle(link.target) : undefined;
		if (id && repo.get(id)?.file?.filetype === "image") out.push(id);
	}
	return out;
}

/**
 * Embedded files show as blocks. A line of nothing but embeds becomes them, so no empty line sits
 * above the card; one with text as well keeps its text and shows them below it.
 */
function imageDecos(state: EditorState): DecorationSet {
	const builder = new RangeSetBuilder<Decoration>();
	const text = state.doc;
	for (let i = 1; i <= text.lines; i++) {
		const line = text.line(i);
		if (!line.text.includes("![[")) continue;
		const links = parseWikiLinks(line.text);
		const html: string[] = [];
		for (const link of links) {
			const id = link.embed ? repo.resolveTitle(link.target) : undefined;
			const item = id ? repo.get(id) : undefined;
			if (item?.file && !item.deleted) html.push(embedHTML(item, link.size));
		}
		if (!html.length) continue;
		const whole = html.length === links.length && !line.text.replace(wikiLinkRe(), "").trim();
		const widget = new EmbedWidget(html.join(""));
		if (whole) builder.add(line.from, line.to, Decoration.replace({ widget, block: true }));
		else builder.add(line.to, line.to, Decoration.widget({ widget, block: true, side: 1 }));
	}
	return builder.finish();
}

const images = StateField.define<DecorationSet>({
	create: imageDecos,
	update: (deco, tr) =>
		tr.docChanged || tr.effects.some((e) => e.is(refreshEmbeds)) ? imageDecos(tr.state) : deco,
	// a line drawn as its files is one piece, like a drawing
	provide: (f) => [
		EditorView.decorations.from(f),
		EditorView.atomicRanges.of((view) => view.state.field(f)),
	],
});

/** The replica of the text's workspace. */
const repoOf = (state: EditorState) => {
	const space = state.facet(editorSpace);
	return space ? replica(space).repo : repo;
};

/** The note's drawing blocks (```excalidraw fences), each drawn in place of its fence. */
function drawingDecos(state: EditorState): DecorationSet {
	const builder = new RangeSetBuilder<Decoration>();
	const note = state.facet(editorNode);
	if (!note) return builder.finish();
	const space = state.facet(editorSpace);
	const drawings = repoOf(state).get(note)?.drawings;
	for (const b of findDrawings(state.doc.toString()))
		builder.add(
			b.from,
			b.to,
			Decoration.replace({
				widget: new EmbedWidget(drawingEmbedHTML(note, b.id, drawings?.[b.id], space)),
				block: true,
			}),
		);
	return builder.finish();
}

const drawingBlocks = StateField.define<DecorationSet>({
	create: drawingDecos,
	update: (deco, tr) =>
		tr.docChanged || tr.effects.some((e) => e.is(refreshEmbeds)) ? drawingDecos(tr.state) : deco,
	// a diagram's block is one piece: arrows and Backspace never enter the fence hidden behind it
	provide: (f) => [
		EditorView.decorations.from(f),
		EditorView.atomicRanges.of((view) => view.state.field(f)),
	],
});

/**
 * What the note's drawings and embedded files show, so drawing on one redraws its block and a
 * file's preview shows once it is made.
 */
function embedsKey(state: EditorState): string {
	const note = state.facet(editorNode);
	const drawings = note ? repoOf(state).get(note)?.drawings : undefined;
	const keys = Object.entries(drawings ?? {}).map(([id, d]) => `${id}:${d.version}`);
	for (const link of parseWikiLinks(state.doc.toString())) {
		const file = link.embed ? repo.get(repo.resolveTitle(link.target) ?? "")?.file : undefined;
		if (file) keys.push(`${link.target}:${file.thumb ?? ""}:${file.pages ?? ""}`);
	}
	return keys.join("|");
}

const LINK_HITS = 40;

const linkCompletion =
	(selfId?: string) =>
	(ctx: CompletionContext): CompletionResult | null => {
		const match = ctx.matchBefore(/\[\[[^\]\n]*$/);
		if (!match) return null;
		const query = match.text.slice(2);
		const close = ctx.state.sliceDoc(ctx.pos, ctx.pos + 2) === "]]" ? "" : "]]";
		const hits = (
			query.trim()
				? repo.search(query, LINK_HITS)
				: [...repo.live()].sort((a, b) => b.updated - a.updated).slice(0, LINK_HITS)
		).filter((hit) => hit.id !== selfId);
		const ix = repo.index();
		const options: Completion[] = hits.map((hit) =>
			pageOption({
				label: hit.title,
				hint: kindHint(hit, ix),
				place: placeHint(hit, ix),
				apply: linkInner(hit, ix) + close,
				boost: hit.title.toLowerCase().startsWith(query.toLowerCase()) ? 10 : 0,
			}),
		);
		if (query.trim() && !hits.some((h) => h.title.toLowerCase() === titleKey(query)))
			options.push(
				pageOption({
					label: query.trim(),
					hint: tr("editor.newLink"),
					apply: query.trim() + close,
					boost: -10,
					icon: FilePlus,
				}),
			);
		return { from: match.from + 2, options, filter: false };
	};

function localStamp(d = new Date()) {
	const pad = (n: number) => String(n).padStart(2, "0");
	return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}-${pad(d.getHours())}-${pad(d.getMinutes())}-${pad(d.getSeconds())}`;
}

/** Pasted screenshots all arrive as "image.png", so they get a dated name instead. */
function uploadName(f: File): string {
	if (f.name && f.name !== "image.png") return f.name;
	const ext = (f.type.split("/")[1] || "png").replace("jpeg", "jpg");
	return `${tr("editor.pastedImage")} ${localStamp()}.${ext}`;
}

/**
 * Each file goes in as an embed on a line of its own at `pos`, the next one below it. A line
 * follows the last one, so writing goes on below the card.
 */
async function insertFiles(view: EditorView, list: File[], pos: number, atCursor = false) {
	let at = pos;
	for (const f of list) {
		const name = uploadName(f);
		try {
			const res = await files.add(f, name, { parent: undefined });
			const { doc } = view.state;
			at = Math.min(at, doc.length);
			const line = doc.lineAt(at);
			const before = line.from < at ? "\n" : "";
			const after = at < line.to || line.to === doc.length ? "\n" : "";
			const link = `![[${res.name}]]`;
			const end = at + before.length + link.length;
			view.dispatch({
				changes: { from: at, insert: before + link + after },
				// at the cursor (paste, the file picker) writing goes on below the card, on the line
				// inserted with it or there already
				selection: atCursor ? { anchor: end + 1 } : undefined,
			});
			at = end;
		} catch (e) {
			console.error(e);
			notify.error(tr("editor.fileFailed"));
		}
	}
}

/** Where files dropped at the pointer go: below the line there, above all text from higher up. */
function dropFiles(view: EditorView, e: DragEvent) {
	const list = [...(e.dataTransfer?.files ?? [])];
	if (!list.length) return false;
	e.preventDefault();
	const above = e.clientY < view.contentDOM.getBoundingClientRect().top;
	const pos = view.posAtCoords({ x: e.clientX, y: e.clientY }, false);
	insertFiles(view, list, above ? 0 : view.state.doc.lineAt(pos).to);
	return true;
}

const fileHandlers = EditorView.domEventHandlers({
	paste(e, view) {
		const list = [...(e.clipboardData?.files ?? [])];
		if (!list.length) return false;
		e.preventDefault();
		insertFiles(view, list, view.state.selection.main.head, true);
		return true;
	},
	drop: (e, view) => dropFiles(view, e),
});

/**
 * Files dragged anywhere over `area` (the page around the text) drop into the text, at the line
 * nearest the pointer, instead of the browser opening them.
 */
export function acceptFileDrops(view: EditorView, area: HTMLElement) {
	const files = (e: DragEvent) => !view.state.readOnly && !!e.dataTransfer?.types.includes("Files");
	const over = (e: DragEvent) => {
		if (!files(e)) return;
		e.preventDefault();
		e.dataTransfer!.dropEffect = "copy";
	};
	// the text's own handler has taken a drop on the text
	const drop = (e: DragEvent) => !e.defaultPrevented && files(e) && dropFiles(view, e);
	area.addEventListener("dragover", over);
	area.addEventListener("drop", drop);
	return () => {
		area.removeEventListener("dragover", over);
		area.removeEventListener("drop", drop);
	};
}

export function insertFilesAtCursor(view: EditorView, list: File[]) {
	return insertFiles(view, list, view.state.selection.main.head, true);
}
onSlashFiles(insertFilesAtCursor);

function endQuote(view: EditorView) {
	const { state } = view;
	const sel = state.selection.main;
	const line = state.doc.lineAt(sel.head);
	const atEndOfEmptyQuote = sel.empty && /^\s*>\s*$/.test(line.text) && sel.head === line.to;
	if (!atEndOfEmptyQuote) return false;
	view.dispatch({ changes: { from: line.from, to: line.to, insert: "" } });
	return true;
}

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
				// ⌘⇧↑/↓ move the block as in Notion, ⌥↑/↓ (default keymap) the line
				{
					key: "Mod-Shift-ArrowUp",
					run: (v) => {
						moveBy(v, v.state.selection.main.head, -1);
						return true;
					},
				},
				{
					key: "Mod-Shift-ArrowDown",
					run: (v) => {
						moveBy(v, v.state.selection.main.head, 1);
						return true;
					},
				},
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
			images,
			oneEmbedPerLine,
			drawingBlocks,
			autocompletion({
				override: [linkCompletion(nodeId), slashCompletion, mentionCompletion(nodeId)],
				icons: false,
				addToOptions: [slashRender],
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
		let embeds = embedsKey(view.state);
		const stopEmbeds = repoOf(view.state).subscribe(() => {
			const next = embedsKey(view.state);
			if (next === embeds) return;
			embeds = next;
			view.dispatch({ effects: refreshEmbeds.of(null) });
		});
		if (autoFocus) view.focus();
		onView?.(view);
		return () => {
			onView?.(null);
			viewRef.current = null;
			view.destroy();
			undoManager.destroy();
			stopTouch();
			stopEmbeds();
		};
	}, [doc]);
	return <div className={minHeight} ref={host} />;
}
