// The text of Word, PowerPoint, Excel (docx, pptx, xlsx) and OpenDocument (odt, ods, odp) files.
import { decodeEntities, TEXT_MAX } from "./text";
import type { Zip } from "./zip";

/** Walks the tags and texts of an XML document. */
function* xmlTokens(
	xml: string,
): Generator<{ tag?: string; close?: boolean; self?: boolean; attrs?: string; text?: string }> {
	const re =
		/<(\/?)([\w:.-]+)((?:[^>"']|"[^"]*"|'[^']*')*?)(\/?)>|<!\[CDATA\[([\s\S]*?)\]\]>|<[?!][^>]*>|([^<]+)/g;
	for (const m of xml.matchAll(re)) {
		if (m[2]) yield { tag: m[2], close: !!m[1], self: !!m[4], attrs: m[3] };
		else if (m[5] !== undefined) yield { text: m[5] };
		else if (m[6] !== undefined) yield { text: decodeEntities(m[6]) };
	}
}

const attr = (attrs: string | undefined, name: string) =>
	new RegExp(`(?:^|\\s)${name}="([^"]*)"`).exec(attrs ?? "")?.[1];

/**
 * Text of WordprocessingML/DrawingML/OpenDocument: `text` tags carry the words, `para` tags end a
 * line, `cell` tags end with a tab, `tab`/`br` are what they say.
 */
function markupText(
	xml: string,
	k: { text: Set<string>; para: Set<string>; cell: Set<string>; tab: Set<string>; br: Set<string> },
): string {
	let out = "";
	let inText = 0;
	for (const t of xmlTokens(xml)) {
		if (t.text !== undefined) {
			if (inText) out += t.text;
			continue;
		}
		const tag = t.tag!;
		if (k.text.has(tag) && !t.self) inText = Math.max(0, inText + (t.close ? -1 : 1));
		if (out.length > TEXT_MAX) break; // more is cut anyway
		if (t.close || t.self) {
			if (k.para.has(tag)) out += "\n";
			else if (k.text.has(tag)) continue;
			else if (k.cell.has(tag)) out = `${out.replace(/\n$/, "")}\t`;
			else if (k.tab.has(tag)) out += "\t";
			else if (k.br.has(tag)) out += "\n";
			else if (tag === "w:tr" || tag === "a:tr" || tag === "table:table-row")
				out = `${out.replace(/\t$/, "")}\n`;
		}
	}
	return out;
}

const WORD = {
	text: new Set(["w:t", "w:delText"]),
	para: new Set(["w:p"]),
	cell: new Set(["w:tc"]),
	tab: new Set(["w:tab"]),
	br: new Set(["w:br", "w:cr"]),
};
const DRAWING = {
	text: new Set(["a:t"]),
	para: new Set(["a:p"]),
	cell: new Set(["a:tc"]),
	tab: new Set(["a:tab"]),
	br: new Set(["a:br"]),
};
const ODF = {
	text: new Set(["text:p", "text:h", "text:span", "text:a"]),
	para: new Set(["text:p", "text:h"]),
	cell: new Set(["table:table-cell"]),
	tab: new Set(["text:tab"]),
	br: new Set(["text:line-break"]),
};

/** Text of an Office or OpenDocument file; undefined for other ZIPs. */
export async function officeText(zip: Zip): Promise<string | undefined> {
	if (zip.find("word/document.xml")) return wordText(zip);
	if (zip.find("ppt/presentation.xml")) return slidesText(zip);
	if (zip.find("xl/workbook.xml")) return sheetsText(zip);
	if (
		zip.find("content.xml") &&
		/^application\/vnd\.oasis\.opendocument\./.test((await zip.text("mimetype")) ?? "")
	)
		return openDocumentText(zip);
	return undefined;
}

const parts = (zip: Zip, re: RegExp) => zip.entries.map((e) => e.name).filter((n) => re.test(n));

async function wordText(zip: Zip): Promise<string> {
	const around = parts(zip, /^word\/(header|footer|footnotes|endnotes)\d*\.xml$/);
	const texts: string[] = [];
	for (const p of ["word/document.xml", ...around]) {
		const t = markupText((await zip.text(p)) ?? "", WORD);
		if (t.trim()) texts.push(t);
		if (texts.join("").length > TEXT_MAX) break;
	}
	return texts.join("\n\n");
}

async function slidesText(zip: Zip): Promise<string> {
	const number = (name: string) => Number(/(\d+)\.xml$/.exec(name)![1]);
	const slides = parts(zip, /^ppt\/slides\/slide\d+\.xml$/).sort((a, b) => number(a) - number(b));
	const textOf = async (part: string) => markupText((await zip.text(part)) ?? "", DRAWING).trim();
	const out: string[] = [];
	for (const [i, slide] of slides.entries()) {
		if (out.join("").length > TEXT_MAX) break;
		const text = await textOf(slide);
		const notes = await textOf(slide.replace("slides/slide", "notesSlides/notesSlide"));
		out.push(`Slide ${i + 1}\n${text}${notes ? `\n\nNotes: ${notes}` : ""}`);
	}
	return out.join("\n\n");
}

/** A sheet starts with its name; repeated empty cells are left out. */
async function openDocumentText(zip: Zip): Promise<string> {
	const xml = (await zip.text("content.xml")) ?? "";
	return markupText(
		xml.replace(
			/<table:table\s[^>]*?table:name="([^"]*)"[^>]*>/g,
			(m, n: string) => `${m}<text:p>${n.replace(/</g, "&lt;")}</text:p>`,
		),
		ODF,
	);
}

/** Excel: each sheet with its name, a row per line, cells separated by tabs. */
async function sheetsText(zip: Zip): Promise<string> {
	const shared = sharedStrings((await zip.text("xl/sharedStrings.xml")) ?? "");
	const out: string[] = [];
	for (const sheet of await sheetParts(zip)) {
		const xml = sheet.path && (await zip.text(sheet.path));
		if (!xml) continue;
		out.push(`Sheet: ${sheet.name}\n${sheetRows(xml, shared).join("\n")}`);
		if (out.join("").length > TEXT_MAX) break;
	}
	return out.join("\n\n");
}

/** The workbook's table of texts; cells of the type "s" name one by its index. */
function sharedStrings(xml: string): string[] {
	const out: string[] = [];
	let cur: string | undefined;
	let inT = 0;
	let rph = 0; // phonetic runs are not part of the value
	for (const t of xmlTokens(xml)) {
		if (t.text !== undefined) {
			if (cur !== undefined && inT && !rph) cur += t.text;
		} else if (t.tag === "si") {
			if (t.close || t.self) out.push(cur ?? "");
			cur = t.close || t.self ? undefined : "";
		} else if (t.tag === "t" && !t.self) inT += t.close ? -1 : 1;
		else if (t.tag === "rPh" && !t.self) rph += t.close ? -1 : 1;
	}
	return out;
}

/** The sheets in the workbook's order, each with the part it lies in. */
async function sheetParts(zip: Zip): Promise<{ name: string; path?: string }[]> {
	const book = (await zip.text("xl/workbook.xml")) ?? "";
	const rels = (await zip.text("xl/_rels/workbook.xml.rels")) ?? "";
	const target = new Map<string, string>();
	for (const m of rels.matchAll(/<Relationship\b([^>]*)\/?>/g)) {
		const id = attr(m[1], "Id");
		const to = attr(m[1], "Target");
		if (id && to)
			target.set(id, to.startsWith("/") ? to.slice(1) : `xl/${to.replace(/^\.\//, "")}`);
	}
	return [...book.matchAll(/<sheet\b([^>]*)\/?>/g)].map((m) => ({
		name: decodeEntities(attr(m[1], "name") ?? ""),
		path: target.get(attr(m[1], "r:id") ?? ""),
	}));
}

function sheetRows(xml: string, shared: string[]): string[] {
	const rows: string[] = [];
	let size = 0;
	let row: string[] = [];
	let col = -1;
	let type = "";
	let value = "";
	let inV = 0;
	const cellText = () => {
		if (type === "s") return value && (shared[Number(value)] ?? "");
		if (type === "b") return value && (value === "1" ? "TRUE" : "FALSE");
		return value;
	};
	for (const t of xmlTokens(xml)) {
		if (t.text !== undefined) {
			if (inV) value += t.text;
		} else if (t.tag === "row") {
			if (t.close || t.self) {
				const line = row.join("\t").replace(/\t+$/, "");
				rows.push(line);
				size += line.length + 1;
				if (size > TEXT_MAX) break;
			}
			row = [];
			col = -1;
		} else if (t.tag === "c") {
			if (!t.close) {
				const ref = attr(t.attrs, "r");
				col = Math.min(ref ? colIndex(ref) : col + 1, MAX_COLUMN);
				type = attr(t.attrs, "t") ?? "";
				value = "";
			}
			if (t.close || t.self) {
				const v = cellText();
				// empty cells need no place: a far column alone pads nothing
				if (v && col < MAX_COLUMN) {
					while (row.length < col) row.push("");
					row[col] = v.replace(/[\t\n]+/g, " ");
				}
			}
		} else if ((t.tag === "v" || t.tag === "t") && !t.self) inV += t.close ? -1 : 1;
	}
	while (rows.length && !rows.at(-1)) rows.pop();
	return rows;
}

/** Excel has no more. */
const MAX_COLUMN = 16384;

/** The column of a cell reference ("C7" → 2). */
function colIndex(ref: string): number {
	let n = 0;
	for (const ch of ref.toUpperCase()) {
		const c = ch.charCodeAt(0);
		if (c < 65 || c > 90) break;
		n = n * 26 + (c - 64);
		if (n > MAX_COLUMN) return MAX_COLUMN;
	}
	return Math.max(0, n - 1);
}
