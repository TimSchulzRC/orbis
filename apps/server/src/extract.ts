// Text from file contents, for search and for agents (`get`). Kept beside the content on the
// server; the file's `text` (synced) holds only its start. No programs and no extra packages:
//
//   Word, PowerPoint, Excel and OpenDocument: their text
//   ZIP and archives built on it (jar …): the list of entries
//   PDF: the pages' text and the files embedded in it (Factur-X/ZUGFeRD/XRechnung XML)
//   Outlook .msg: the readable strings in it
//   anything else that decodes as text (UTF-8, UTF-16 with BOM, else Windows-1252): the text,
//   HTML without its tags
import { officeText } from "./extract/office";
import { pdfText } from "./extract/pdf";
import { decodeText, htmlText, oleStrings, startsWith, TEXT_MAX } from "./extract/text";
import { Zip } from "./extract/zip";

/** The start of a text in the file's facts, which sync to every device (preview, offline search). */
export const FACTS_TEXT = 4_000;
/** What is read of a text file. */
const TEXT_READ = 1024 * 1024;
/** What is read of an Outlook message. */
const MSG_READ = 16 * 1024 * 1024;

/** What of a text goes into the facts; a cut one ends in "\n…" like a text cut at TEXT_MAX. */
export const factsText = (text: string) =>
	text.length > FACTS_TEXT ? `${text.slice(0, FACTS_TEXT).trimEnd()}\n…` : text;

/** The mark stored in a file's facts once this content was read. */
export const extractMark = (hash: string) => hash.slice(0, 16);

const cap = (s: string) => {
	const t = s
		.replace(/\r\n?/g, "\n")
		.replace(/[ \t]+\n/g, "\n")
		.replace(/\n{3,}/g, "\n\n")
		.trim();
	return t.length > TEXT_MAX ? `${t.slice(0, TEXT_MAX)}\n…` : t || undefined;
};

/** Text of the file at `path`; nothing for formats without text (images, audio, binaries). */
export async function extractText(
	path: string,
	name: string,
): Promise<{ text?: string; pages?: number }> {
	const file = Bun.file(path);
	const bytes = async (max: number) => new Uint8Array(await file.slice(0, max).arrayBuffer());
	const head = await bytes(8);
	const ext = name.toLowerCase().split(".").pop() ?? "";
	// %PDF, PK (a ZIP, also an empty one), an OLE file
	if (startsWith(head, [0x25, 0x50, 0x44, 0x46])) {
		const pdf = await pdfText(path);
		return { ...pdf, text: cap(pdf.text) };
	}
	if (startsWith(head, [0x50, 0x4b, 0x03, 0x04]) || startsWith(head, [0x50, 0x4b, 0x05, 0x06])) {
		const zip = await Zip.open(path);
		return zip ? { text: cap((await officeText(zip)) ?? zip.listing()) } : {};
	}
	if (startsWith(head, [0xd0, 0xcf, 0x11, 0xe0]))
		return ext === "msg" ? { text: cap(oleStrings(await bytes(MSG_READ))) } : {};
	const text = decodeText(await bytes(TEXT_READ), file.size > TEXT_READ);
	if (text === undefined) return {};
	const html = /^x?html?$/.test(ext) || /^\s*(<!doctype html|<html)/i.test(text.slice(0, 500));
	return { text: cap(html ? htmlText(text) : text) };
}
