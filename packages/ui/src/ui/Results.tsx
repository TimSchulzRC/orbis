import { todayISO } from "@orbis/core/date";
import { type Group, groupId, groupItems, orderGroups } from "@orbis/core/groups";
import type { ViewKind } from "@orbis/core/model";
import { type EvalCtx, pathBase, type QueryDef, runQuery } from "@orbis/core/query";
import { AlertTriangle } from "lucide-react";
import { useState } from "react";
import { useIndex } from "../hooks";
import { titleOf, useT } from "../i18n";
import { cn } from "../lib/utils";
import { BoardView } from "./Board";
import { GalleryView } from "./Gallery";
import { fieldLabel, HiddenGroups, LANDING_LINE, useGroups } from "./groups";
import { openShelf } from "./inbox";
import { Button } from "./primitives";
import { ItemRow, treeOrder } from "./Row";
import { GroupedTable } from "./Table";
import { CalendarView, TimelineView } from "./TimeViews";
import { Triage } from "./Triage";
import type { Look, ViewProps } from "./view-props";

export function useQuery(def: QueryDef, thisId?: string) {
	const ix = useIndex();
	const ctx: EvalCtx = { ix, thisId };
	const res = runQuery(def, ctx);
	return { ...res, ctx };
}

/** Rows a long result shows at first, and how many more each "more" adds. */
const FIRST_PAGE = 100;
const NEXT_PAGE = 200;
/** Views that always show every result. */
const UNPAGED: string[] = ["triage", "calendar", "timeline"];

const isInboxQuery = (def: QueryDef) => !!def.where && "inbox" in def.where;

/** Under a shortened inbox list: how much is waiting, and a clear way to work through it. */
function InboxNudge({ total }: { total: number }) {
	const { t } = useT();
	return (
		<div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 px-2 pt-1 text-sm">
			<span className="tabular-nums text-muted-foreground">
				{t("inbox.waiting", { count: total })}
			</span>
			<Button
				className="font-medium text-fg underline-offset-2 hover:underline"
				onClick={() => openShelf()}
				variant="plain"
			>
				{t("inbox.sortNow")}
			</Button>
		</div>
	);
}

function MissingTypes({ ids }: { ids: string[] }) {
	const { t } = useT();
	const ix = useIndex();
	if (!ids.length) return null;
	return (
		<p className="mb-2 flex items-center gap-1.5 rounded-lg bg-surface-2 px-2.5 py-1.5 text-xs text-warn">
			<AlertTriangle size={13} />{" "}
			{t("query.typeDeleted", {
				names: ids.map((id) => ix.all.get(id)?.schema?.name ?? id).join(", "),
			})}
		</p>
	);
}

export function Results({
	def,
	thisId,
	display,
	empty,
	look,
}: {
	def: QueryDef;
	thisId?: string;
	display?: ViewKind;
	empty?: React.ReactNode;
	look?: Look;
}) {
	const { t } = useT();
	const res = useQuery(def, thisId);
	const { total, missingTypes, ctx } = res;
	// long results render in pages, so a collection of hundreds stays responsive
	const [shown, setShown] = useState(FIRST_PAGE);
	const view = display ?? def.view ?? "list";
	const items = res.items.slice(0, UNPAGED.includes(view) ? undefined : shown);
	const props: ViewProps = { items, def, ctx, look };
	return (
		<div>
			<MissingTypes ids={missingTypes} />
			{!items.length &&
			!missingTypes.length &&
			!(look?.add && (view === "table" || view === "board")) ? (
				(empty ?? <p className="px-2 py-1.5 text-sm text-muted-foreground">{t("query.empty")}</p>)
			) : view === "table" ? (
				<GroupedTable {...props} />
			) : view === "board" ? (
				<BoardView {...props} />
			) : view === "calendar" ? (
				<CalendarView {...props} />
			) : view === "timeline" ? (
				<TimelineView {...props} />
			) : view === "tree" ? (
				<TreeView {...props} />
			) : view === "gallery" ? (
				<GalleryView {...props} />
			) : view === "triage" ? (
				<Triage items={items} />
			) : (
				<ListView {...props} />
			)}
			{def.limit &&
				total > res.items.length &&
				(isInboxQuery(def) ? (
					<InboxNudge total={total} />
				) : (
					<p className="px-2 pt-1 text-xs text-muted-foreground">
						{t("query.more", { count: total - res.items.length })}
					</p>
				))}
			{res.items.length > items.length && (
				<Button
					className="mt-2 w-full py-2 text-sm text-muted-foreground hover:text-fg"
					onClick={() => setShown(shown + NEXT_PAGE)}
					variant="plain"
				>
					{t("query.more", { count: res.items.length - items.length })}
				</Button>
			)}
		</div>
	);
}

function ListView({ items, def, ctx, look }: ViewProps) {
	const { t } = useT();
	const ix = ctx.ix;
	const by = def.group;
	const base = pathBase(def, ctx);
	const { groups, hidden, canOrder, ...order } = useGroups(
		orderGroups(groupItems(items, by, ctx, base), look?.tab?.groupOrder),
		by,
		look,
	);
	// "columns:next" in a list: each entry shows its next task below the title
	const withNext = def.columns?.includes("next");
	const byLabel = fieldLabel(by ?? "", t);
	const headingOf = (g: Group) => {
		if (!by) return;
		if (by === "path") return g.path?.length ? ix.pathText(g.path) : t("group.thisLevel");
		return (
			g.label ||
			(g.statusGroup ? t(`group.${g.statusGroup}`) : t("group.without", { name: byLabel }))
		);
	};
	return (
		<div className="-mx-2">
			{groups.map((g, gi) => {
				const heading = headingOf(g);
				const landing = order.landing(groupId(g));
				return (
					<div
						className={cn(gi > 0 && "mt-2", landing && LANDING_LINE[landing])}
						key={g.key}
						{...order.target(groupId(g))}
					>
						{heading !== undefined && (
							<p
								className={cn(
									"truncate px-2 pb-1 pt-2 text-xs font-semibold text-muted-foreground",
									canOrder && "cursor-grab active:cursor-grabbing",
								)}
								{...(canOrder && order.source(groupId(g), heading))}
							>
								{heading} · {g.items.length}
							</p>
						)}
						{treeOrder(g.items, ix).map(({ item: i, depth }) => {
							// sub-items whose parent is listed too follow it, indented. Every other entry says
							// where it lives: relative to the page, or (in global lists) its path.
							const rel = base ? ix.relPath(base, i.id) : ix.ancestors(i.id);
							const next = withNext ? ix.nextTask(i.id, todayISO()) : undefined;
							return (
								<ItemRow
									item={i}
									key={i.id}
									note={next && t("row.next", { title: titleOf(next, t) })}
									path={by !== "path" && !depth ? rel : undefined}
									sub={depth}
								/>
							);
						})}
					</div>
				);
			})}
			{by && <HiddenGroups by={by} byLabel={byLabel} groups={hidden} look={look} />}
		</div>
	);
}

function TreeView({ items, ctx }: ViewProps) {
	return (
		<div className="-mx-2">
			{treeOrder(items, ctx.ix).map(({ item, depth }) => (
				<div key={item.id} style={{ paddingLeft: depth * 18 }}>
					<ItemRow item={item} />
				</div>
			))}
		</div>
	);
}
