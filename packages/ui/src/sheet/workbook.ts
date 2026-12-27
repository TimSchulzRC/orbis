// An Excel workbook (xlsx, xlsm, xltx, xltm) read on the device to view it: its sheets with the
// values Excel saved, number formats, merged cells, column widths, row heights, frozen panes,
// fonts, fills and alignment. Formulas are shown, not calculated. Charts, pictures and comments
// are left out. A sheet is read when it is opened.

import { type CellStyle, readStyles, themeColors } from "./styles";
import { openZip } from "./unzip";
import { emptySheet, readSheet, readStrings, type SheetData } from "./worksheet";
import { attr, firstTag, isOn, tags } from "./xml";

export interface SheetInfo {
	name: string;
	hidden: boolean;
	/** A sheet with cells, or a chart on a sheet of its own (not shown). */
	kind: "cells" | "chart";
	path?: string;
}

export interface Workbook {
	sheets: SheetInfo[];
	/** The sheet open when the file was saved. */
	active: number;
	styles: CellStyle[];
	date1904: boolean;
	/** The sheet's cells; read once, then kept. Undefined when its part can't be read. */
	sheet(index: number): Promise<SheetData | undefined>;
}

/** What a part refers to, as its .rels file lists it. */
interface Relationship {
	id: string;
	type: string;
	target: string;
}

/** The relationships in a .rels file; `dir` is the folder of the part they belong to. */
const relationships = (xml: string | undefined, dir: string): Relationship[] =>
	tags(xml ?? "", "Relationship").map((a) => ({
		id: attr(a, "Id") ?? "",
		type: attr(a, "Type") ?? "",
		target: resolve(dir, attr(a, "Target") ?? ""),
	}));

/** A relationship's target relative to the folder of the part that names it. */
function resolve(dir: string, target: string): string {
	if (target.startsWith("/")) return target.slice(1);
	const out: string[] = [];
	for (const p of (dir + target).split("/")) {
		if (p === "..") out.pop();
		else if (p !== ".") out.push(p);
	}
	return out.join("/");
}

/** A worksheet part: its first element, after the declaration and comments, is <worksheet>. */
const WORKSHEET_ROOT = /^\s*(?:<\?[^>]*\?>\s*)?(?:<!--[\s\S]*?-->\s*)*<(?:\w+:)?worksheet\b/;

/**
 * Reads a workbook's parts list, sheets and styles. Undefined when the bytes are not an xlsx (an
 * old .xls, an encrypted file, a ZIP without a workbook). `formatOf` gives a built-in number
 * format's code.
 */
export async function readWorkbook(
	bytes: Uint8Array,
	formatOf: (id: number) => string,
): Promise<Workbook | undefined> {
	const text = openZip(bytes);
	if (!text) return undefined;
	const ofType = (rels: Relationship[], type: string) =>
		rels.find((r) => r.type.endsWith(type))?.target;
	const bookPath =
		ofType(relationships(await text("_rels/.rels"), ""), "/officeDocument") || "xl/workbook.xml";
	const book = await text(bookPath);
	if (!book) return undefined;
	const dir = bookPath.slice(0, bookPath.lastIndexOf("/") + 1);
	const rels = relationships(await text(`${dir}_rels/${bookPath.slice(dir.length)}.rels`), dir);

	const theme = themeColors(await text(ofType(rels, "/theme") ?? `${dir}theme/theme1.xml`));
	const { styles, baseSize } = readStyles(
		await text(ofType(rels, "/styles") ?? `${dir}styles.xml`),
		theme,
		formatOf,
	);
	const sheets = tags(book, "sheet").map((a, i): SheetInfo => {
		const id = /(?:^|\s)\w+:id\s*=\s*"([^"]*)"/.exec(a)?.[1] ?? attr(a, "id");
		const rel = rels.find((r) => r.id === id);
		const state = attr(a, "state");
		return {
			name: attr(a, "name") ?? `Sheet${i + 1}`,
			hidden: state === "hidden" || state === "veryHidden",
			kind: rel && /chartsheet/i.test(rel.type + rel.target) ? "chart" : "cells",
			path: rel?.target,
		};
	});

	let strings: string[] | undefined;
	const load = async (info: SheetInfo | undefined): Promise<SheetData | undefined> => {
		if (info?.kind === "chart") return emptySheet();
		const xml = info?.path ? await text(info.path) : undefined;
		if (!xml || !WORKSHEET_ROOT.test(xml.slice(0, 4096))) return undefined;
		strings ??= readStrings(
			await text(ofType(rels, "/sharedStrings") ?? `${dir}sharedStrings.xml`),
		);
		return readSheet(xml, strings, styles, baseSize);
	};
	const loaded = new Map<number, Promise<SheetData | undefined>>();
	const activeTab = Number(attr(firstTag(book, "workbookView"), "activeTab") ?? 0);
	return {
		sheets,
		active: sheets[activeTab] ? activeTab : 0,
		styles,
		date1904: isOn(attr(firstTag(book, "workbookPr"), "date1904")),
		sheet(index) {
			let sheet = loaded.get(index);
			if (!sheet) {
				sheet = load(sheets[index]).catch((e: unknown): undefined => {
					console.warn("worksheet not readable", e);
				});
				loaded.set(index, sheet);
			}
			return sheet;
		},
	};
}
