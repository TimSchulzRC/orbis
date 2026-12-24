// The inbox tray below every page; on a desktop it floats over the page, centred in the window, or
// beside the middle where a wide sidebar or side panel would lie over it. The tray opens its panel, the list and an entry to sort; the pen beside it the
// panel at a new note.

import { inboxSince } from "@orbis/core/inbox";
import { Check, ChevronDown, ChevronUp, Inbox, SquarePen } from "lucide-react";
import { useRef } from "react";
import { ButtonGroup } from "../components/ui/button-group";
import { Backdrop } from "../components/ui/dialog";
import { Tip } from "../components/ui/tooltip";
import { useT } from "../i18n";
import { cn } from "../lib/utils";
import { InboxPanel } from "../views/Review";
import { dismissShelf, newNote, openShelf, useInboxItems, useShelf } from "./inbox";
import { Button } from "./primitives";

const FILL = 10;
/** One part of the desktop bar's button group: its own frame, joined to the next. */
const SEGMENT = "rounded-xl border border-line bg-surface";
const DAY = 86_400_000;
/** Pixels a finger moves up on the tray to open its panel. */
const SWIPE_UP = 40;

export function Tray({ desktop }: { desktop: boolean }) {
	const { t } = useT();
	const entries = useInboxItems();
	const count = entries.length;
	const { open, at } = useShelf();
	const openPanel = () => openShelf();
	const touch = useRef<number | null>(null);
	const ages = entries.map((e) => age(inboxSince(e.item))).sort((a, b) => b - a);
	// the legend of the marks, while the panel above is shut
	const tray = (
		<Tip card={<Legend ages={ages} />} label={t("tray.open", { count })} off={open}>
			<Button
				aria-expanded={open}
				aria-label={t("tray.open", { count })}
				className={cn(
					"relative flex min-w-0 items-center gap-2.5 rounded-xl py-1.5 pl-2.5 pr-2 text-left",
					desktop ? cn(SEGMENT, "min-h-11") : "min-h-10 flex-1",
					"hover:bg-hover",
				)}
				onClick={() => (open ? dismissShelf() : openPanel())}
				onTouchEnd={(e) => {
					if (
						touch.current !== null &&
						touch.current - (e.changedTouches[0]?.clientY ?? 0) > SWIPE_UP
					) {
						e.preventDefault();
						openPanel();
					}
					touch.current = null;
				}}
				onTouchStart={(e) => (touch.current = e.touches[0]!.clientY)}
				variant="plain"
			>
				<Inbox
					aria-hidden
					className={cn("shrink-0", count ? "text-muted-foreground" : "text-faint")}
					size={18}
				/>
				<span className="flex min-w-0 flex-col gap-1.5">
					<span className="text-sm font-semibold leading-none">
						{t("tray.title")} · <span className="tabular-nums text-warn">{count}</span>
					</span>
					<Fill ages={ages} />
				</span>
				{open ? (
					<ChevronDown className="text-muted-foreground" size={14} />
				) : (
					<ChevronUp className="text-muted-foreground" size={14} />
				)}
			</Button>
		</Tip>
	);
	const empty = !count && (
		<span
			className={cn(
				SEGMENT,
				"flex shrink-0 items-center gap-1.5 px-3 text-sm text-muted-foreground",
			)}
		>
			<Check className="text-ok" size={15} /> {t("tray.empty")}
		</span>
	);
	return (
		<>
			{open && <Backdrop aria-hidden className="z-30" onClick={dismissShelf} />}
			<section
				aria-label={t("tray.title")}
				// floating, only the bar and its panel take clicks; the page below shows through
				className={cn(
					"z-40",
					desktop
						? "pointer-events-none absolute inset-x-0 bottom-0 pb-4"
						: "relative shrink-0 px-3 pb-2 pt-1",
				)}
			>
				<div>
					{open && (
						// on a phone an entry takes the whole screen, as a sheet
						<div
							className={cn(
								desktop
									? // over the whole window, above the bar (44px high, 16px from the bottom)
										"pointer-events-auto fixed inset-x-6 bottom-15 mx-auto max-w-[1040px] pb-10"
									: at
										? "fixed inset-x-0 bottom-0 top-3 z-50 pt-safe"
										: "absolute inset-x-2 bottom-full pb-7",
							)}
						>
							<InboxPanel desktop={desktop} />
						</div>
					)}
					{desktop ? (
						// the inbox, the pen and, all sorted, a word on it: side by side in one frame
						// the room at the right starts with the sidebar's width (what the window has more than
						// the column), which centres the bar in the window; it never gets below the docked panel's
						<div className="flex overflow-x-clip">
							<span className="min-w-3 flex-[1_1_0px]" />
							<ButtonGroup className="pointer-events-auto shrink-0 rounded-xl shadow-[0_6px_24px_-12px_rgb(0_0_0/0.35)]">
								{tray}
								<Tip label={t("quick.title")}>
									<Button
										aria-label={t("quick.title")}
										className={cn(
											SEGMENT,
											"tap flex min-h-11 w-11 shrink-0 items-center justify-center text-muted-foreground hover:bg-hover hover:text-fg",
										)}
										onClick={() => newNote()}
										variant="plain"
									>
										<SquarePen aria-hidden size={18} />
									</Button>
								</Tip>
								{empty}
							</ButtonGroup>
							<span className="min-w-[calc(var(--docked-panel,0px)+0.75rem)] flex-[1_1_calc(100vw-100%)]" />
						</div>
					) : (
						<div className="flex items-center gap-2">
							<div className="flex min-w-0 flex-[1_0_0%]">{tray}</div>
							<Button
								aria-label={t("quick.title")}
								className="tap flex size-10 shrink-0 items-center justify-center rounded-xl border border-line hover:bg-hover"
								onClick={() => newNote()}
								variant="plain"
							>
								<SquarePen size={20} />
							</Button>
						</div>
					)}
				</div>
			</section>
		</>
	);
}

/** How long an entry has lain: 0 put down today, 1 since yesterday, 2 over a week. */
type Age = 0 | 1 | 2;
function age(since: number, now = Date.now()): Age {
	if (since >= new Date(now).setHours(0, 0, 0, 0)) return 0;
	return now - since > 7 * DAY ? 2 : 1;
}
const AGE_LOOK = ["bg-faint", "bg-inbox", "bg-danger"] as const;
const AGE_TEXT = ["tray.age.today", "tray.age.days", "tray.age.week"] as const;

/** One mark per entry on a track of ten, the oldest first, coloured by how long it has lain; past ten a "+n". */
function Fill({ ages }: { ages: Age[] }) {
	return (
		<span aria-hidden className="flex items-center gap-[3px]">
			{Array.from({ length: FILL }, (_, n) => (
				<span
					className={cn("h-1 w-2.5 rounded-full", n < ages.length ? AGE_LOOK[ages[n]!] : "bg-line")}
					// biome-ignore lint/suspicious/noArrayIndexKey: a fixed track of ten slots, never reordered
					key={n}
				/>
			))}
			{ages.length > FILL && (
				<span className="ml-0.5 text-[11px] leading-none text-muted-foreground tabular-nums">
					+{ages.length - FILL}
				</span>
			)}
		</span>
	);
}

/** What the marks mean, with how many lie in each stretch of time. */
function Legend({ ages }: { ages: Age[] }) {
	const { t } = useT();
	return (
		<div className="w-60">
			<p className="mb-2 font-semibold">{t("tray.age.title")}</p>
			<ul className="space-y-1.5">
				{AGE_LOOK.map((look, a) => (
					<li className="flex items-center gap-2" key={look}>
						<span className={cn("h-1 w-2.5 shrink-0 rounded-full", look)} />
						<span className="flex-1 text-muted-foreground">{t(AGE_TEXT[a]!)}</span>
						<span className="tabular-nums">{ages.filter((x) => x === a).length}</span>
					</li>
				))}
			</ul>
		</div>
	);
}
