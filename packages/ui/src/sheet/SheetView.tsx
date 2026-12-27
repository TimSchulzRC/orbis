// The viewer for Excel workbooks on the file page: a sheet per tab, cells as Excel shows them
// (number formats, fonts, fills, merged cells, column widths, frozen panes), only read, never
// changed. Only the rows and columns in view are drawn, so long sheets scroll freely. A click
// selects a cell (its whole value and formula show above the grid), a drag or Shift a range
// (count and sum below); Ctrl+C copies it as tab-separated text.

import { fmtNumber, type Lang } from "@orbis/core/i18n";
import type { FileMeta } from "@orbis/core/model";
import { ChevronDown, ChevronUp, EyeOff, Maximize2, Minimize2, Search } from "lucide-react";
import {
	type ReactNode,
	type RefObject,
	useCallback,
	useEffect,
	useLayoutEffect,
	useMemo,
	useRef,
	useState,
} from "react";
import { useFiles } from "../hooks";
import { useT } from "../i18n";
import { IconButton } from "../ui/primitives";
import { Grid } from "./Grid";
import { builtinFormat, cellText } from "./numfmt";
import { colName, type Range, rangeOf } from "./refs";
import { cellKey, mergeAt, type Pos, type Selection, type Show, START, statsOf } from "./selection";
import { readWorkbook, type SheetInfo, type Workbook } from "./workbook";
import type { Cell, SheetData } from "./worksheet";

/** Files this viewer opens; others (.xls, .ods) keep the text the server took out. */
export const SHEET_FILE = /\.(xlsx|xlsm|xltx|xltm)$/i;

/** Hits a search lists at most. */
const MATCH_MAX = 10_000;
/** The viewer's least height; below it the page scrolls. */
const MIN_HEIGHT = 360;

/**
 * The workbook in `file`, loaded from this device or the server. `fallback` shows when it can't be
 * read (offline, not an xlsx after all).
 */
export function SheetView({ file, fallback }: { file: FileMeta; fallback: ReactNode }) {
	const files = useFiles();
	const { t, lang } = useT();
	const [loaded, setLoaded] = useState<{ hash: string; book?: Workbook }>();
	useEffect(() => {
		let alive = true;
		void (async () => {
			let book: Workbook | undefined;
			try {
				const blob = await files.content(file.hash);
				if (blob)
					book = await readWorkbook(new Uint8Array(await blob.arrayBuffer()), (id) =>
						builtinFormat(id, lang),
					);
			} catch (e) {
				console.warn("workbook not readable", e);
			}
			if (alive) setLoaded({ hash: file.hash, book });
		})();
		return () => {
			alive = false;
		};
	}, [files, file.hash, lang]);
	if (loaded?.hash !== file.hash)
		return (
			<div className="flex h-40 items-center justify-center rounded-xl border border-line bg-surface-2 text-sm text-muted-foreground">
				{t("sheet.loading")}
			</div>
		);
	if (!loaded.book) return <>{fallback}</>;
	return <BookView book={loaded.book} fallback={fallback} key={file.hash} lang={lang} />;
}

function BookView({ book, lang, fallback }: { book: Workbook; lang: Lang; fallback: ReactNode }) {
	const { t } = useT();
	const [index, setIndex] = useState(book.active);
	const [sheet, setSheet] = useState<{ index: number; data?: SheetData }>();
	useEffect(() => {
		let alive = true;
		void book.sheet(index).then((data) => alive && setSheet({ index, data }));
		return () => {
			alive = false;
		};
	}, [book, index]);
	const data = sheet?.index === index ? sheet.data : undefined;
	// a sheet whose part can't be read: the text the server took out instead
	const failed = sheet?.index === index && !sheet.data;
	const [sel, setSel] = useState<Selection>({ a: START, f: START });
	// a new sheet starts at its first cell
	// biome-ignore lint/correctness/useExhaustiveDependencies: reset on a new sheet only
	useEffect(() => setSel({ a: START, f: START }), [index]);
	const show: Show = useCallback(
		(cell) =>
			cellText(cell, book.styles[cell.s]?.fmt ?? "General", { lang, date1904: book.date1904 }),
		[book, lang],
	);
	const search = useSearch(data, show, setSel);
	const root = useRef<HTMLDivElement>(null);
	const full = useFullscreen(root);
	const height = useRoomBelow(root);

	const anchor = data?.cells[sel.a.r]?.[sel.a.c];
	const range = useMemo(() => rangeOf(sel.a, sel.f), [sel]);
	const single = range.r1 === range.r2 && range.c1 === range.c2;
	const merge = data && mergeAt(data, sel.a);
	const from = `${colName(range.c1)}${range.r1 + 1}`;
	const address =
		single || (merge && sameRange(merge, range))
			? from
			: `${from}:${colName(range.c2)}${range.r2 + 1}`;

	return (
		<div
			className="xl flex h-[70vh] min-h-[360px] flex-col overflow-hidden rounded-xl border border-line bg-surface [&:fullscreen]:h-screen [&:fullscreen]:rounded-none [&:fullscreen]:border-0"
			ref={root}
			style={full || !height ? undefined : { height }}
		>
			{/* the selected cell's address and whole value; search; full screen */}
			<div className="flex min-h-10 shrink-0 items-start gap-2 border-b border-line px-2 py-1.5">
				<span className="mt-px shrink-0 rounded-md border border-line px-2 py-0.5 font-mono text-[12px] tabular-nums text-muted-foreground">
					{address}
				</span>
				<div
					className="max-h-24 min-w-0 flex-1 overflow-auto py-0.5 text-[13px] leading-[1.45] whitespace-pre-wrap break-words"
					data-testid="sheet-value"
				>
					{anchor ? show(anchor).text : ""}
					{anchor?.f && (
						<span className="ml-3 font-mono text-[12px] text-muted-foreground">={anchor.f}</span>
					)}
				</div>
				<SearchField search={search} />
				{document.fullscreenEnabled && (
					<IconButton
						className="shrink-0"
						icon={full ? Minimize2 : Maximize2}
						label={t(full ? "sheet.exitFullscreen" : "sheet.fullscreen")}
						onClick={() =>
							full ? void document.exitFullscreen() : void root.current?.requestFullscreen()
						}
						size="sm"
					/>
				)}
			</div>

			<div className="relative min-h-0 flex-1">
				{book.sheets[index]?.kind === "chart" ? (
					<Note>{t("sheet.chart")}</Note>
				) : failed ? (
					<div className="h-full overflow-auto p-3">{fallback}</div>
				) : !data ? (
					<Note>{t("sheet.loading")}</Note>
				) : (
					<>
						<Grid
							data={data}
							key={index}
							matches={search.keys}
							onSelect={setSel}
							sel={sel}
							show={show}
							styles={book.styles}
						/>
						{data.rows === 0 && (
							<div className="pointer-events-none absolute inset-0 flex items-center justify-center">
								<span className="rounded-lg bg-surface-2 px-3 py-1.5 text-sm text-muted-foreground">
									{t("sheet.empty")}
								</span>
							</div>
						)}
					</>
				)}
			</div>

			<div className="flex min-h-9 shrink-0 items-stretch border-t border-line bg-surface-2">
				<SheetTabs index={index} onPick={setIndex} sheets={book.sheets} />
				<div className="flex shrink-0 items-center gap-3 px-3 text-[12px] tabular-nums text-muted-foreground max-md:hidden">
					{data && !single ? (
						<RangeNumbers data={data} lang={lang} range={range} />
					) : data && data.rows > 0 ? (
						<span>
							{t("sheet.size", { rows: data.rows, cols: data.cols })}
							{data.cut && ` · ${t("sheet.cut", { count: fmtNumber(lang, data.rows) })}`}
						</span>
					) : null}
				</div>
			</div>
		</div>
	);
}

const sameRange = (a: Range, b: Range) =>
	a.r1 === b.r1 && a.c1 === b.c1 && a.r2 === b.r2 && a.c2 === b.c2;

const Note = ({ children }: { children: ReactNode }) => (
	<div className="flex h-full items-center justify-center px-4 text-center text-sm text-muted-foreground">
		{children}
	</div>
);

/** The search: every cell whose shown text holds the words, row by row; `go` selects a hit. */
function useSearch(data: SheetData | undefined, show: Show, onSelect: (s: Selection) => void) {
	const [query, setQuery] = useState("");
	const [hit, setHit] = useState(0);
	/**
	 * A row's texts as the search compares them, formatted when the row is first searched. Only of the
	 * cells it has, one after the other: a row can hold a few and one more in the last column.
	 */
	const textsOf = useMemo(() => {
		const rows: string[][] = [];
		const text = (cell: Cell | undefined) => (cell ? show(cell).text.toLocaleLowerCase() : "");
		return (r: number) => (rows[r] ??= Object.values(data?.cells[r] ?? []).map(text));
	}, [data, show]);
	const matches = useMemo(() => {
		const q = query.trim().toLocaleLowerCase();
		if (!q || !data) return [];
		const out: Pos[] = [];
		for (let r = 0; r < data.cells.length; r++) {
			const texts = textsOf(r);
			let columns: string[] | undefined;
			for (let i = 0; i < texts.length; i++) {
				if (!texts[i]!.includes(q)) continue;
				columns ??= Object.keys(data.cells[r]!);
				out.push({ r, c: Number(columns[i]) });
				if (out.length >= MATCH_MAX) return out;
			}
		}
		return out;
	}, [query, data, textsOf]);
	const keys = useMemo(() => new Set(matches.map((m) => cellKey(m.r, m.c))), [matches]);
	const select = (i: number) => {
		const m = matches[i];
		setHit(i);
		if (m) onSelect({ a: m, f: m });
	};
	// a new search jumps to its first hit
	// biome-ignore lint/correctness/useExhaustiveDependencies: on new hits only
	useEffect(() => select(0), [matches]);
	return {
		query,
		setQuery,
		hit,
		count: matches.length,
		keys,
		go: (step: number) => select((hit + step + matches.length) % Math.max(1, matches.length)),
	};
}

function SearchField({ search }: { search: ReturnType<typeof useSearch> }) {
	const { t } = useT();
	const { query, setQuery, hit, count, go } = search;
	return (
		<>
			<label className="framed flex h-7 shrink-0 items-center gap-1.5 rounded-md border border-line px-2 text-[13px] max-md:w-36">
				<Search className="shrink-0 text-muted-foreground" size={14} />
				<input
					aria-label={t("sheet.search")}
					className="w-32 min-w-0 bg-transparent outline-none placeholder:text-faint max-md:w-full"
					onChange={(e) => setQuery(e.target.value)}
					onKeyDown={(e) => {
						if (e.key === "Enter") {
							e.preventDefault();
							go(e.shiftKey ? -1 : 1);
						} else if (e.key === "Escape") setQuery("");
					}}
					placeholder={t("sheet.search")}
					type="search"
					value={query}
				/>
				{query.trim() && (
					<span className="shrink-0 text-[12px] tabular-nums text-muted-foreground">
						{count ? t("sheet.match", { at: hit + 1, count }) : t("sheet.noMatch")}
					</span>
				)}
			</label>
			{query.trim() && count > 1 && (
				<span className="flex shrink-0">
					<IconButton
						icon={ChevronUp}
						label={t("sheet.previous")}
						onClick={() => go(-1)}
						size="sm"
					/>
					<IconButton icon={ChevronDown} label={t("sheet.next")} onClick={() => go(1)} size="sm" />
				</span>
			)}
		</>
	);
}

interface SheetTabsProps {
	sheets: SheetInfo[];
	index: number;
	onPick: (index: number) => void;
}

function SheetTabs({ sheets, index, onPick }: SheetTabsProps) {
	const { t } = useT();
	return (
		<div
			aria-label={t("sheet.sheets")}
			className="flex min-w-0 flex-1 overflow-x-auto"
			role="tablist"
		>
			{sheets.map((s, i) => (
				<button
					aria-selected={i === index}
					className={`flex shrink-0 cursor-pointer items-center gap-1.5 border-r border-line px-3 text-[13px] whitespace-nowrap ${
						i === index
							? "bg-surface font-medium text-fg shadow-[inset_0_2px_0_var(--t-drawing)]"
							: "text-muted-foreground hover:bg-hover"
					} ${s.hidden ? "italic" : ""}`}
					key={s.name}
					onClick={() => onPick(i)}
					role="tab"
					title={s.hidden ? t("sheet.hidden") : undefined}
					type="button"
				>
					{s.hidden && <EyeOff aria-label={t("sheet.hidden")} size={12} />}
					{s.name}
				</button>
			))}
		</div>
	);
}

/** Count, sum and average of the cells selected. */
function RangeNumbers({ data, range, lang }: { data: SheetData; range: Range; lang: Lang }) {
	const { t } = useT();
	const { count, numbers, sum } = useMemo(() => statsOf(data, range), [data, range]);
	const number = (n: number) => new Intl.NumberFormat(lang, { maximumFractionDigits: 6 }).format(n);
	return (
		<>
			<span>{t("sheet.count", { count: fmtNumber(lang, count) })}</span>
			{numbers > 0 && (
				<>
					<span>{t("sheet.sum", { sum: number(sum) })}</span>
					<span>{t("sheet.average", { average: number(sum / numbers) })}</span>
				</>
			)}
		</>
	);
}

/** Whether `root` fills the screen. */
function useFullscreen(root: RefObject<HTMLElement | null>): boolean {
	const [full, setFull] = useState(false);
	useEffect(() => {
		const update = () => setFull(document.fullscreenElement === root.current);
		document.addEventListener("fullscreenchange", update);
		return () => document.removeEventListener("fullscreenchange", update);
	}, [root]);
	return full;
}

/** The height left for `root` in the page's scrolling area, so the sheet and its tabs are in view. */
function useRoomBelow(root: RefObject<HTMLElement | null>): number | undefined {
	const [height, setHeight] = useState<number>();
	useLayoutEffect(() => {
		const el = root.current;
		const main = el?.closest("main");
		if (!el || !main) return;
		const measure = () => {
			const top =
				el.getBoundingClientRect().top - main.getBoundingClientRect().top + main.scrollTop;
			const room = Number.parseFloat(getComputedStyle(main).paddingBottom) || 0;
			setHeight(Math.max(MIN_HEIGHT, Math.floor(main.clientHeight - top - room - 16)));
		};
		measure();
		const ro = new ResizeObserver(measure);
		ro.observe(main);
		return () => ro.disconnect();
	}, [root]);
	return height;
}
