// The weeks of the calendar: which entries lie in each, one line under the other, and how tall that
// makes it. Heights come from the entries alone, never from the page, so the place of every week is
// known before it is drawn and nothing moves while weeks come and go above.

import { addDays, diffDays, timeOf } from "@orbis/core/date";
import type { Lang } from "@orbis/core/i18n";
import type { Item } from "@orbis/core/model";
import type { EvalCtx } from "@orbis/core/query";
import { earlier, rangeOf, type Span, spanDays, spanOf } from "./spans";

/** Where the calendar ends, for bars without a real end ("9999-12-31") too. */
const LAST_DAY = "2199-12-31";
const FIRST_DAY = "1900-01-01";

const weekday = (day: string) => new Date(`${day}T00:00:00Z`).getUTCDay(); // 0 = Sunday
export const firstWeekday = (lang: Lang) => (lang === "en" ? 0 : 1);
export const startOfWeek = (day: string, lang: Lang) =>
	addDays(day, -((weekday(day) - firstWeekday(lang) + 7) % 7));
export const isWeekStart = (day: string, lang: Lang) => weekday(day) === firstWeekday(lang);
export const monthStart = (day: string) => `${day.slice(0, 7)}-01`;

/** The same day `n` months on, or that month's last one. */
export function addMonths(day: string, n: number): string {
	const [year, month] = [+day.slice(0, 4), +day.slice(5, 7) - 1 + n];
	const last = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
	return new Date(Date.UTC(year, month, Math.min(last, +day.slice(8, 10))))
		.toISOString()
		.slice(0, 10);
}

/** An entry with the days it lies on, and its time of day where it has one. */
export interface Dated {
	item: Item;
	span: Span;
	days: number;
	time?: string;
	endTime?: string;
}

/** The part of an entry in one week: from which column to which, on which line. */
export interface Segment extends Dated {
	from: number;
	to: number;
	lane: number;
}

export interface WeekPlan {
	segments: Segment[];
	/** Where the lines that show begin, and at the end where the last one stops. */
	lanes: number[];
	height: number;
}

/** The entries in the order a day lists them: over several days first, then by time, the whole day before. */
export function placeByDate(items: Item[], key: string, ctx: EvalCtx) {
	const dated: Dated[] = [];
	const undated: Item[] = [];
	for (const item of items) {
		const span = spanOf(item, key, ctx);
		if (!span) {
			undated.push(item);
			continue;
		}
		const range = rangeOf(item, key, ctx);
		dated.push({
			item,
			span,
			days: spanDays(span),
			time: timeOf(range.start || range.end),
			endTime: range.start ? timeOf(range.end) : undefined,
		});
	}
	const cmp = (a = "", b = "") => (a < b ? -1 : a > b ? 1 : 0);
	dated.sort((a, b) => b.days - a.days || cmp(a.span.start, b.span.start) || cmp(a.time, b.time));
	return { dated, undated };
}

/** In px: the day's number, a line with a title, one more for each property, "+ n more", the room below. */
const HEAD = 30;
const LANE = 25;
const PROP = 19;
const MORE = 20;
const FOOT = 6;
const EMPTY_WEEK = 104;
/** Entries a week shows one above the other before "+ n more"; fewer where each has properties. */
const MAX_LANES = 5;
const MAX_TALL_LANES = 3;

/** All weeks: the first one's day, how many there are, and the plans of those with entries. */
export interface Weeks {
	first: string;
	count: number;
	plans: Map<number, WeekPlan>;
}

const NO_WEEK: WeekPlan = { segments: [], lanes: [HEAD], height: EMPTY_WEEK };
export const planOf = (weeks: Weeks, n: number) => weeks.plans.get(n) ?? NO_WEEK;

/** `linesOf`: the properties an entry shows below its title. `tall`: it can have some. */
export function planWeeks(
	dated: Dated[],
	lang: Lang,
	tall: boolean,
	linesOf: (item: Item) => number,
): Weeks {
	const earliest = dated.reduce((day, x) => earlier(day, x.span.start), FIRST_DAY);
	const first = startOfWeek(earliest, lang);
	const count = Math.ceil((diffDays(first, LAST_DAY) + 1) / 7);
	const plans = new Map<number, WeekPlan>();
	const placed = dated.map((x) => ({
		x,
		start: diffDays(first, x.span.start),
		end: Math.min(diffDays(first, x.span.end), count * 7 - 1),
	}));
	// bars can go on for centuries: a week in which nothing begins or ends looks like the one before
	const own = new Set<number>();
	for (const { start, end } of placed)
		for (const day of [start, start + 7, end, end + 7]) own.add(Math.floor(day / 7));
	const drawn = [...own].filter((n) => n < count).sort((a, b) => a - b);
	const at = new Map(drawn.map((n, i) => [n, i]));
	for (const { x, start, end } of placed) {
		for (let i = at.get(Math.floor(start / 7))!; drawn[i]! * 7 <= end; i++) {
			const n = drawn[i]!;
			if (!plans.has(n)) plans.set(n, { segments: [], lanes: [], height: 0 });
			const { segments } = plans.get(n)!;
			const from = Math.max(0, start - n * 7);
			const to = Math.min(6, end - n * 7);
			// the first line with nothing on these days
			const taken = new Set(
				segments.filter((s) => s.from <= to && s.to >= from).map((s) => s.lane),
			);
			let lane = 0;
			while (taken.has(lane)) lane++;
			segments.push({ ...x, from, to, lane });
		}
	}
	const max = tall ? MAX_TALL_LANES : MAX_LANES;
	for (const plan of plans.values()) {
		const heights: number[] = [];
		for (const s of plan.segments)
			heights[s.lane] = Math.max(heights[s.lane] ?? 0, LANE + (tall ? PROP * linesOf(s.item) : 0));
		// a single line more takes no more room than saying so
		const shown = heights.length === max + 1 ? max + 1 : Math.min(heights.length, max);
		plan.lanes = [HEAD];
		for (const h of heights.slice(0, shown)) plan.lanes.push(plan.lanes.at(-1)! + h);
		const more = heights.length > shown ? MORE : 0;
		plan.height = Math.max(EMPTY_WEEK, plan.lanes.at(-1)! + more + FOOT);
	}
	for (const [i, n] of drawn.entries()) {
		const plan = plans.get(n);
		for (let same = n + 1; plan && same < (drawn[i + 1] ?? count); same++) plans.set(same, plan);
	}
	return { first, count, plans };
}

/** Where each week begins, in px from the first; `row`: every week as tall as this one. */
export function weekTops(weeks: Weeks, row?: number): Float64Array {
	const tops = new Float64Array(weeks.count + 1);
	for (let n = 0; n < weeks.count; n++) tops[n + 1] = tops[n]! + (row ?? planOf(weeks, n).height);
	return tops;
}

/** What lies on a day of a week (`col`: which one). */
export const onDay = (plan: WeekPlan, col: number) =>
	plan.segments.filter((s) => s.from <= col && s.to >= col);
