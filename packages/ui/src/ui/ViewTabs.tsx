// View tabs, shared by a type's page and query blocks. A tab's filter is added to the query.

import type { T } from "@orbis/core/i18n";
import { shortId, type ViewKind, type ViewTab } from "@orbis/core/model";
import { keyBetween } from "@orbis/core/sortkey";
import {
	CalendarDays,
	ChartGantt,
	ChevronLeft,
	ChevronRight,
	Copy,
	LayoutGrid,
	List,
	ListChecks,
	ListTree,
	Plus,
	SlidersHorizontal,
	SquareKanban,
	Table2,
	Trash2,
} from "lucide-react";
import { useContext, useState } from "react";
import { setParams, useLocalStorage, useRoute } from "../hooks";
import { useT } from "../i18n";
import { moveOnto, useReorder } from "../lib/drag";
import { cn } from "../lib/utils";
import { InlineText } from "./fields";
import { Button, InCard, MenuItem, Popover } from "./primitives";
import { KEYS } from "./storage";

export const TAB_KINDS: ViewKind[] = [
	"table",
	"board",
	"timeline",
	"calendar",
	"list",
	"gallery",
	"triage",
];
export const KIND_ICON: Record<
	ViewKind,
	React.ComponentType<{ size?: number; className?: string }>
> = {
	table: Table2,
	board: SquareKanban,
	list: List,
	tree: ListTree,
	gallery: LayoutGrid,
	triage: ListChecks,
	calendar: CalendarDays,
	timeline: ChartGantt,
};

export const tabName = (tab: Pick<ViewTab, "name" | "kind">, t: T) =>
	tab.name || t(`view.${tab.kind}`);

export const newTab = (tabs: ViewTab[], kind: ViewKind): ViewTab => ({
	id: shortId("v"),
	pos: keyBetween(tabs.at(-1)?.pos ?? null, null),
	kind,
	...(kind === "board" && { group: "status" }),
});

/** A copy of a tab, right after it. */
export function copyTab(tabs: ViewTab[], id: string, t: T): ViewTab {
	const n = tabs.findIndex((x) => x.id === id);
	const tab = tabs[n]!;
	return {
		...tab,
		id: shortId("v"),
		name: t("view.copyName", { name: tabName(tab, t) }),
		pos: keyBetween(tab.pos, tabs[n + 1]?.pos ?? null),
	};
}

/** Remembered per device. `inAddress`: also in "?view=<tab>", so a shared link shows the same tab. */
export function useTabChoice(
	key: string,
	tabs: ViewTab[],
	inAddress?: boolean,
): [ViewTab, (id: string) => void] {
	const named = useRoute().query.get("view");
	const [id, setId] = useLocalStorage<string | null>(KEYS.tab(key), null);
	const tab =
		(inAddress && named ? tabs.find((x) => x.id === named) : undefined) ??
		tabs.find((x) => x.id === id) ??
		tabs[0]!;
	return [
		tab,
		(x) => {
			setId(x);
			if (inAddress) setParams({ view: x });
		},
	];
}

export interface TabEdit {
	add: (kind: ViewKind) => void;
	rename: (id: string, name: string) => void;
	duplicate: (id: string) => void;
	remove: (id: string) => void;
	move: (id: string, pos: string) => void;
	settings: () => void;
}

/** A click on the shown tab, or a right click on any tab, opens its menu. `left` stays put while the tabs scroll. */
export function ViewTabs({
	tabs,
	active,
	onPick,
	edit,
	left,
	right,
}: {
	tabs: ViewTab[];
	active: string;
	onPick: (id: string) => void;
	edit?: TabEdit;
	left?: React.ReactNode;
	right?: React.ReactNode;
}) {
	const { t } = useT();
	const inCard = useContext(InCard);
	const [menu, setMenu] = useState<string | null>(null);
	// a right click: the menu opens there. Kept while it fades out, else it jumps below the tab
	const [point, setPoint] = useState<{ id: string; x: number; y: number } | null>(null);
	const byId = (id: string) => tabs.find((x) => x.id === id)!;
	/** Into the place of the tab `onto`. */
	const move = (id: string, onto: string) => {
		const next = moveOnto(tabs, byId(id), byId(onto));
		const n = next.indexOf(byId(id));
		edit?.move(id, keyBetween(next[n - 1]?.pos ?? null, next[n + 1]?.pos ?? null));
	};
	const order = useReorder(
		tabs.map((x) => x.id),
		move,
	);
	return (
		<div className="mb-3 flex items-end gap-2 border-b border-line">
			{left && (
				<div className="flex min-w-0 max-w-[45%] shrink-0 items-center gap-2 self-stretch py-1 pr-1">
					{left}
					<span aria-hidden className="ml-1 h-4 w-px shrink-0 bg-line" />
				</div>
			)}
			<div
				aria-label={t("view.tabs")}
				className="-mb-px flex min-w-0 flex-1 items-end overflow-x-auto [scrollbar-width:none]"
				role="tablist"
			>
				{tabs.map((tab, n) => {
					const Icon = KIND_ICON[tab.kind] ?? List;
					const on = tab.id === active;
					return (
						<Popover
							key={tab.id}
							onOpenChange={(o) => setMenu(o ? tab.id : null)}
							open={menu === tab.id}
							point={point?.id === tab.id ? point : null}
							trigger={(p) => (
								<Button
									aria-expanded={on && edit ? p["aria-expanded"] : undefined}
									aria-haspopup={on && edit ? "menu" : undefined}
									aria-selected={on}
									className={cn(
										"tap-y flex shrink-0 items-center gap-1.5 whitespace-nowrap border-b-2 px-2.5 py-2 text-sm",
										n === 0 && inCard && !left && "pl-0", // in a card the first tab starts on the heading's line
										on
											? "border-[var(--text)] font-medium text-fg"
											: "border-transparent text-muted-foreground hover:text-fg",
										order.over === tab.id && "bg-hover",
									)}
									onClick={() => {
										if (!on) onPick(tab.id);
										else if (edit) {
											setPoint(null);
											p.onClick();
										}
									}}
									onContextMenu={
										edit &&
										((e) => {
											e.preventDefault();
											setPoint({ id: tab.id, x: e.clientX, y: e.clientY });
											setMenu(tab.id);
										})
									}
									role="tab"
									variant="plain"
									{...(edit && { ...order.source(tab.id), ...order.target(tab.id) })}
								>
									<Icon className="shrink-0" size={14} />
									{tabName(tab, t)}
								</Button>
							)}
						>
							{(close) => (
								<div className="w-60">
									<div className="px-1.5 pb-1 pt-0.5">
										<InlineText
											className="rounded-md border border-line bg-bg px-2 py-1 text-sm"
											label={t("view.rename")}
											onCommit={(v) => edit!.rename(tab.id, v.trim())}
											placeholder={t(`view.${tab.kind}`)}
											value={tab.name ?? ""}
										/>
									</div>
									<MenuItem
										icon={<SlidersHorizontal size={14} />}
										onClick={() => {
											close();
											if (!on) onPick(tab.id);
											edit!.settings();
										}}
									>
										{t("view.settings")}
									</MenuItem>
									<MenuItem
										icon={<Copy size={14} />}
										onClick={() => {
											close();
											edit!.duplicate(tab.id);
										}}
									>
										{t("view.duplicate")}
									</MenuItem>
									{n > 0 && (
										<MenuItem
											icon={<ChevronLeft size={14} />}
											onClick={() => move(tab.id, tabs[n - 1]!.id)}
										>
											{t("view.moveLeft")}
										</MenuItem>
									)}
									{n < tabs.length - 1 && (
										<MenuItem
											icon={<ChevronRight size={14} />}
											onClick={() => move(tab.id, tabs[n + 1]!.id)}
										>
											{t("view.moveRight")}
										</MenuItem>
									)}
									{tabs.length > 1 && (
										<MenuItem
											danger
											icon={<Trash2 size={14} />}
											onClick={() => {
												close();
												edit!.remove(tab.id);
											}}
										>
											{t("view.remove")}
										</MenuItem>
									)}
								</div>
							)}
						</Popover>
					);
				})}
				{edit && (
					<Popover
						trigger={(p) => (
							<Button
								variant="plain"
								{...p}
								aria-label={t("view.add")}
								className="tap mb-1 ml-0.5 shrink-0 rounded-md p-1.5 text-muted-foreground hover:bg-hover hover:text-fg"
								title={t("view.add")}
							>
								<Plus size={15} />
							</Button>
						)}
					>
						{(close) =>
							TAB_KINDS.map((k) => {
								const Icon = KIND_ICON[k];
								return (
									<MenuItem
										icon={<Icon size={14} />}
										key={k}
										onClick={() => {
											close();
											edit.add(k);
										}}
									>
										{t(`view.${k}`)}
									</MenuItem>
								);
							})
						}
					</Popover>
				)}
			</div>
			{right && <div className="mb-1 flex shrink-0 items-center gap-1.5">{right}</div>}
		</div>
	);
}
