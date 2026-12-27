import { type Group, groupId } from "@orbis/core/groups";
import type { EvalCtx } from "@orbis/core/query";
import { ChevronDown, ChevronRight } from "lucide-react";
import { memo } from "react";
import {
	Table as ShadcnTable,
	TableCell as ShadcnTableCell,
	TableBody,
	TableRow,
} from "../components/ui/table";
import { itemHref, useSame, useStable, useStoredSet } from "../hooks";
import { titleOf, useT } from "../i18n";
import type { DropZone } from "../lib/drag";
import { cn } from "../lib/utils";
import { groupInit, newInit } from "./group-value";
import {
	fieldLabel,
	GroupTitle,
	HiddenGroups,
	hiddenPatch,
	LANDING_LINE,
	useGroups,
	viewGroups,
} from "./groups";
import { ItemIcon } from "./item-look";
import { NewRowButton } from "./NewRow";
import { IconButton, MenuItem, MoreMenu } from "./primitives";
import { type TreeRow, treeOrder } from "./Row";
import { KEYS } from "./storage";
import { TableCell } from "./TableCell";
import { FILLER, useColumns } from "./table-columns";
import { useRowDrag } from "./table-drag";
import type { ViewProps } from "./view-props";

/** Every group is a table of its own with the same head; without a grouping there is one. */
export function GroupedTable(props: ViewProps) {
	const { items, def, ctx, look } = props;
	const { t } = useT();
	const key = look?.key ?? "";
	const tab = look?.tab;
	const by = def.group;
	const { cols, label, head, minWidth } = useColumns(props);
	// empty groups show too (every type, every option) unless the view hides them
	const all = viewGroups(items, def, ctx, tab).filter(
		(g) => !by || !tab?.hideEmpty || g.items.length,
	);
	const { groups, hidden, canOrder, move, ...order } = useGroups(all, by, look);
	// grouped by place with everything on this level: one table without a heading
	const heads = !!by && !(by === "path" && all.length === 1 && !all[0]!.key);
	const byLabel = by ? fieldLabel(by, t, [{ key: by, label: label(by) }]) : "";
	const [folded, fold, setFolded] = useStoredSet(KEYS.fold(key));
	const [opened, setOpened] = useStoredSet(KEYS.open(key));
	const open = useStable(setOpened);
	const rowDrag = useRowDrag(all, props, (id) => open(id, true));
	const aim = rowDrag.aim;
	const shownCols = useSame(cols);
	const groupMenu = (g: Group, n: number) => (close: () => void) => {
		const entry = (text: string, action: () => void, active?: boolean) => (
			<MenuItem
				active={active}
				onClick={() => {
					close();
					action();
				}}
			>
				{text}
			</MenuItem>
		);
		const moveTo = (onto: Group) => move(groupId(g), groupId(onto));
		const onLook = look?.onLook;
		return (
			<>
				{onLook && entry(t("view.hideGroup"), () => onLook(hiddenPatch(tab, g, true)))}
				{canOrder && n > 0 && entry(t("table.groupUp"), () => moveTo(groups[n - 1]!))}
				{canOrder &&
					n < groups.length - 1 &&
					entry(t("table.groupDown"), () => moveTo(groups[n + 1]!))}
				{entry(t("table.foldOthers"), () =>
					setFolded(groups.map((x) => x.key).filter((k) => k !== g.key)),
				)}
				{entry(t("table.unfoldAll"), () => setFolded([]))}
				{onLook &&
					entry(
						t("view.hideEmpty"),
						() => onLook({ hideEmpty: !tab?.hideEmpty || undefined }),
						!!tab?.hideEmpty,
					)}
			</>
		);
	};
	return (
		<div className="-mx-2 pb-2 text-sm">
			{groups.map((g, n) => {
				const id = groupId(g);
				const isFolded = heads && folded.has(g.key);
				const init = look?.add && groupInit(newInit(look.add), by, g, ctx.ix);
				const landing = order.landing(id);
				return (
					<section
						aria-label={heads ? g.label || g.key || byLabel : undefined}
						className={cn(
							"[content-visibility:auto] [contain-intrinsic-size:auto_300px]",
							heads && (isFolded ? "mb-0.5" : "mb-3"),
							aim && "group" in aim && aim.group === g.key && "rounded-lg ring-2 ring-marker",
							landing && LANDING_LINE[landing],
						)}
						key={g.key || "_"}
						{...(order.dragged === null ? rowDrag.group(g) : order.target(id))}
					>
						{heads && (
							<div
								className={cn(
									"group/head sticky left-0 flex w-fit max-w-full items-center gap-2 px-2 py-1.5",
									canOrder && "cursor-grab active:cursor-grabbing",
								)}
								{...(canOrder && order.source(id, g.label || g.key || byLabel))}
							>
								<IconButton
									aria-expanded={!isFolded}
									className="-ml-1"
									icon={isFolded ? ChevronRight : ChevronDown}
									iconSize={15}
									label={t(isFolded ? "table.unfold" : "table.fold")}
									onClick={() => fold(g.key, !isFolded)}
									size="xs"
								/>
								<GroupTitle by={by} byLabel={byLabel} g={g} />
								<span className="flex items-center gap-0.5 opacity-0 transition-opacity focus-within:opacity-100 group-hover/head:opacity-100 pointer-coarse:opacity-100">
									<MoreMenu align="left" iconSize={15} label={t("table.groupMenu")} size="xs">
										{groupMenu(g, n)}
									</MoreMenu>
									{init && <NewRowButton compact init={init} />}
								</span>
							</div>
						)}
						{!isFolded && (
							<ShadcnTable
								className="table-fixed border-collapse [&_:is(a,button,input)]:scroll-mt-12"
								head={head(true)}
								// up to the right edge of the content: the wrapper reaches 0.5rem past it on both sides
								style={{ width: "calc(100% - 0.5rem)", minWidth }}
							>
								{head(false)}
								<TableBody>
									{shownRows(treeOrder(g.items, ctx.ix), opened).map((row) => (
										<Row
											{...row}
											cols={shownCols}
											ctx={ctx}
											drag={rowDrag.rows}
											group={g.key}
											isOpen={opened.has(row.item.id)}
											key={row.item.id}
											landing={
												aim && "row" in aim && aim.row === row.item.id ? aim.zone : undefined
											}
											onOpen={open}
										/>
									))}
								</TableBody>
							</ShadcnTable>
						)}
						{!isFolded && init && (
							<div className="sticky left-0 w-fit">
								<NewRowButton init={init} />
							</div>
						)}
					</section>
				);
			})}
			{by && <HiddenGroups by={by} byLabel={byLabel} groups={hidden} look={look} />}
		</div>
	);
}

/** Without what lies below a closed entry. */
function shownRows(rows: TreeRow[], opened: Set<string>): TreeRow[] {
	let hideBelow = Number.POSITIVE_INFINITY;
	return rows.filter(({ item, depth, kids }) => {
		if (depth > hideBelow) return false;
		hideBelow = kids && !opened.has(item.id) ? depth : Number.POSITIVE_INFINITY;
		return true;
	});
}

/**
 * What shows where a dragged row lands, as in the sidebar: a line between two rows, a frame around
 * the row it goes into.
 */
const AIM: Record<DropZone, string> = {
	before: "[&>td]:shadow-[inset_0_2px_0_0_var(--marker)]",
	after: "[&>td]:shadow-[inset_0_-2px_0_0_var(--marker)]",
	inside: cn(
		"[&>td]:shadow-[inset_0_2px_0_0_var(--marker),inset_0_-2px_0_0_var(--marker)]",
		"[&>td:first-child]:shadow-[inset_2px_2px_0_0_var(--marker),inset_0_-2px_0_0_var(--marker)]",
		"[&>td:last-child]:shadow-[inset_-2px_2px_0_0_var(--marker),inset_0_-2px_0_0_var(--marker)]",
	),
};

/** Memoized: dragging a row or a column's border renders the table with every move of the pointer. */
const Row = memo(function Row({
	item,
	depth,
	kids,
	group,
	cols,
	ctx,
	isOpen,
	onOpen,
	drag,
	landing,
}: TreeRow & {
	group: string;
	cols: string[];
	ctx: EvalCtx;
	isOpen: boolean;
	onOpen: (id: string, open: boolean) => void;
	drag: ReturnType<typeof useRowDrag>["rows"];
	landing?: DropZone;
}) {
	const { t } = useT();
	const openKids = kids > 0 && isOpen;
	return (
		<TableRow
			className={cn("group/row hover:bg-hover", landing && AIM[landing])}
			data-id={item.id}
			onDragLeave={drag.leave}
			onDragOver={(e) => drag.over(e, item, group, openKids)}
			onDrop={(e) => drag.drop(e, item, group, openKids)}
		>
			<ShadcnTableCell className="border-b border-line px-2 py-1 align-middle">
				{/* biome-ignore lint/a11y/noStaticElementInteractions: only starts a drag; the entry's page and the cells change its place and values by keyboard */}
				<span
					className="flex min-w-0 items-center gap-1"
					draggable
					onDragEnd={drag.end}
					onDragStart={(e) => drag.start(e, item, group)}
					style={{ paddingLeft: depth * 20 }}
				>
					{kids ? (
						<IconButton
							aria-expanded={isOpen}
							className="-ml-1 shrink-0 hover:bg-surface-2"
							icon={isOpen ? ChevronDown : ChevronRight}
							iconSize={14}
							label={t(isOpen ? "table.closeSub" : "table.openSub", { count: kids })}
							onClick={() => onOpen(item.id, !isOpen)}
							size="xs"
						/>
					) : (
						depth > 0 && <span className="w-4 shrink-0" />
					)}
					<a
						className="flex min-w-0 items-center gap-2 hover:underline"
						draggable={false}
						href={itemHref(item.id)}
					>
						<ItemIcon className="shrink-0" item={item} size={14} />
						<span className="truncate font-medium">{titleOf(item, t)}</span>
					</a>
					{kids > 0 && !isOpen && (
						<span className="shrink-0 text-xs tabular-nums text-muted-foreground">{kids}</span>
					)}
				</span>
			</ShadcnTableCell>
			{cols.map((c) => (
				<ShadcnTableCell
					className="overflow-hidden border-b border-l border-line px-2 py-1 align-middle text-muted-foreground"
					key={c}
				>
					<TableCell col={c} ctx={ctx} item={item} />
				</ShadcnTableCell>
			))}
			<ShadcnTableCell aria-hidden className={FILLER} />
		</TableRow>
	);
});
