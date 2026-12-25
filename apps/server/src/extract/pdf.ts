// A PDF's text: its pages and the files embedded in it.
/// <reference path="../pdfjs-worker.d.ts" />
import type { PDFDocumentProxy } from "pdfjs-dist/legacy/build/pdf.mjs";
import { decodeText } from "./text";
import { PART_MAX } from "./zip";

/** Pages that are read, and the characters of them that are kept. */
const PAGES_MAX = 60;
const PAGES_TEXT_MAX = 40_000;

let pdfjs: typeof import("pdfjs-dist/legacy/build/pdf.mjs") | undefined;

export async function pdfText(path: string): Promise<{ text: string; pages: number }> {
	pdfjs ??= await import("pdfjs-dist/legacy/build/pdf.mjs");
	// the worker in this process, imported here: a server compiled to one program (the desktop
	// app's) has no file pdf.js could load it from
	(globalThis as { pdfjsWorker?: unknown }).pdfjsWorker ??= await import(
		"pdfjs-dist/legacy/build/pdf.worker.mjs"
	);
	const data = new Uint8Array(await Bun.file(path).arrayBuffer());
	const task = pdfjs.getDocument({ data, disableFontFace: true, verbosity: 0 });
	try {
		const doc = await task.promise;
		const parts = [await pagesText(doc), await embeddedFiles(doc)];
		return { pages: doc.numPages, text: parts.filter(Boolean).join("\n\n") };
	} finally {
		await task.destroy();
	}
}

async function pagesText(doc: PDFDocumentProxy): Promise<string> {
	let text = "";
	for (let i = 1; i <= Math.min(doc.numPages, PAGES_MAX) && text.length < PAGES_TEXT_MAX; i++) {
		const { items } = await (await doc.getPage(i)).getTextContent();
		const line = items.map((x) => ("str" in x ? x.str : "")).join(" ");
		text += `${line.replace(/\s+/g, " ")}\n`;
	}
	return text.trim().slice(0, PAGES_TEXT_MAX);
}

/** An e-invoice's XML (Factur-X, ZUGFeRD, XRechnung) and other attachments: their list, then their texts. */
async function embeddedFiles(doc: PDFDocumentProxy): Promise<string> {
	const attachments = await doc.getAttachments().catch(() => null);
	if (!attachments?.size) return "";
	const list: string[] = [];
	const bodies: string[] = [];
	for (const [id, a] of attachments) {
		const content = a.content ?? (await doc.getAttachmentContent(id).catch(() => null));
		list.push(`${a.filename}\t${content?.length ?? 0}`);
		const inner = content && content.length <= PART_MAX ? decodeText(content) : undefined;
		if (inner?.trim()) bodies.push(`--- ${a.filename} ---\n${inner.trim()}`);
	}
	return [`Embedded files (${list.length}):\n${list.join("\n")}`, ...bodies].join("\n\n");
}
