// Embedded files in the text: each one is a block of its own, and an image can be copied.

import { ChangeSet, EditorState, type Text } from "@codemirror/state";
import type { EditorView } from "@codemirror/view";
import { wikiLinkRe } from "@orbis/core/model";
import { ClipboardCopy } from "lucide-react";
import { files } from "../../files";
import { tr } from "../../i18n";
import { repo } from "../../repo";
import { notify } from "../feedback";
import { showMenu } from "./menu";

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

function linesTouched(doc: Text, from: number, to: number) {
	const out: { from: number; text: string }[] = [];
	for (let n = doc.lineAt(from).number; n <= doc.lineAt(to).number; n++) {
		const line = doc.line(n);
		out.push({ from: line.from, text: line.text });
	}
	return out;
}

/**
 * Embeds put next to each other by an edit (Backspace at the start of an image's line, text pasted
 * in) go back onto lines of their own, so each one stays its own block.
 */
export const oneEmbedPerLine = EditorState.transactionFilter.of((t) => {
	if (!t.docChanged || !(t.isUserEvent("input") || t.isUserEvent("delete"))) return t;
	const changes: { from: number; to: number; insert: string }[] = [];
	const seen = new Set<number>();
	t.changes.iterChangedRanges((_fa, _ta, from, to) => {
		for (const line of linesTouched(t.newDoc, from, to)) {
			if (seen.has(line.from)) continue;
			seen.add(line.from);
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
export async function copyImage(id: string) {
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
export function imageOnLine(view: EditorView, pos: number): string | undefined {
	const text = view.state.doc.lineAt(pos).text;
	for (const m of text.matchAll(wikiLinkRe())) {
		if (m[1] !== "!") continue;
		const id = repo.resolveTitle(m[2]!.trim());
		if (id && repo.get(id)?.file?.filetype === "image") return id;
	}
	return undefined;
}

export const copyImageEntry = (id: string) => ({
	label: tr("editor.copyImage"),
	icon: ClipboardCopy,
	run: () => void copyImage(id),
});

/** A right click on an image in the text. */
export function imageMenu(id: string, at: { left: number; top: number }) {
	return showMenu(at, [{ entries: [copyImageEntry(id)] }]);
}
