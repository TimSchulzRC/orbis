// The grid's geometry: how wide each column and how high each row is, and where they start.

import { MAX_COLS, MAX_ROWS } from "./refs";
import { cellKey, type Show } from "./selection";
import type { CellStyle } from "./styles";
import { isBlank, type SheetData } from "./worksheet";

/** Excel's 11 pt at 13 px. */
export const PX_PER_PT = 13 / 11;
/** Rows looked at to fit a column's width: the first ones, and as many spread over the rest. */
const FIT_ROWS = 2000;
const FIT_MAX = 360;
/** Lines a wrapped cell may make its row tall. */
const LINES_MAX = 12;

type TextWidth = (text: string, bold: boolean) => number;

/** Measures texts in the page's font. The font is set only when it changes: that is the slow part. */
function textRuler(): TextWidth {
	const ruler = document.createElement("canvas").getContext("2d");
	if (!ruler) return (text) => text.length * 7.5;
	const family = getComputedStyle(document.body).fontFamily || "sans-serif";
	let weight = 0;
	return (text, bold) => {
		const next = bold ? 600 : 400;
		if (next !== weight) ruler.font = `${next} 13px ${family}`;
		weight = next;
		return ruler.measureText(text).width;
	};
}

export interface CellSizes {
	width: (c: number) => number;
	height: (r: number) => number;
}

/** Each column's and row's size in pixels: the file's, else fitted to the content. */
export function cellSizes(data: SheetData, styles: CellStyle[], show: Show): CellSizes {
	// a merged cell's text has the room of the merge
	const merged = new Set(data.merges.map((m) => cellKey(m.r1, m.c1)));
	const textWidth = textRuler();
	const widths = fitWidths(data, styles, show, merged, textWidth);
	const width = (c: number) => data.widths.get(c) ?? widths.get(c) ?? data.defaultWidth;
	const heights = fitHeights(data, styles, show, merged, textWidth, width);
	return {
		width,
		height: (r) => data.heights.get(r) ?? heights.get(r) ?? data.defaultHeight,
	};
}

/**
 * Widths for columns the file gives none (exports, generated files): wide enough for their numbers
 * and for texts a filled neighbour would cut, as Excel shows "###" instead.
 */
function fitWidths(
	data: SheetData,
	styles: CellStyle[],
	show: Show,
	merged: Set<number>,
	textWidth: TextWidth,
) {
	const need = new Map<number, number>();
	const step = Math.max(1, Math.ceil((data.cells.length - FIT_ROWS) / FIT_ROWS));
	for (let r = 0; r < data.cells.length; r += r < FIT_ROWS ? 1 : step) {
		const row = data.cells[r];
		if (!row) continue;
		for (let c = 0; c < row.length; c++) {
			const cell = row[c];
			if (!cell || isBlank(cell) || data.widths.has(c) || merged.has(cellKey(r, c))) continue;
			const st = styles[cell.s];
			if (st?.wrap || st?.size) continue;
			if (cell.t === "s" && !row[c + 1]) continue; // runs on into the empty neighbour
			const longest = show(cell)
				.text.split("\n")
				.reduce((a, b) => (b.length > a.length ? b : a));
			const w = Math.ceil(textWidth(longest, !!st?.bold) + 12 + (st?.indent ?? 0) * 9);
			if (w > (need.get(c) ?? data.defaultWidth)) need.set(c, Math.min(FIT_MAX, w));
		}
	}
	return need;
}

/**
 * Heights for rows the file gives none: tall enough for larger fonts and for wrapped text, as
 * Excel fits such rows when it opens the file.
 */
function fitHeights(
	data: SheetData,
	styles: CellStyle[],
	show: Show,
	merged: Set<number>,
	textWidth: TextWidth,
	width: CellSizes["width"],
) {
	const out = new Map<number, number>();
	for (let r = 0; r < data.cells.length; r++) {
		const row = data.cells[r];
		if (!row || data.heights.has(r)) continue;
		let h = data.defaultHeight;
		for (let c = 0; c < row.length; c++) {
			const cell = row[c];
			const st = cell && styles[cell.s];
			if (!cell || !st || (!st.wrap && !st.size) || merged.has(cellKey(r, c))) continue;
			const size = st.size ?? 11;
			let lines = 1;
			if (st.wrap) {
				const room = Math.max(1, width(c) - 8);
				lines = 0;
				for (const part of show(cell).text.split("\n"))
					lines += Math.max(1, Math.ceil((textWidth(part, !!st.bold) * size) / 11 / room));
			}
			const line = size * PX_PER_PT * 1.3;
			h = Math.max(h, Math.ceil(Math.min(lines, LINES_MAX) * line + 4));
		}
		if (h !== data.defaultHeight) out.set(r, h);
	}
	return out;
}

/** `n` rows or columns, and more until they fill `room` pixels. */
function filled(n: number, size: (i: number) => number, room: number, max: number): number {
	let total = 0;
	for (let i = 0; i < n; i++) total += size(i);
	let count = n;
	while (total < room && count < max) total += size(count++);
	return count;
}

/** Where each of `n` rows or columns starts; the last entry is where they end. */
function starts(n: number, size: (i: number) => number): Float64Array {
	const at = new Float64Array(n + 1);
	for (let i = 0; i < n; i++) at[i + 1] = at[i]! + size(i);
	return at;
}

/** The grid for a window of w × h pixels: it reaches at least to the window's edges. */
export function gridLayout(data: SheetData, { width, height }: CellSizes, w: number, h: number) {
	const nCols = filled(Math.max(1, data.cols), width, w + 200, MAX_COLS);
	const rows = Math.max(1, data.rows);
	const nRows = rows < 5000 ? filled(rows, height, h + 100, MAX_ROWS) : rows;
	const colX = starts(nCols, width);
	const rowY = starts(nRows, height);
	const fr = Math.min(data.frozen.rows, nRows);
	const fc = Math.min(data.frozen.cols, nCols);
	return {
		nCols,
		nRows,
		colX,
		rowY,
		/** Rows and columns frozen, and the room they take. */
		fr,
		fc,
		FW: colX[fc]!,
		FH: rowY[fr]!,
		/** Width of the row numbers. */
		RH: Math.max(36, String(nRows).length * 8 + 14),
	};
}

/** The row or column at `x`: the largest i with at[i] <= x, within the grid. */
export function indexAt(at: Float64Array, x: number): number {
	let lo = 0;
	let hi = at.length - 2;
	while (lo < hi) {
		const mid = (lo + hi + 1) >> 1;
		if (at[mid]! <= x) lo = mid;
		else hi = mid - 1;
	}
	return lo;
}
