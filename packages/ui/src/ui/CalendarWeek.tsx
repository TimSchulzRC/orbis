// What a week of the calendar shows: its days, the entries on them, and a whole day as a list.

import { addDays, withTime } from "@orbis/core/date";
import { fmtDate, type Lang } from "@orbis/core/i18n";
import type { Item, ItemInit } from "@orbis/core/model";
import type { EvalCtx } from "@orbis/core/query";
import { statusOf } from "@orbis/core/traits";
import { Plus } from "lucide-react";
import { memo } from "react";
import { itemHref } from "../hooks";
import { titleOf, useT } from "../i18n";
import { cn } from "../lib/utils";
import type { useDayDrag } from "./calendar-drag";
import { type Dated, onDay, type Segment, type WeekPlan } from "./calendar-weeks";
import { CardValue, filledColumns } from "./cells";
import { ItemIcon, itemLook, optionColor } from "./item-look";
import { NewRowButton } from "./NewRow";
import { Button, IconButton, Popover } from "./primitives";
import type { Span } from "./spans";

/** What all weeks and days share: the same object until something of it changes. */
export interface Cal {
	ctx: EvalCtx;
	/** The view's properties, shown below an entry's title. */
	cols: string[];
	today: string;
	/** Small cells with a dot per entry; the picked day is listed below the weeks. */
	compact: boolean;
	source: ReturnType<typeof useDayDrag>["source"];
	/** A new entry on this day; undefined where the view makes none. */
	initOn?: (day: string) => ItemInit | undefined;
	/** The chosen day, which the keyboard goes on from. */
	pick: (day: string) => void;
	/** Shows all of a day, with the field for a new entry (`typing`); null closes it. */
	open: (day: string | null, typing?: boolean) => void;
}

/** Dots a small cell has room for. */
const MAX_DOTS = 4;
/** Room below an entry, in px. */
const GAP = 3;

const TINTED =
	"border-[color-mix(in_srgb,var(--tone)_40%,transparent)] bg-[color-mix(in_srgb,var(--tone)_14%,var(--surface))] hover:bg-[color-mix(in_srgb,var(--tone)_22%,var(--surface))]";

/** The colour of an entry's status; without properties to read it is what tells entries apart. */
const statusTone = (item: Item, ctx: EvalCtx) => {
	const status = statusOf(item, ctx.ix.schemaOf(item));
	return status && optionColor(status.option);
};

const isDone = (item: Item, ctx: EvalCtx) =>
	statusOf(item, ctx.ix.schemaOf(item))?.group === "done";

const clock = (lang: Lang, day: string, time: string) => fmtDate(lang, withTime(day, time), {});

/** "14:30 – 16:00" for an entry of one day, "28. Dez. – 3. Jan." for one over several. */
function whenOf({ span, days, time, endTime }: Dated, lang: Lang): string | undefined {
	if (days === 1 && !time) return undefined;
	const part = (day: string, at?: string) =>
		days === 1
			? at && clock(lang, day, at)
			: fmtDate(lang, withTime(day, at), { day: "numeric", month: "short" });
	return [part(span.start, time), part(span.end, endTime)].filter(Boolean).join(" – ");
}

/** The title as a link over the whole entry; a link among the properties keeps its own place. */
const COVER = "after:absolute after:inset-0";
const PROPS = "pointer-events-none relative z-[1] flex min-w-0 [&_a]:pointer-events-auto";
/** Held by a finger it is carried: no text gets selected, no link menu opens. */
const HELD = "select-none [-webkit-touch-callout:none]";

function Tone({ color }: { color?: string }) {
	return color ? (
		<span
			aria-hidden
			className="absolute inset-y-1 left-1 w-[3px] rounded-full"
			style={{ background: color }}
		/>
	) : null;
}

/** An entry in a week, as wide as the days it lies on. */
function Bar({ s, week, plan, cal }: { s: Segment; week: string; plan: WeekPlan; cal: Cal }) {
	const { t, lang } = useT();
	const { item, span } = s;
	const { ctx, cols } = cal;
	const before = span.start < week;
	const after = span.end > addDays(week, 6);
	const tone = cols.length ? undefined : statusTone(item, ctx);
	const top = plan.lanes[s.lane]!;
	return (
		<div
			className={cn(
				"absolute overflow-hidden rounded-md border px-1.5 text-xs",
				HELD,
				s.days === 1 ? "border-line bg-surface shadow-sm hover:bg-hover" : TINTED,
				s.days === 1 && tone && "pl-2.5",
				before && "rounded-l-none border-l-0",
				after && "rounded-r-none border-r-0",
			)}
			data-id={item.id}
			style={
				{
					"--tone": tone ?? "var(--marker)",
					top,
					height: plan.lanes[s.lane + 1]! - top - GAP,
					left: `calc(${(s.from / 7) * 100}% + ${before ? 0 : 4}px)`,
					right: `calc(${((6 - s.to) / 7) * 100}% + ${after ? 0 : 3}px)`,
				} as React.CSSProperties
			}
			title={titleOf(item, t)}
			{...cal.source(item)}
		>
			{s.days === 1 && <Tone color={tone} />}
			<a
				className={cn(
					"flex h-5 items-center gap-1",
					COVER,
					isDone(item, ctx) && "text-muted-foreground",
				)}
				draggable={false}
				href={itemHref(item.id)}
				tabIndex={-1}
			>
				<ItemIcon className="shrink-0" item={item} size={12} />
				{s.time && !before && (
					<time className="shrink-0 text-muted-foreground">{clock(lang, span.start, s.time)}</time>
				)}
				<span className="truncate">{titleOf(item, t)}</span>
			</a>
			{filledColumns(item, cols, ctx).map((c) => (
				<span
					className={cn(PROPS, "h-[19px] items-start overflow-hidden text-muted-foreground")}
					key={c}
				>
					<span className="min-w-0 truncate">
						<CardValue ctx={ctx} item={item} name={c} />
					</span>
				</span>
			))}
		</div>
	);
}

/** An entry in a list: of a day, or of those without a date (`day`: null). */
export function ListEntry({
	item,
	when,
	day,
	cal: { ctx, cols, source },
}: {
	item: Item;
	when?: string;
	day: string | null;
	cal: Cal;
}) {
	const { t } = useT();
	const tone = cols.length ? undefined : statusTone(item, ctx);
	return (
		<li
			className={cn("tap-row relative flex gap-2 rounded-lg py-1.5 pl-3 pr-2 hover:bg-hover", HELD)}
			data-id={item.id}
			{...source(item, day)}
		>
			<Tone color={tone} />
			<ItemIcon className="mt-0.5 shrink-0" item={item} size={15} />
			<span className="min-w-0 flex-1">
				<a
					className={cn("block truncate", COVER, isDone(item, ctx) && "text-muted-foreground")}
					draggable={false}
					href={itemHref(item.id)}
				>
					{titleOf(item, t)}
				</a>
				{filledColumns(item, cols, ctx).map((c) => (
					<span className={cn(PROPS, "mt-0.5 text-xs text-muted-foreground")} key={c}>
						<CardValue ctx={ctx} item={item} name={c} />
					</span>
				))}
			</span>
			{when && (
				<time className="mt-0.5 shrink-0 text-xs leading-4 text-muted-foreground">{when}</time>
			)}
		</li>
	);
}

/** All entries of a day, and a new one for it. */
export function DayList({
	day,
	entries,
	typing,
	cal,
}: {
	day: string;
	entries: Dated[];
	typing?: boolean;
	cal: Cal;
}) {
	const { t, lang } = useT();
	const init = cal.initOn?.(day);
	return (
		<>
			<p className="px-3 pb-1 pt-1.5 text-sm font-medium">
				{fmtDate(lang, day, {
					weekday: "long",
					day: "numeric",
					month: "long",
					year: day.slice(0, 4) === cal.today.slice(0, 4) ? undefined : "numeric",
				})}
			</p>
			{entries.length ? (
				<ul>
					{entries.map((x) => (
						<ListEntry cal={cal} day={day} item={x.item} key={x.item.id} when={whenOf(x, lang)} />
					))}
				</ul>
			) : (
				!typing && <p className="px-3 py-1 text-sm text-muted-foreground">{t("cal.free")}</p>
			)}
			{init && (
				<div className="px-1 py-1">
					<NewRowButton card init={init} typing={typing} />
				</div>
			)}
		</>
	);
}

/** The day's number; the first of a month says which. */
function DayNumber({ day, cal: { today, compact } }: { day: string; cal: Cal }) {
	const { lang } = useT();
	const first = day.endsWith("-01");
	return (
		<span
			className={cn(
				"inline-flex h-6 min-w-6 items-center justify-center whitespace-nowrap rounded-full px-1.5 text-xs tabular-nums",
				first && compact && "text-[11px]",
				day === today
					? "bg-ink font-medium text-ink-text"
					: first
						? "font-semibold text-fg"
						: "text-muted-foreground",
			)}
		>
			{first
				? fmtDate(lang, day, {
						day: "numeric",
						month: "short",
						year: day.endsWith("-01-01") && !compact ? "numeric" : undefined,
					})
				: +day.slice(8, 10)}
		</span>
	);
}

/**
 * One week. The rest of a day shows with its number; the entries themselves are no tab stops, or a
 * year of them would lie between the calendar and what follows it.
 */
export const CalendarWeek = memo(function CalendarWeek({
	start,
	plan,
	top,
	height,
	picked,
	landing,
	opened,
	typing,
	aside,
	cal,
}: {
	start: string;
	plan: WeekPlan;
	top: number;
	height: number;
	/** The chosen day, if it lies in this week. */
	picked?: string;
	/** The days a dragged entry would lie on, if any of this week's. */
	landing?: Span;
	opened?: string;
	typing?: boolean;
	aside?: boolean;
	cal: Cal;
}) {
	const { t, lang } = useT();
	const { compact } = cal;
	const lanes = plan.lanes.length - 1;
	return (
		<div className="absolute inset-x-0 grid grid-cols-7 contain-content" style={{ top, height }}>
			{Array.from({ length: 7 }, (_, col) => {
				const day = addDays(start, col);
				const entries = onDay(plan, col);
				const date = fmtDate(lang, day, { day: "numeric", month: "long", year: "numeric" });
				const label = t("cal.day", {
					date: `${fmtDate(lang, day, { weekday: "long" })}, ${date}`,
					count: entries.length,
				});
				const more = entries.filter((s) => s.lane >= lanes).length;
				const cell = cn(
					"relative min-w-0 border-t border-line",
					col > 0 && "border-l",
					// a line where a month begins
					+day.slice(8, 10) <= 7 && "border-t-faint",
					col > 0 && day.endsWith("-01") && "border-l-faint",
					landing &&
						landing.start <= day &&
						landing.end >= day &&
						"bg-hover shadow-[inset_0_0_0_2px_var(--marker)]",
				);
				const number = <DayNumber cal={cal} day={day} />;
				const stop = { "data-day": day, tabIndex: day === picked ? 0 : -1 };
				if (compact)
					return (
						<Button
							aria-label={label}
							aria-pressed={day === picked}
							className={cn(
								cell,
								"flex flex-col items-center gap-1 pt-1.5 outline-offset-[-2px]",
								day === picked && "bg-hover",
							)}
							key={day}
							onClick={() => cal.pick(day)}
							variant="plain"
							{...stop}
						>
							{number}
							<span className="flex h-1.5 gap-0.5">
								{entries.slice(0, MAX_DOTS).map(({ item }) => (
									<span
										className="size-1.5 rounded-full"
										key={item.id}
										style={{
											background: statusTone(item, cal.ctx) ?? itemLook(item, cal.ctx.ix).color,
										}}
									/>
								))}
							</span>
						</Button>
					);
				return (
					<div className={cn(cell, "group/day")} key={day}>
						<Popover
							aside={aside}
							onOpenChange={(o) => cal.open(o ? day : null)}
							open={day === opened}
							trigger={(p) => (
								<Button
									aria-label={label}
									className="m-0.5 rounded-full hover:bg-hover"
									title={date}
									variant="plain"
									{...stop}
									{...p}
								>
									{number}
								</Button>
							)}
						>
							<div className="w-72">
								<DayList cal={cal} day={day} entries={entries} typing={typing} />
							</div>
						</Popover>
						{cal.initOn?.(day) && (
							<IconButton
								className="absolute right-1 top-1 opacity-0 focus-visible:opacity-100 group-hover/day:opacity-100 pointer-coarse:hidden"
								icon={Plus}
								iconSize={14}
								label={t("cal.newOn", { date })}
								onClick={() => cal.open(day, true)}
								size="xs"
								tabIndex={-1}
							/>
						)}
						{more > 0 && (
							<Button
								className="absolute inset-x-1 z-[1] truncate rounded px-1 text-left text-xs leading-[18px] text-muted-foreground hover:bg-hover hover:text-fg"
								onClick={() => cal.open(day)}
								style={{ top: plan.lanes.at(-1) }}
								tabIndex={-1}
								variant="plain"
							>
								{t("cal.more", { count: more })}
							</Button>
						)}
					</div>
				);
			})}
			{!compact &&
				plan.segments
					.filter((s) => s.lane < lanes)
					.map((s) => <Bar cal={cal} key={s.item.id} plan={plan} s={s} week={start} />)}
		</div>
	);
});
