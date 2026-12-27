// One worksheet: its cells with their values and formulas, and its layout.

import { localName, sharedStrings, XML_TOKEN } from "@orbis/core/ooxml";
import { MAX_COLS, MAX_ROWS, parseRange, parseRef, type Range, shiftFormula } from "./refs";
import type { CellStyle } from "./styles";
import { attr, decode, isOn, quickAttr, unescapeX } from "./xml";

/** Cells read per sheet at most; the rest is cut (`cut`). */
const CELL_MAX = 2_000_000;

export type CellValue =
	| { t: "n"; v: number }
	| { t: "s"; v: string }
	| { t: "b"; v: boolean }
	| { t: "e"; v: string };

export type Cell = CellValue & {
	/** Index into the workbook's styles. */
	s: number;
	/** The formula, without "=". */
	f?: string;
};

/** A cell that shows nothing: at most its fill. */
export const isBlank = (cell: Cell | undefined) => !cell || (cell.t === "s" && cell.v === "");

export interface SheetData {
	/** Rows and columns up to the last cell or merge that holds something. */
	rows: number;
	cols: number;
	/** cells[row][col], both from 0. */
	cells: (Cell | undefined)[][];
	merges: Range[];
	/** Column widths in pixels (0: hidden); the default for the rest. */
	widths: Map<number, number>;
	defaultWidth: number;
	/** Row heights in pixels (0: hidden); the default for the rest. */
	heights: Map<number, number>;
	defaultHeight: number;
	/** Rows and columns frozen at the top and left. */
	frozen: { rows: number; cols: number };
	/** More cells than CELL_MAX: the rest is left out. */
	cut: boolean;
}

export const emptySheet = (): SheetData => ({
	rows: 0,
	cols: 0,
	cells: [],
	merges: [],
	widths: new Map(),
	defaultWidth: 64,
	heights: new Map(),
	defaultHeight: 20,
	frozen: { rows: 0, cols: 0 },
	cut: false,
});

/** The workbook's shared strings, which cells name by their index. */
export const readStrings = (xml: string | undefined) =>
	xml ? sharedStrings(xml, decode).map(unescapeX) : [];

/** Column width in characters → pixels (Calibri 11: a digit is 7 px wide). */
const widthPx = (chars: number) => Math.round(chars * 7);
/** Points → pixels. */
const pointsPx = (pt: number) => Math.round((pt * 4) / 3);

export function readSheet(
	xml: string,
	strings: string[],
	styles: CellStyle[],
	baseSize: number,
): SheetData {
	const sheet: SheetData = { ...emptySheet(), defaultHeight: pointsPx(baseSize * 1.36) || 20 };
	let count = 0;
	/** The row being read; -1 outside of one. */
	let r = -1;
	let nextRow = 0;
	let nextCol = 0;
	/** The cell being read. */
	let cell: { c: number; type: string; style: number; shared?: string } | undefined;
	let value: string | undefined;
	let formula: string | undefined;
	/** How deep the text is in the cell's elements: value, formula, inline string with its runs. */
	const depth = { v: 0, f: 0, is: 0, t: 0, rPh: 0 };
	const sharedFormulas = new Map<string, { f: string; r: number; c: number }>();

	const startCell = (attrs: string | undefined) => {
		const at = parseRef(quickAttr(attrs, "r") ?? "");
		if (at && r < 0) r = at.r;
		cell = {
			c: at?.c ?? nextCol,
			type: quickAttr(attrs, "t") ?? "n",
			style: Number(quickAttr(attrs, "s") ?? 0),
		};
		value = undefined;
		formula = undefined;
	};
	const endCell = ({ c, type, style, shared }: NonNullable<typeof cell>) => {
		cell = undefined;
		nextCol = c + 1;
		if (r < 0 || r >= MAX_ROWS || c >= MAX_COLS) return;
		if (shared !== undefined) {
			// the first cell has the formula, the others only its number
			const first = sharedFormulas.get(shared);
			if (formula) sharedFormulas.set(shared, { f: formula, r, c });
			else if (first) formula = shiftFormula(first.f, r - first.r, c - first.c);
		}
		const read = toValue(type, value, strings);
		const visible = style > 0 && (styles[style]?.fill || styles[style]?.color);
		if (!read && !formula && !visible) return;
		if (count >= CELL_MAX) {
			sheet.cut = true;
			return;
		}
		count++;
		// toValue made a new object: it takes the style and formula itself
		const out = (read ?? { t: "s", v: "" }) as Cell;
		out.s = style;
		if (formula) out.f = formula;
		sheet.cells[r] ??= [];
		sheet.cells[r]![c] = out;
		if (read || formula) {
			sheet.rows = Math.max(sheet.rows, r + 1);
			sheet.cols = Math.max(sheet.cols, c + 1);
		}
	};
	const startRow = (attrs: string | undefined) => {
		const nr = attr(attrs, "r");
		r = nr ? Number(nr) - 1 : nextRow;
		nextRow = r + 1;
		nextCol = 0;
		const height = attr(attrs, "ht");
		if (isOn(attr(attrs, "hidden"))) sheet.heights.set(r, 0);
		else if (height && (Number(height) > 0 || isOn(attr(attrs, "customHeight")))) {
			const px = pointsPx(Number(height));
			if (px !== sheet.defaultHeight) sheet.heights.set(r, px);
		}
	};

	// by the pattern itself, not xmlTokens: a sheet has millions of tokens
	const re = new RegExp(XML_TOKEN);
	for (let m = re.exec(xml); m; m = re.exec(xml)) {
		if (!m[2]) {
			const text = m[5] ?? (m[6] && decode(m[6]));
			if (text === undefined) continue; // a comment or declaration
			if (depth.v) value = (value ?? "") + text;
			else if (depth.f) formula = (formula ?? "") + text;
			else if (depth.is && depth.t && !depth.rPh) value = (value ?? "") + text;
			continue;
		}
		const tag = localName(m[2]);
		const attrs = m[3];
		const close = m[1] === "/";
		const self = m[4] === "/";
		if (tag === "c") {
			if (!close) startCell(attrs);
			if ((close || self) && cell) endCell(cell);
		} else if (tag === "row") {
			if (!close) startRow(attrs);
			if (close || self) r = -1;
		} else if (cell) {
			if (tag === "f" && !close && attr(attrs, "t") === "shared") cell.shared = attr(attrs, "si");
			if (!self && tag in depth) depth[tag as keyof typeof depth] += close ? -1 : 1;
		} else if (!close) readLayout(tag, attrs, sheet);
	}
	// a merge reaches as far as the data
	for (const m of sheet.merges)
		if (!isBlank(sheet.cells[m.r1]?.[m.c1])) {
			sheet.rows = Math.max(sheet.rows, m.r2 + 1);
			sheet.cols = Math.max(sheet.cols, m.c2 + 1);
		}
	return sheet;
}

/** What a start tag outside the cells says about the sheet's layout. */
function readLayout(tag: string, attrs: string | undefined, sheet: SheetData) {
	const number = (name: string) => Number(attr(attrs, name) ?? 0);
	if (tag === "mergeCell") {
		const range = parseRange(attr(attrs, "ref") ?? "");
		if (range && range.r2 < MAX_ROWS && range.c2 < MAX_COLS) sheet.merges.push(range);
	} else if (tag === "col") {
		const min = number("min") - 1;
		const max = Math.min(number("max"), MAX_COLS) - 1;
		const hidden = isOn(attr(attrs, "hidden"));
		// a range up to the last column usually only styles the rest of the sheet
		if (min < 0 || max - min > 2000 || (!hidden && attr(attrs, "width") === undefined)) return;
		const px = hidden ? 0 : widthPx(number("width"));
		for (let c = min; c <= max; c++) sheet.widths.set(c, px);
	} else if (tag === "sheetFormatPr") {
		const width = attr(attrs, "defaultColWidth");
		const base = attr(attrs, "baseColWidth");
		const height = attr(attrs, "defaultRowHeight");
		if (width) sheet.defaultWidth = widthPx(Number(width));
		else if (base) sheet.defaultWidth = widthPx(Number(base)) + 8;
		if (height) sheet.defaultHeight = pointsPx(Number(height));
	} else if (tag === "pane" && attr(attrs, "state")?.startsWith("frozen")) {
		const split = (name: string, max: number) =>
			Math.min(max, Math.max(0, Math.floor(number(name))));
		sheet.frozen = { rows: split("ySplit", 50), cols: split("xSplit", 20) };
	}
}

function toValue(
	type: string,
	value: string | undefined,
	strings: string[],
): CellValue | undefined {
	if (value === undefined) return undefined;
	switch (type) {
		case "s": {
			const v = strings[Number(value)];
			return v === undefined ? undefined : { t: "s", v };
		}
		case "str":
		case "inlineStr":
			return { t: "s", v: unescapeX(value) };
		case "b":
			return { t: "b", v: isOn(value) };
		case "e":
			return { t: "e", v: value };
		case "d": {
			// an ISO date: as a serial number, so its format shows it
			const ms = Date.parse(
				value.endsWith("Z") || /[+-]\d\d:\d\d$/.test(value) ? value : `${value}Z`,
			);
			if (Number.isNaN(ms)) return { t: "s", v: value };
			return { t: "n", v: ms / 86_400_000 + 25_569 };
		}
		default: {
			const n = Number(value);
			return value.trim() === "" || Number.isNaN(n) ? { t: "s", v: value } : { t: "n", v: n };
		}
	}
}
