// The calendar: one list of weeks without end, past and future, in a box of its own. Only the weeks
// around what is in view are drawn. On a narrow place the days are small, with the picked one below.

import { addDays, diffDays, todayISO } from "@orbis/core/date";
import { fmtDate } from "@orbis/core/i18n";
import { ChevronLeft, ChevronRight } from "lucide-react";
import {
	type KeyboardEvent,
	type RefObject,
	useContext,
	useEffect,
	useLayoutEffect,
	useMemo,
	useRef,
	useState,
} from "react";
import { useSame, useStable } from "../hooks";
import { useT } from "../i18n";
import { isCoarse } from "../lib/platform";
import { cn, indexAt } from "../lib/utils";
import { type Cal, CalendarWeek, DayList, ListEntry } from "./CalendarWeek";
import { useDayDrag } from "./calendar-drag";
import {
	addMonths,
	monthStart,
	onDay,
	placeByDate,
	planOf,
	planWeeks,
	startOfWeek,
	weekTops,
} from "./calendar-weeks";
import { filledColumns } from "./cells";
import { newInit } from "./group-value";
import { Foldout } from "./groups";
import { Button, IconButton, InCard } from "./primitives";
import { dateKey, dayInit } from "./spans";
import type { ViewProps } from "./view-props";

/** Narrower than this, in px, a day has no room for titles. */
const COMPACT = 560;
/** A small week's height, in px: six of them fill the box. */
const COMPACT_ROW = 52;
/** A week counts as gone from view once its day numbers are. */
const NUMBERS = 28;
/** How far the mouse has to move over the calendar before its wheel scrolls it, in px. */
const MEANT = 8;

const ARROWS: Record<string, number> = {
	ArrowLeft: -1,
	ArrowRight: 1,
	ArrowUp: -7,
	ArrowDown: 7,
};

export function CalendarView(props: ViewProps) {
	const { t } = useT();
	const key = dateKey(props.def, props.items, props.ctx, props.look?.tab?.date);
	if (!key) return <p className="px-2 py-1.5 text-sm text-muted-foreground">{t("view.noDate")}</p>;
	return <Calendar by={key} {...props} />;
}

/**
 * Whether the box may take the scrolling. The weeks have no end, so somebody who scrolls a page past
 * them would never get out again. A wheel turns them only once the mouse was moved over them, not when
 * the page brought them under it; a finger does in a text only after a tap on them.
 */
function useScrollIntent(area: RefObject<HTMLDivElement | null>, inText: boolean) {
	const byTouch = isCoarse() && !inText;
	const [on, setOn] = useState(byTouch);
	const came = useRef<{ x: number; y: number } | null>(null);
	useEffect(() => {
		if (!on || byTouch) return;
		const elsewhere = (e: PointerEvent) => {
			if (!area.current?.contains(e.target as Node)) setOn(false);
		};
		addEventListener("pointerdown", elsewhere);
		return () => removeEventListener("pointerdown", elsewhere);
	}, [on, byTouch, area]);
	return {
		on,
		watch: {
			onClick: () => setOn(true),
			onPointerMove: (e: React.PointerEvent) => {
				if (e.pointerType !== "mouse") return;
				// a page scrolled under a resting mouse sends moves too, all from the same place
				came.current ??= { x: e.clientX, y: e.clientY };
				const { x, y } = came.current;
				if (Math.hypot(e.clientX - x, e.clientY - y) >= MEANT) setOn(true);
			},
			onPointerLeave: (e: React.PointerEvent) => {
				if (e.pointerType !== "mouse") return;
				came.current = null;
				setOn(byTouch);
			},
		},
	};
}

function Calendar({ items, def, ctx, look, by }: ViewProps & { by: string }) {
	const { t, lang } = useT();
	const inCard = useContext(InCard);
	const today = todayISO();
	const area = useRef<HTMLDivElement>(null);
	const box = useRef<HTMLDivElement>(null);
	const [size, setSize] = useState({ width: 0, height: 0 });
	const compact = size.width < COMPACT;
	const cols = useSame(def.columns ?? []);
	const { dated, undated } = useMemo(() => placeByDate(items, by, ctx), [items, by, ctx]);
	const weeks = useMemo(
		() => planWeeks(dated, lang, cols.length > 0, (i) => filledColumns(i, cols, ctx).length),
		[dated, lang, cols, ctx],
	);
	const tops = useMemo(() => weekTops(weeks, compact ? COMPACT_ROW : undefined), [weeks, compact]);
	const weekOf = (day: string) =>
		Math.max(0, Math.min(weeks.count - 1, Math.floor(diffDays(weeks.first, day) / 7)));
	const dayOfWeek = (n: number, col = 0) => addDays(weeks.first, n * 7 + col);

	// the first week in view, by its day: what lies before it can change
	const [lead, setLead] = useState(() => startOfWeek(today, lang));
	const [picked, setPicked] = useState(today);
	const [opened, setOpened] = useState<{ day: string; typing?: boolean } | null>(null);
	const scroll = useScrollIntent(area, inCard);

	/** Where the box stands: a week, and how far into it. */
	const stand = useRef<{ week: string; into: number } | null>(null);
	const track = () => {
		const el = box.current;
		if (!el?.clientHeight) return;
		const n = indexAt(tops, el.scrollTop);
		stand.current = { week: dayOfWeek(n), into: el.scrollTop - tops[n]! };
		setLead(dayOfWeek(indexAt(tops, el.scrollTop + NUMBERS)));
	};
	/** The day's month from its start; further down where the day would not be in view. */
	const show = (day: string) => {
		const el = box.current;
		if (!el) return;
		const month = tops[weekOf(monthStart(day))]!;
		const n = weekOf(day);
		const fits = tops[n + 1]! - month <= el.clientHeight;
		el.scrollTop = fits ? month : Math.max(month, tops[n]! - el.clientHeight / 3);
		track();
	};

	useLayoutEffect(() => {
		const el = box.current!;
		const measure = () =>
			setSize((s) =>
				s.width === el.clientWidth && s.height === el.clientHeight
					? s
					: { width: el.clientWidth, height: el.clientHeight },
			);
		measure();
		const ro = new ResizeObserver(measure);
		ro.observe(el);
		return () => ro.disconnect();
	}, []);
	// opens at today; when weeks above grow or shrink, what is in view stays where it is
	const settle = useStable(() => {
		const at = stand.current;
		if (!at) return show(today);
		const top = tops[weekOf(at.week)]! + at.into;
		if (Math.abs(box.current!.scrollTop - top) >= 1) box.current!.scrollTop = top;
	});
	// biome-ignore lint/correctness/useExhaustiveDependencies: when the weeks' places change
	useLayoutEffect(() => {
		if (size.height) settle();
	}, [tops, size.height, settle]);

	const pick = useStable((day: string) => setPicked(day));
	const open = useStable((day: string | null, typing?: boolean) => {
		if (day) setPicked(day);
		setOpened(day ? { day, typing } : null);
	});
	const jump = (day: string) => {
		setPicked(day);
		show(day);
	};
	// the header follows the first week in view: a week belongs to the month it ends in
	const month = monthStart(addDays(lead, 6));

	// the arrow keys go from day to day, "Page up" and "Page down" by a month
	const follow = useRef(false);
	useLayoutEffect(() => {
		if (!follow.current) return;
		follow.current = false;
		box.current
			?.querySelector<HTMLElement>(`[data-day="${picked}"]`)
			?.focus({ preventScroll: true });
	});
	const onKeyDown = (e: KeyboardEvent) => {
		const day = (e.target as HTMLElement).dataset.day;
		if (!day) return;
		const next =
			e.key in ARROWS
				? addDays(day, ARROWS[e.key]!)
				: e.key === "PageUp"
					? addMonths(day, -1)
					: e.key === "PageDown"
						? addMonths(day, 1)
						: undefined;
		if (!next) return;
		e.preventDefault();
		follow.current = true;
		setPicked(next);
		const el = box.current!;
		const n = weekOf(next);
		if (tops[n]! < el.scrollTop) el.scrollTop = tops[n]!;
		else if (tops[n + 1]! > el.scrollTop + el.clientHeight)
			el.scrollTop = tops[n + 1]! - el.clientHeight;
		track();
	};

	const dayAt = (x: number, y: number) => {
		const el = box.current;
		if (!el) return;
		const { left, top, width, height } = el.getBoundingClientRect();
		if (x < left || x >= left + width || y < top || y >= top + height) return;
		return dayOfWeek(indexAt(tops, y - top + el.scrollTop), Math.floor(((x - left) / width) * 7));
	};
	// the list it was dragged out of would cover the day it went to
	const { drag, source, target } = useDayDrag(box, by, ctx, dayAt, () => setOpened(null));

	const init = useSame(look?.add && newInit(look.add));
	const cal = useMemo<Cal>(
		() => ({
			ctx,
			cols,
			today,
			compact,
			source,
			initOn: init && ((day) => dayInit(init, by, day, ctx)),
			pick,
			open,
		}),
		[ctx, cols, today, compact, source, init, by, pick, open],
	);

	// the weeks in view and a box full above and below, so a fast wheel finds them drawn; and the ones
	// that must not go meanwhile: with the focus, the open day, what is dragged
	const at = tops[weekOf(lead)]!;
	const drawn = new Set<number>();
	if (size.height) {
		const last = indexAt(tops, at + size.height * 2);
		for (let n = indexAt(tops, at - size.height); n <= last; n++) drawn.add(n);
		drawn.add(weekOf(picked));
		if (drag?.from) drawn.add(weekOf(drag.from));
	}
	const pickedWeek = weekOf(picked);
	const inWeek = (n: number, day?: string) => (day && weekOf(day) === n ? day : undefined);
	return (
		<div className="text-sm" ref={area} {...scroll.watch}>
			<div className="mb-2 flex items-center gap-1">
				<h3 aria-live="polite" className="mr-2 text-base font-semibold">
					{fmtDate(lang, month, { month: "long", year: "numeric" })}
				</h3>
				<IconButton
					icon={ChevronLeft}
					label={t("cal.prev")}
					onClick={() => jump(addMonths(month, -1))}
					size="sm"
				/>
				<Button
					className="tap rounded-md px-2 py-0.5 text-xs text-muted-foreground hover:bg-hover hover:text-fg"
					onClick={() => jump(today)}
					variant="plain"
				>
					{t("time.today")}
				</Button>
				<IconButton
					icon={ChevronRight}
					label={t("cal.next")}
					onClick={() => jump(addMonths(month, 1))}
					size="sm"
				/>
			</div>
			<div className="overflow-hidden rounded-xl border border-line">
				<div className="grid grid-cols-7 bg-surface-2/50 text-xs text-muted-foreground">
					{Array.from({ length: 7 }, (_, n) => (
						<div className={cn("py-1", compact ? "text-center" : "px-2")} key={dayOfWeek(0, n)}>
							{fmtDate(lang, dayOfWeek(0, n), { weekday: "short" })}
						</div>
					))}
				</div>
				{/* biome-ignore lint/a11y/noStaticElementInteractions: the keys go to the days in it, the drop is for dragging an entry to another day; its date field changes the day by keyboard */}
				<div
					className={cn(
						"relative [overflow-anchor:none] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden",
						scroll.on ? "overflow-y-auto" : "overflow-y-hidden",
						compact
							? "h-[312px]"
							: inCard
								? "h-[clamp(20rem,60dvh,34rem)]"
								: "h-[clamp(24rem,calc(100dvh-19.5rem),64rem)]",
					)}
					data-scrolls
					onKeyDown={onKeyDown}
					onScroll={track}
					ref={box}
					{...target}
				>
					<div className="relative" style={{ height: tops.at(-1) }}>
						{[...drawn]
							.sort((a, b) => a - b)
							.map((n) => {
								const start = dayOfWeek(n);
								const landing = drag?.to;
								const day = inWeek(n, opened?.day);
								return (
									<CalendarWeek
										aside={!!day && !!drag}
										cal={cal}
										height={tops[n + 1]! - tops[n]!}
										key={start}
										landing={
											landing && landing.start <= addDays(start, 6) && landing.end >= start
												? landing
												: undefined
										}
										opened={day}
										picked={n === pickedWeek ? picked : undefined}
										plan={planOf(weeks, n)}
										start={start}
										top={tops[n]!}
										typing={!!day && opened?.typing}
									/>
								);
							})}
					</div>
				</div>
			</div>
			{compact && size.width > 0 && (
				<div className="mt-3">
					<DayList
						cal={cal}
						day={picked}
						entries={onDay(planOf(weeks, pickedWeek), diffDays(dayOfWeek(pickedWeek), picked))}
						key={picked}
					/>
				</div>
			)}
			<Foldout className="mt-3" label={t("view.undated", { count: undated.length })}>
				{undated.map((i) => (
					<ListEntry cal={cal} day={null} item={i} key={i.id} />
				))}
			</Foldout>
		</div>
	);
}
