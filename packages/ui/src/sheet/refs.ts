// Cell references ("AB12", "A1:C3") and formulas moved from one cell to another.

/** Excel's limits. */
export const MAX_ROWS = 1_048_576;
export const MAX_COLS = 16_384;

export interface Range {
	r1: number;
	c1: number;
	r2: number;
	c2: number;
}

/** "AB12" → column 27 and row 11, both from 0. */
export function parseRef(ref: string): { r: number; c: number } | undefined {
	let i = ref.charCodeAt(0) === 36 ? 1 : 0; // $
	let c = 0;
	let letters = 0;
	for (; i < ref.length; i++) {
		const ch = ref.charCodeAt(i) & ~32; // upper case
		if (ch < 65 || ch > 90) break;
		c = c * 26 + ch - 64;
		letters++;
	}
	if (!letters || letters > 3) return undefined;
	if (ref.charCodeAt(i) === 36) i++;
	let r = 0;
	const digits = i;
	for (; i < ref.length; i++) {
		const d = ref.charCodeAt(i) - 48;
		if (d < 0 || d > 9) return undefined;
		r = r * 10 + d;
	}
	if (i === digits) return undefined;
	return { r: r - 1, c: c - 1 };
}

/** Column 0 → "A", 27 → "AB". */
export function colName(c: number): string {
	let s = "";
	for (let n = c + 1; n > 0; n = Math.floor((n - 1) / 26))
		s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
	return s;
}

/** The range between two corners, in whatever order they come. */
export const rangeOf = (a: { r: number; c: number }, b: { r: number; c: number }): Range => ({
	r1: Math.min(a.r, b.r),
	c1: Math.min(a.c, b.c),
	r2: Math.max(a.r, b.r),
	c2: Math.max(a.c, b.c),
});

export function parseRange(ref: string): Range | undefined {
	const [from = "", to] = ref.split(":");
	const a = parseRef(from);
	const b = to ? parseRef(to) : a;
	return a && b && rangeOf(a, b);
}

/**
 * A shared formula moved by rows and columns: relative references shift, `$` ones stay. Strings
 * in quotes and sheet names are left alone.
 */
export function shiftFormula(f: string, dr: number, dc: number): string {
	if (!dr && !dc) return f;
	let out = "";
	let i = 0;
	while (i < f.length) {
		const ch = f[i]!;
		// strings, quoted sheet names and structured references ("Table1[Q1]") stay as they are
		if (ch === '"' || ch === "'" || ch === "[") {
			const end = f.indexOf(ch === "[" ? "]" : ch, i + 1);
			const stop = end < 0 ? f.length : end + 1;
			out += f.slice(i, stop);
			i = stop;
			continue;
		}
		// not a sheet's name ("Q1!A1") nor a function ("LOG10(")
		const m = /^(\$?)([A-Z]{1,3})(\$?)(\d+)(?![\w(!]|:[\w.]+!)/.exec(f.slice(i));
		if (m && !/[\w.]/.test(out.at(-1) ?? "")) {
			const col = m[1] ? m[2]! : colName(Math.max(0, parseRef(`${m[2]}1`)!.c + dc));
			const row = m[3] ? m[4]! : String(Math.max(1, Number(m[4]) + dr));
			out += `${m[1]}${col}${m[3]}${row}`;
			i += m[0].length;
			continue;
		}
		out += ch;
		i++;
	}
	return out;
}
