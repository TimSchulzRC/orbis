// A sheet's grid: the cells in view with their column letters and row numbers, frozen rows and
// columns, merged cells and the selection (pointer, keys, copy).

import { fmtNumber } from "@orbis/core/i18n";
import {
	type CSSProperties,
	type ReactNode,
	useEffect,
	useLayoutEffect,
	useMemo,
	useRef,
	useState,
} from "react";
import { useT } from "../i18n";
import { indexAt } from "../lib/utils";
import { notify } from "../ui/toasts";
import { cellSizes, gridLayout, PX_PER_PT } from "./layout";
import type { Formatted } from "./numfmt";
import { colName, type Range, rangeOf } from "./refs";
import {
	cellKey,
	mergeAt,
	type Pos,
	rangeText,
	type Selection,
	type Show,
	START,
} from "./selection";
import type { CellStyle } from "./styles";
import { type Cell, isBlank, type SheetData } from "./worksheet";

/** Height of the column letters. */
const HEAD_H = 24;
/** Rows and columns drawn beyond the visible ones. */
const OVERSCAN = 3;
/** Columns a text may run into while they are empty. */
const OVERFLOW_MAX = 30;
/** Cells a copy takes at most: a sparse sheet's "select all" can span billions. */
const COPY_MAX = 2_000_000;

const ARROWS: Record<string, [dr: number, dc: number]> = {
	ArrowDown: [1, 0],
	ArrowUp: [-1, 0],
	ArrowRight: [0, 1],
	ArrowLeft: [0, -1],
};

const clamp = (n: number, min: number, max: number) => Math.max(min, Math.min(max, n));

interface GridProps {
	data: SheetData;
	styles: CellStyle[];
	show: Show;
	sel: Selection;
	onSelect: (s: Selection) => void;
	matches: Set<number>;
}

export function Grid({ data, styles, show, sel, onSelect, matches }: GridProps) {
	const { t, lang } = useT();
	const scroller = useRef<HTMLDivElement>(null);
	const [view, setView] = useState({ w: 800, h: 600, left: 0, top: 0 });
	useLayoutEffect(() => {
		const el = scroller.current!;
		const measure = () =>
			setView((v) =>
				v.w === el.clientWidth && v.h === el.clientHeight
					? v
					: { ...v, w: el.clientWidth, h: el.clientHeight },
			);
		measure();
		const ro = new ResizeObserver(measure);
		ro.observe(el);
		return () => ro.disconnect();
	}, []);

	const sizes = useMemo(() => cellSizes(data, styles, show), [data, styles, show]);
	const { nCols, nRows, colX, rowY, fr, fc, FW, FH, RH } = useMemo(
		() => gridLayout(data, sizes, view.w, view.h),
		[data, sizes, view.w, view.h],
	);

	// what is in view of the scrolling part
	const c0 = Math.max(fc, indexAt(colX, view.left + FW) - OVERSCAN);
	const c1 = Math.min(nCols - 1, indexAt(colX, view.left + view.w - RH) + OVERSCAN);
	const r0 = Math.max(fr, indexAt(rowY, view.top + FH) - OVERSCAN);
	const r1 = Math.min(nRows - 1, indexAt(rowY, view.top + view.h - HEAD_H) + OVERSCAN);

	const range = rangeOf(sel.a, sel.f);
	// brings the moving corner into view (keys, search, a drag past the edge)
	// biome-ignore lint/correctness/useExhaustiveDependencies: on a new selection only
	useEffect(() => {
		const el = scroller.current;
		if (!el) return;
		const { r, c } = sel.f;
		if (c >= fc && c < nCols) {
			const x = colX[c]!;
			const end = RH + colX[c + 1]!;
			if (x < el.scrollLeft + FW) el.scrollLeft = x - FW;
			else if (end > el.scrollLeft + el.clientWidth)
				el.scrollLeft = Math.min(x - FW, end - el.clientWidth);
		}
		if (r >= fr && r < nRows) {
			const y = rowY[r]!;
			const end = HEAD_H + rowY[r + 1]!;
			if (y < el.scrollTop + FH) el.scrollTop = y - FH;
			else if (end > el.scrollTop + el.clientHeight)
				el.scrollTop = Math.min(y - FH, end - el.clientHeight);
		}
	}, [sel]);

	/** The cell under a pointer; -1 for the headers. */
	const cellAt = (clientX: number, clientY: number): Pos | undefined => {
		const el = scroller.current!;
		const box = el.getBoundingClientRect();
		const x = clientX - box.left;
		const y = clientY - box.top;
		if (x > el.clientWidth || y > el.clientHeight) return undefined;
		return {
			c: x < RH ? -1 : indexAt(colX, x - RH < FW ? x - RH : x - RH + el.scrollLeft),
			r: y < HEAD_H ? -1 : indexAt(rowY, y - HEAD_H < FH ? y - HEAD_H : y - HEAD_H + el.scrollTop),
		};
	};
	const last: Pos = { r: Math.max(0, data.rows - 1), c: Math.max(0, data.cols - 1) };
	const select = (p: Pos, extend: boolean) => onSelect({ a: extend ? sel.a : p, f: p });
	const pick = (p: Pos, extend: boolean) => {
		if (p.r < 0 || p.c < 0) {
			// a header: its column or row; the corner: everything
			const to = { r: p.r < 0 ? last.r : p.r, c: p.c < 0 ? last.c : p.c };
			onSelect({ a: { r: Math.max(0, p.r), c: Math.max(0, p.c) }, f: to });
			return;
		}
		// a click anywhere in a merged cell picks the cell itself
		const m = data.merges.find((x) => p.r >= x.r1 && p.r <= x.r2 && p.c >= x.c1 && p.c <= x.c2);
		select(m ? { r: m.r1, c: m.c1 } : p, extend);
	};
	const move = (dr: number, dc: number, extend: boolean, far: boolean) => {
		const from = extend ? sel.f : sel.a;
		const r = far && dr ? (dr > 0 ? last.r : 0) : from.r + dr;
		const c = far && dc ? (dc > 0 ? last.c : 0) : from.c + dc;
		select(
			{
				r: clamp(r, 0, Math.max(last.r, nRows - 1)),
				c: clamp(c, 0, Math.max(last.c, nCols - 1)),
			},
			extend,
		);
	};
	const pageRows = Math.max(1, Math.floor((view.h - HEAD_H) / data.defaultHeight) - 1);
	const dragging = useRef(false);
	const pointer = useRef("mouse");

	// merged cells around the window: drawn whole, their other cells not at all
	const merges = useMemo(
		() =>
			data.merges.filter(
				(m) => m.r1 <= r1 && m.c1 <= c1 && (m.r2 >= r0 || m.r1 < fr) && (m.c2 >= c0 || m.c1 < fc),
			),
		[data, r0, r1, c0, c1, fr, fc],
	);
	const covered = useMemo(() => {
		const s = new Set<number>();
		for (const m of merges)
			for (let r = m.r1; r <= Math.min(m.r2, r1); r++)
				for (let c = m.c1; c <= Math.min(m.c2, c1 + OVERFLOW_MAX); c++) s.add(cellKey(r, c));
		return s;
	}, [merges, r1, c1]);

	/** One cell's box at (x, y) in its pane. */
	const box = (cell: Cell, r: number, c: number, x: number, y: number, w: number, h: number) => {
		const st = styles[cell.s] ?? { fmt: "General" };
		const shown = isBlank(cell) ? { text: "" } : show(cell);
		const ink = shown.color ?? st.color;
		const key = cellKey(r, c);
		return (
			<div
				className="xl-cell"
				data-dark-ink={!st.fill && ink && isDark(ink) ? "" : undefined}
				data-match={matches.has(key) ? "" : undefined}
				key={key}
				style={{ left: x, top: y, width: w, height: h, ...cellCss(cell, st, shown) }}
			>
				{shown.text}
			</div>
		);
	};

	/** Cells of rows ra…rb and columns ca…cb, placed relative to the pane's corner (ox, oy). */
	const cells = (ra: number, rb: number, ca: number, cb: number, ox: number, oy: number) => {
		const back: ReactNode[] = [];
		const front: ReactNode[] = [];
		for (let r = ra; r <= rb; r++) {
			const row = data.cells[r];
			if (!row) continue;
			const y = rowY[r]! - oy;
			const h = rowY[r + 1]! - rowY[r]!;
			if (!h) continue;
			for (let c = ca; c <= Math.min(cb, row.length - 1); c++) {
				const cell = row[c];
				if (!cell || covered.has(cellKey(r, c))) continue;
				let w = colX[c + 1]! - colX[c]!;
				if (!w) continue;
				const st = styles[cell.s];
				// a text runs on into empty cells to its right, as in Excel
				if (cell.t === "s" && cell.v && !st?.wrap && (!st?.align || st.align === "left")) {
					let k = c + 1;
					const stop = Math.min(nCols - 1, c + OVERFLOW_MAX, c >= fc ? cb + OVERSCAN : fc - 1);
					while (k <= stop && isBlank(row[k]) && !covered.has(cellKey(r, k))) k++;
					w = colX[k]! - colX[c]!;
				}
				(isBlank(cell) ? back : front).push(box(cell, r, c, colX[c]! - ox, y, w, h));
			}
		}
		for (const m of merges) {
			if (m.r1 > rb || m.r2 < ra || m.c1 > cb || m.c2 < ca) continue;
			// a merge across the frozen edge is drawn where it starts
			if (m.r1 < fr !== ra < fr || m.c1 < fc !== ca < fc) continue;
			const cell = data.cells[m.r1]?.[m.c1] ?? { t: "s", v: "", s: 0 };
			const w = colX[Math.min(m.c2 + 1, nCols)]! - colX[m.c1]!;
			const h = rowY[Math.min(m.r2 + 1, nRows)]! - rowY[m.r1]!;
			front.push(
				<div
					className="xl-merge"
					key={`m${cellKey(m.r1, m.c1)}`}
					style={{ left: colX[m.c1]! - ox, top: rowY[m.r1]! - oy, width: w, height: h }}
				>
					{box(cell, m.r1, m.c1, 0, 0, w, h)}
				</div>,
			);
		}
		return [...back, ...front];
	};

	/** Grid lines of rows ra…rb and columns ca…cb in a pane. */
	const lines = (ra: number, rb: number, ca: number, cb: number, ox: number, oy: number) => {
		const out: ReactNode[] = [];
		const top = rowY[ra]! - oy;
		const bottom = rowY[rb + 1]! - oy;
		const left = colX[ca]! - ox;
		const right = colX[cb + 1]! - ox;
		for (let c = ca; c <= cb; c++)
			out.push(
				<div
					className="xl-line"
					key={`v${c}`}
					style={{ left: colX[c + 1]! - ox - 1, top, width: 1, height: bottom - top }}
				/>,
			);
		for (let r = ra; r <= rb; r++)
			out.push(
				<div
					className="xl-line"
					key={`h${r}`}
					style={{ left, top: rowY[r + 1]! - oy - 1, width: right - left, height: 1 }}
				/>,
			);
		return out;
	};

	const colHeads = (ca: number, cb: number, ox: number) => {
		const out: ReactNode[] = [];
		for (let c = ca; c <= cb; c++) {
			const w = colX[c + 1]! - colX[c]!;
			if (!w) continue;
			out.push(
				<div
					className="xl-head"
					data-on={c >= range.c1 && c <= range.c2 ? "" : undefined}
					key={`c${c}`}
					style={{ left: colX[c]! - ox, top: 0, width: w, height: HEAD_H }}
				>
					{colName(c)}
				</div>,
			);
		}
		return out;
	};
	const rowHeads = (ra: number, rb: number, oy: number) => {
		const out: ReactNode[] = [];
		for (let r = ra; r <= rb; r++) {
			const h = rowY[r + 1]! - rowY[r]!;
			if (!h) continue;
			out.push(
				<div
					className="xl-head"
					data-on={r >= range.r1 && r <= range.r2 ? "" : undefined}
					key={`r${r}`}
					style={{ left: 0, top: rowY[r]! - oy, width: RH, height: h }}
				>
					{r + 1}
				</div>,
			);
		}
		return out;
	};

	// the selection as a frame; one merged cell selects all of it
	const merge = mergeAt(data, sel.a);
	const frame: Range =
		merge && sel.a.r === sel.f.r && sel.a.c === sel.f.c
			? merge
			: { ...range, r2: Math.min(range.r2, nRows - 1), c2: Math.min(range.c2, nCols - 1) };
	const selBox = (ox: number, oy: number) => {
		if (frame.r1 >= nRows || frame.c1 >= nCols) return null;
		const x = colX[frame.c1]!;
		const y = rowY[frame.r1]!;
		const several = frame.r1 !== frame.r2 || frame.c1 !== frame.c2;
		return (
			<div
				className="xl-sel"
				data-range={several && !merge ? "" : undefined}
				style={{
					left: x - ox - 1,
					top: y - oy - 1,
					width: colX[frame.c2 + 1]! - x + 1,
					height: rowY[frame.r2 + 1]! - y + 1,
				}}
			/>
		);
	};

	const body = (ra: number, rb: number, ca: number, cb: number, ox: number, oy: number) => (
		<>
			{lines(ra, rb, ca, cb, ox, oy)}
			{cells(ra, rb, ca, cb, ox, oy)}
			{selBox(ox, oy)}
		</>
	);

	return (
		// biome-ignore lint/a11y/useSemanticElements: a table element can't hold only the cells in view
		<div
			aria-label={t("sheet.grid")}
			className="xl-scroll absolute inset-0 overflow-auto outline-none"
			onClick={(e) => {
				if (pointer.current === "mouse") return;
				const p = cellAt(e.clientX, e.clientY);
				if (p) pick(p, false);
			}}
			onCopy={(e) => {
				e.preventDefault();
				const rows = Math.min(range.r2, data.rows - 1) - range.r1 + 1;
				const cols = Math.min(range.c2, data.cols - 1) - range.c1 + 1;
				if (rows * cols > COPY_MAX) {
					notify(t("sheet.copyTooLarge", { count: fmtNumber(lang, COPY_MAX) }));
					return;
				}
				e.clipboardData.setData("text/plain", rangeText(data, range, show));
			}}
			onKeyDown={(e) => {
				const { key, shiftKey } = e;
				const far = e.ctrlKey || e.metaKey;
				const arrow = ARROWS[key];
				if (arrow) move(...arrow, shiftKey, far);
				else if (key === "Enter") move(shiftKey ? -1 : 1, 0, shiftKey, far);
				else if (key === "PageDown") move(pageRows, 0, shiftKey, false);
				else if (key === "PageUp") move(-pageRows, 0, shiftKey, false);
				else if (key === "Home") select(far ? START : { r: sel.f.r, c: 0 }, shiftKey);
				else if (key === "End" && far) select(last, shiftKey);
				else if (key === "a" && far) onSelect({ a: START, f: last });
				else return;
				e.preventDefault();
			}}
			onPointerDown={(e) => {
				pointer.current = e.pointerType;
				if (e.pointerType !== "mouse" || e.button !== 0) return;
				const p = cellAt(e.clientX, e.clientY);
				if (!p) return;
				scroller.current!.focus({ preventScroll: true });
				e.preventDefault();
				pick(p, e.shiftKey);
				if (p.r >= 0 && p.c >= 0) {
					dragging.current = true;
					e.currentTarget.setPointerCapture(e.pointerId);
				}
			}}
			onPointerMove={(e) => {
				if (!dragging.current) return;
				const el = scroller.current!;
				const { left, top } = el.getBoundingClientRect();
				const right = left + el.clientWidth;
				const bottom = top + el.clientHeight;
				const p = cellAt(
					clamp(e.clientX, left + RH + 1, right - 1),
					clamp(e.clientY, top + HEAD_H + 1, bottom - 1),
				);
				if (!p || p.r < 0 || p.c < 0) return;
				// past the edge: one row or column further
				if (e.clientY > bottom) p.r = Math.min(nRows - 1, p.r + 1);
				if (e.clientX > right) p.c = Math.min(nCols - 1, p.c + 1);
				if (p.r !== sel.f.r || p.c !== sel.f.c) select(p, true);
			}}
			onPointerUp={() => {
				dragging.current = false;
			}}
			onScroll={(e) => {
				const el = e.currentTarget;
				setView((v) => ({ ...v, left: el.scrollLeft, top: el.scrollTop }));
			}}
			ref={scroller}
			role="grid"
			tabIndex={0}
		>
			<div
				className="grid"
				style={{
					gridTemplateColumns: `${RH + FW}px ${Math.max(0, colX[nCols]! - FW)}px`,
					gridTemplateRows: `${HEAD_H + FH}px ${Math.max(0, rowY[nRows]! - FH)}px`,
				}}
			>
				{/* top left: the corner, frozen columns' letters, frozen rows' numbers, frozen cells */}
				<div
					className="xl-pane sticky top-0 left-0 z-[3]"
					data-edge-b={fr ? "" : undefined}
					data-edge-r={fc ? "" : undefined}
				>
					<div className="xl-head" style={{ left: 0, top: 0, width: RH, height: HEAD_H }} />
					{colHeads(0, fc - 1, -RH)}
					{rowHeads(0, fr - 1, -HEAD_H)}
					{fr > 0 && fc > 0 && body(0, fr - 1, 0, fc - 1, -RH, -HEAD_H)}
				</div>
				{/* top: column letters and frozen rows */}
				<div className="xl-pane sticky top-0 z-[2]" data-edge-b={fr ? "" : undefined}>
					{colHeads(c0, c1, FW)}
					{fr > 0 && body(0, fr - 1, c0, c1, FW, -HEAD_H)}
				</div>
				{/* left: row numbers and frozen columns */}
				<div className="xl-pane sticky left-0 z-[2]" data-edge-r={fc ? "" : undefined}>
					{rowHeads(r0, r1, FH)}
					{fc > 0 && body(r0, r1, 0, fc - 1, -RH, FH)}
				</div>
				{/* the cells that scroll */}
				<div className="xl-pane relative">{body(r0, r1, c0, c1, FW, FH)}</div>
			</div>
		</div>
	);
}

/** Whether a colour is dark: on the dark theme such text falls back to the theme's own. */
function isDark(hex: string): boolean {
	const n = Number.parseInt(hex.slice(1), 16);
	const lum = (0.299 * ((n >> 16) & 255) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255)) / 255;
	return lum < 0.45;
}

/** A cell's look: colours, font and alignment. */
function cellCss(cell: Cell, st: CellStyle, shown: Formatted): CSSProperties {
	const byType = cell.t === "n" ? "right" : cell.t === "s" ? "left" : "center";
	const align = st.align === "centerContinuous" ? "center" : (st.align ?? byType);
	const css: CSSProperties & { "--ink"?: string } = {
		justifyContent: align === "right" ? "flex-end" : align === "center" ? "center" : "flex-start",
		textAlign: align === "fill" || align === "distributed" ? "left" : align,
		alignItems: st.valign === "top" ? "flex-start" : st.valign === "center" ? "center" : "flex-end",
	};
	const ink = shown.color ?? st.color;
	if (st.fill) {
		css.background = st.fill;
		css.color = ink ?? "#000";
	} else if (ink) css["--ink"] = ink;
	if (st.bold) css.fontWeight = 600;
	if (st.italic) css.fontStyle = "italic";
	if (st.underline || st.strike)
		css.textDecoration = [st.underline && "underline", st.strike && "line-through"]
			.filter(Boolean)
			.join(" ");
	if (st.size) css.fontSize = clamp(st.size * PX_PER_PT, 8, 40);
	if (st.indent) css[align === "right" ? "paddingRight" : "paddingLeft"] = 4 + st.indent * 9;
	if (st.wrap) {
		css.whiteSpace = "pre-wrap";
		css.overflowWrap = "anywhere";
	}
	return css;
}
