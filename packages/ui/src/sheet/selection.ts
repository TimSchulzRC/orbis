// The selected range of a sheet: its numbers for the bar below, its text for a copy.

import type { Formatted } from "./numfmt";
import { MAX_COLS, type Range } from "./refs";
import { type Cell, isBlank, type SheetData } from "./worksheet";

export interface Pos {
	r: number;
	c: number;
}

export interface Selection {
	/** Where the selection started: the cell shown above the grid. */
	a: Pos;
	/** The other corner. */
	f: Pos;
}

/** The first cell. */
export const START: Pos = { r: 0, c: 0 };

/** A cell's text as the sheet shows it. */
export type Show = (cell: Cell) => Formatted;

/** A cell as one number, for sets and React keys. */
export const cellKey = (r: number, c: number) => r * MAX_COLS + c;

/** The merged cell that starts at `p`. */
export const mergeAt = (data: SheetData, p: Pos) =>
	data.merges.find((m) => m.r1 === p.r && m.c1 === p.c);

/** Cells with a value in a range, and the sum of its numbers (as Excel's status bar). */
export function statsOf(data: SheetData, r: Range) {
	let count = 0;
	let numbers = 0;
	let sum = 0;
	for (let i = r.r1; i <= Math.min(r.r2, data.cells.length - 1); i++) {
		const row = data.cells[i];
		if (!row) continue;
		for (let c = r.c1; c <= Math.min(r.c2, row.length - 1); c++) {
			const cell = row[c];
			if (!cell || isBlank(cell)) continue;
			count++;
			if (cell.t === "n") {
				numbers++;
				sum += cell.v;
			}
		}
	}
	return { count, numbers, sum };
}

/** The text of a range, cells by tabs, rows by line breaks (what a spreadsheet pastes). */
export function rangeText(data: SheetData, r: Range, show: Show): string {
	const lines: string[] = [];
	for (let i = r.r1; i <= Math.min(r.r2, data.rows - 1); i++) {
		const row = data.cells[i];
		const cells: string[] = [];
		for (let c = r.c1; c <= Math.min(r.c2, Math.max(0, data.cols - 1)); c++) {
			const cell = row?.[c];
			const text = cell ? show(cell).text : "";
			cells.push(/[\t\n"]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text);
		}
		lines.push(cells.join("\t"));
	}
	return lines.join("\n");
}
