// Timeline: entries as bars over their period. Dragging moves the period, its start or its end;
// entries without one are listed below.

import { addDays, diffDays, todayISO } from "@orbis/core/date";
import { groupItems, orderGroups } from "@orbis/core/groups";
import { fmtDate } from "@orbis/core/i18n";
import type { Item } from "@orbis/core/model";
import { useContext, useEffect, useRef, useState } from "react";
import { itemHref, openItem, useLocalStorage, useNarrow } from "../hooks";
import { titleOf, useT } from "../i18n";
import { startPointerDrag } from "../lib/drag";
import { cn } from "../lib/utils";
import { repo } from "../repo";
import { isWeekStart, startOfWeek } from "./calendar-weeks";
import { Foldout, fieldLabel, GroupTitle, HiddenGroups, splitHidden } from "./groups";
import { ItemIcon, ItemLink } from "./item-look";
import { Button, InCard, Seg } from "./primitives";
import {
	dateKey,
	dateProp,
	draggedSpan,
	earlier,
	later,
	type Span,
	spanOf,
	writeSpan,
} from "./spans";
import { KEYS } from "./storage";
import type { ViewProps } from "./view-props";

function Undated({ items, label }: { items: Item[]; label: string }) {
	return (
		<Foldout className="mt-3" label={label}>
			{items.map((i) => (
				<li key={i.id}>
					<ItemLink item={i} />
				</li>
			))}
		</Foldout>
	);
}

const SPAN =
	"border-marker/40 bg-[color-mix(in_srgb,var(--marker)_14%,var(--surface))] hover:bg-[color-mix(in_srgb,var(--marker)_22%,var(--surface))]";

type Scale = "week" | "month";
const PX: Record<Scale, number> = { week: 28, month: 7 }; // pixels per day

/** Dragging a bar moves start and end; dragging its edges changes one of them. */
export function TimelineView({ items, def, ctx, look }: ViewProps) {
	const { t, lang } = useT();
	const inCard = useContext(InCard);
	const key = dateKey(def, items, ctx, look?.tab?.date);
	const today = todayISO();
	const [scale, setScale] = useLocalStorage<Scale>(KEYS.timelineScale, "week");
	const px = PX[scale];
	// while dragging: the changed span of one entry, written on release
	const [live, setLive] = useState<{ id: string; span: Span } | null>(null);
	const placed = new Map<string, Span>();
	if (key)
		for (const i of items) {
			const span = spanOf(i, key, ctx);
			if (span) placed.set(i.id, span);
		}
	const undated = items.filter((i) => !placed.has(i.id));
	const spans = [...placed.values()];
	// the shown range: all bars and today, with some room; at least three months
	const min = spans.reduce((m, s) => earlier(m, s.start), today);
	const max = spans.reduce((m, s) => later(m, s.end), today);
	const from = startOfWeek(addDays(min, -14), lang);
	const to = addDays(max, Math.max(30, 90 - diffDays(min, max)));
	const days = diffDays(from, to) + 1;
	const width = days * px;
	const scroller = useRef<HTMLDivElement>(null);
	const narrow = useNarrow();
	// today in view, a bit from the left
	const todayScroll = Math.max(0, diffDays(from, today) * px - 160);
	// biome-ignore lint/correctness/useExhaustiveDependencies: jumps to today when the scale or the date field changes, not when moved bars shift today's offset
	useEffect(() => {
		const el = scroller.current;
		if (el) el.scrollLeft = todayScroll;
	}, [scale, key]);
	if (!key) return <p className="px-2 py-1.5 text-sm text-muted-foreground">{t("view.noDate")}</p>;
	const by = def.group;
	const tab = look?.tab;
	const dated = items.filter((i) => placed.has(i.id));
	const [groups, hidden] = splitHidden(
		orderGroups(groupItems(dated, by, ctx), tab?.groupOrder),
		by ? tab : undefined,
	);
	const byLabel = by ? fieldLabel(by, t) : "";
	// the scale: month names (and week starts in the week scale)
	const ticks: { day: string; label: string; major: boolean }[] = [];
	for (let d = from; d <= to; d = addDays(d, 1)) {
		if (d.endsWith("-01"))
			ticks.push({
				day: d,
				label: fmtDate(lang, d, {
					month: scale === "week" ? "long" : "short",
					year: d.slice(5, 7) === "01" || scale === "week" ? "numeric" : undefined,
				}),
				major: true,
			});
		// week starts, not right next to a month name
		else if (scale === "week" && isWeekStart(d, lang) && +d.slice(8, 10) > 4)
			ticks.push({ day: d, label: String(+d.slice(8, 10)), major: false });
	}
	const canMove = (item: Item) => !!dateProp(ctx.ix.schemaOf(item), key);
	const drag = (item: Item, mode: "move" | "start" | "end", e: React.PointerEvent) => {
		if (e.button !== 0 || !canMove(item)) return;
		e.preventDefault();
		e.stopPropagation();
		const span0 = placed.get(item.id)!;
		const x0 = e.clientX;
		let span = span0;
		let moved = false;
		startPointerDrag(
			e,
			(ev) => {
				const days = Math.round((ev.clientX - x0) / px);
				if (days) moved = true;
				span = draggedSpan(span0, mode, days);
				setLive({ id: item.id, span });
			},
			() => {
				setLive(null);
				if (!moved) return void (mode === "move" && openItem(item.id));
				if (span.start !== span0.start || span.end !== span0.end)
					writeSpan(repo, item, key, span, ctx);
			},
		);
	};
	const LEFT = narrow ? 130 : 220; // the names column; on a phone it leaves room for the bars
	const row = (i: Item) => {
		const span = live?.id === i.id ? live.span : placed.get(i.id)!;
		const left = diffDays(from, span.start) * px;
		const barWidth = (diffDays(span.start, span.end) + 1) * px;
		const canEdit = canMove(i);
		return (
			<div
				className="group/row flex h-9 items-center border-b border-line hover:bg-hover"
				data-id={i.id}
				key={i.id}
			>
				<div
					className={cn(
						"sticky left-0 z-[2] flex h-full shrink-0 items-center gap-2 border-r border-line px-2 group-hover/row:bg-hover",
						inCard ? "bg-surface" : "bg-bg",
					)}
					style={{ width: LEFT }}
				>
					<ItemIcon className="shrink-0" item={i} size={14} />
					<a className="truncate hover:underline" href={itemHref(i.id)}>
						{titleOf(i, t)}
					</a>
				</div>
				<div className="relative h-full" style={{ width }}>
					<div
						className={cn(
							"absolute top-1.5 flex h-6 items-center overflow-clip whitespace-nowrap rounded-md border px-2 text-xs touch-none",
							SPAN,
							canEdit ? "cursor-grab active:cursor-grabbing" : "cursor-pointer",
						)}
						onPointerDown={(e) => drag(i, "move", e)}
						style={{ left, width: Math.max(barWidth, px) }}
						title={`${i.title} · ${span.start === span.end ? span.start : `${span.start} – ${span.end}`}`}
					>
						{canEdit && (
							<span
								aria-hidden
								className="absolute inset-y-0 left-0 w-2 cursor-ew-resize"
								onPointerDown={(e) => drag(i, "start", e)}
							/>
						)}
						{/* a long bar keeps its name in view while scrolling */}
						<span className="sticky truncate" style={{ left: LEFT + 8 }}>
							{titleOf(i, t)}
						</span>
						{canEdit && (
							<span
								aria-hidden
								className="absolute inset-y-0 right-0 w-2 cursor-ew-resize"
								onPointerDown={(e) => drag(i, "end", e)}
							/>
						)}
					</div>
				</div>
			</div>
		);
	};
	return (
		<div className="text-sm">
			<div className="mb-2 flex items-center gap-2">
				<Seg
					label={t("timeline.scale")}
					onChange={setScale}
					options={[
						{ value: "week", label: t("timeline.weeks") },
						{ value: "month", label: t("timeline.months") },
					]}
					value={scale}
				/>
				<Button
					className="tap rounded-md px-2 py-0.5 text-xs text-muted-foreground hover:bg-hover hover:text-fg"
					onClick={() => {
						if (scroller.current) scroller.current.scrollLeft = todayScroll;
					}}
					variant="plain"
				>
					{t("time.today")}
				</Button>
			</div>
			<div className="relative overflow-x-auto rounded-xl border border-line" ref={scroller}>
				<div className="relative" style={{ width: width + LEFT }}>
					<div className="sticky top-0 z-[3] flex h-8 border-b border-line bg-surface-2/60 text-xs text-muted-foreground">
						<div
							className="sticky left-0 z-[2] shrink-0 border-r border-line bg-surface-2"
							style={{ width: LEFT }}
						/>
						<div className="relative" style={{ width }}>
							{ticks.map((k) => (
								<span
									className={cn(
										"absolute top-0 h-full whitespace-nowrap border-l pl-1 pt-1.5",
										k.major ? "border-line font-medium text-muted-foreground" : "border-line/50",
									)}
									key={k.day}
									style={{ left: diffDays(from, k.day) * px }}
								>
									{k.label}
								</span>
							))}
						</div>
					</div>
					<div
						aria-hidden
						className="pointer-events-none absolute bottom-0 top-0 z-[1] w-px bg-[var(--danger)] opacity-60"
						style={{ left: LEFT + diffDays(from, today) * px + px / 2 }}
					/>
					{groups.map((g) => (
						<div key={g.key || "_"}>
							{by && (
								<div className="sticky left-0 flex h-9 w-fit items-center gap-2 px-2">
									<GroupTitle by={by} byLabel={byLabel} g={g} />
								</div>
							)}
							{g.items.map(row)}
						</div>
					))}
				</div>
			</div>
			{by && <HiddenGroups by={by} byLabel={byLabel} groups={hidden} look={look} />}
			<Undated items={undated} label={t("view.undatedRange", { count: undated.length })} />
		</div>
	);
}
