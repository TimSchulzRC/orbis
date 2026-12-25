// Embedded files and drawings in the text: each one is a block of its own, and an image can be copied.

import {
	ChangeSet,
	EditorState,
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
import { findDrawings } from "@orbis/core/drawing";
import { parseWikiLinks, type WikiLink, wikiLinkRe } from "@orbis/core/links";
import { ClipboardCopy } from "lucide-react";
import { drawingEmbedHTML, hydrateDrawings } from "../../drawing/Drawing";
import { files } from "../../files";
import { tr } from "../../i18n";
import { repo } from "../../repo";
import { notify } from "../feedback";
import { openLightbox } from "../Lightbox";
import { embedHTML, hydrateFiles } from "../Markdown";
import { editorNode, editorSpace, repoOf } from "./context";
import { el } from "./dom";
import { showMenu } from "./menu";

const embeddedItem = (link: WikiLink) =>
	link.embed ? repo.get(repo.resolveTitle(link.target)) : undefined;

/** The ids of the images `text` shows, in its order. */
const embeddedImages = (text: string) =>
	parseWikiLinks(text).flatMap((link) => {
		const item = embeddedItem(link);
		return item?.file?.filetype === "image" ? [item.id] : [];
	});

/** Must render like embeds in read-only Markdown. */
class EmbedWidget extends WidgetType {
	constructor(readonly html: string) {
		super();
	}
	override eq(o: EmbedWidget) {
		return o.html === this.html;
	}
	toDOM(view: EditorView) {
		const wrap = el("div", "cm-embed");
		wrap.innerHTML = this.html;
		hydrateFiles(wrap);
		hydrateDrawings(wrap);
		// a picture that loads right after a change grows its block unseen by CodeMirror, and the block
		// handles would stand beside another line
		wrap.addEventListener("load", () => view.requestMeasure(), true);
		const onImage = (type: "click" | "contextmenu", run: (id: string, e: MouseEvent) => void) =>
			wrap.addEventListener(type, (e) => {
				const img = (e.target as HTMLElement).closest<HTMLImageElement>(".embed-img img");
				if (!img?.dataset.id) return;
				e.preventDefault();
				run(img.dataset.id, e);
			});
		// the full view pages through all images of the text
		onImage("click", (id) => openLightbox(embeddedImages(view.state.doc.toString()), id));
		// the desktop app has no menu of its own on a right click, and the browser's copies the small copy shown
		onImage("contextmenu", (id, e) =>
			showMenu({ left: e.clientX, top: e.clientY + 4 }, [
				{ entries: [copyImageEntry(id)] },
			]).focusFirst(),
		);
		return wrap;
	}
	override ignoreEvent() {
		return true;
	}
}

/**
 * Embedded files show as blocks. A line of nothing but embeds becomes them, so no empty line sits
 * above the card; one with text as well keeps its text and shows them below it.
 */
function fileBlocks(state: EditorState): DecorationSet {
	const builder = new RangeSetBuilder<Decoration>();
	const text = state.doc;
	for (let i = 1; i <= text.lines; i++) {
		const line = text.line(i);
		if (!line.text.includes("![[")) continue;
		const links = parseWikiLinks(line.text);
		const html: string[] = [];
		for (const link of links) {
			const item = embeddedItem(link);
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

/** The note's drawing blocks (```excalidraw fences), each drawn in place of its fence. */
function drawingBlocks(state: EditorState): DecorationSet {
	const note = state.facet(editorNode);
	if (!note) return Decoration.none;
	const space = state.facet(editorSpace);
	const drawings = repoOf(state).get(note)?.drawings;
	return Decoration.set(
		findDrawings(state.doc.toString()).map((b) => {
			const widget = new EmbedWidget(drawingEmbedHTML(note, b.id, drawings?.[b.id], space));
			return Decoration.replace({ widget, block: true }).range(b.from, b.to);
		}),
	);
}

/** An embedded item changed elsewhere (a drawing was drawn on, one just made got its place in the index). */
export const refreshEmbeds = StateEffect.define<null>();

const blockField = (build: (state: EditorState) => DecorationSet) =>
	StateField.define<DecorationSet>({
		create: build,
		update: (deco, t) =>
			t.docChanged || t.effects.some((e) => e.is(refreshEmbeds)) ? build(t.state) : deco,
		// each block is one piece: arrows and Backspace never enter the Markdown hidden behind it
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
		const file = embeddedItem(link)?.file;
		if (file) keys.push(`${link.target}:${file.thumb ?? ""}:${file.pages ?? ""}`);
	}
	return keys.join("|");
}

const refresher = ViewPlugin.define((view) => {
	let shown = embedsKey(view.state);
	const destroy = repoOf(view.state).subscribe(() => {
		const next = embedsKey(view.state);
		if (next === shown) return;
		shown = next;
		view.dispatch({ effects: refreshEmbeds.of(null) });
	});
	return { destroy };
});

/** Where a line of nothing but two or more embeds needs a line break, one before each embed after the first. */
function breaksIn(text: string, from: number): { from: number; to: number; insert: string }[] {
	if (!text.includes("![[")) return [];
	const found = [...text.matchAll(wikiLinkRe())];
	if (found.length < 2 || found.some((m) => m[1] !== "!")) return [];
	if (text.replace(wikiLinkRe(), "").trim()) return [];
	return found.slice(1).map((m, i) => {
		const prev = found[i]!;
		return { from: from + prev.index + prev[0].length, to: from + m.index, insert: "\n" };
	});
}

/**
 * Embeds put next to each other by an edit (Backspace at the start of an image's line, text pasted
 * in) go back onto lines of their own, so each one stays its own block.
 */
const oneEmbedPerLine = EditorState.transactionFilter.of((t) => {
	if (!t.docChanged || !(t.isUserEvent("input") || t.isUserEvent("delete"))) return t;
	const changes: { from: number; to: number; insert: string }[] = [];
	const seen = new Set<number>();
	t.changes.iterChangedRanges((_fa, _ta, from, to) => {
		const last = t.newDoc.lineAt(to).number;
		for (let n = t.newDoc.lineAt(from).number; n <= last; n++) {
			if (seen.has(n)) continue;
			seen.add(n);
			const line = t.newDoc.line(n);
			changes.push(...breaksIn(line.text, line.from));
		}
	});
	if (!changes.length) return t;
	// the cursor stays on its side of the restored line break: a second Backspace (or Delete) would
	// otherwise take the image beyond it
	const split = ChangeSet.of(changes, t.newDoc.length);
	const side = t.isUserEvent("delete.forward") ? -1 : 1;
	return [t, { changes: split, selection: t.newSelection.map(split, side), sequential: true }];
});

/** The clipboard takes images as PNG only, so any other format is drawn into one first. */
async function asPng(blob: Blob): Promise<Blob> {
	if (blob.type === "image/png") return blob;
	const bitmap = await createImageBitmap(blob);
	const canvas = document.createElement("canvas");
	canvas.width = bitmap.width;
	canvas.height = bitmap.height;
	canvas.getContext("2d")!.drawImage(bitmap, 0, 0);
	bitmap.close();
	return new Promise((resolve, reject) =>
		canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("no PNG"))), "image/png"),
	);
}

/** The original file, not the smaller copy shown in the text. */
async function copyImage(id: string) {
	const file = repo.get(id)?.file;
	if (!file) return;
	const png = files.content(file.hash).then((blob) => {
		if (!blob) throw new Error(`no content for ${file.hash}`);
		return asPng(blob.type ? blob : new Blob([blob], { type: file.mime }));
	});
	try {
		// the item gets the content as a promise: Safari copies only within the click itself
		await navigator.clipboard.write([new ClipboardItem({ "image/png": png })]);
		notify(tr("editor.imageCopied"));
	} catch (e) {
		console.error(e);
		notify.error(tr("editor.copyFailed"));
	}
}

/** The image on the line at `pos`, if the line holds one. */
export const imageOnLine = (state: EditorState, pos: number): string | undefined =>
	embeddedImages(state.doc.lineAt(pos).text)[0];

export const copyImageEntry = (id: string) => ({
	label: tr("editor.copyImage"),
	icon: ClipboardCopy,
	run: () => void copyImage(id),
});

export const embeds: Extension = [
	blockField(fileBlocks),
	oneEmbedPerLine,
	blockField(drawingBlocks),
	refresher,
];
