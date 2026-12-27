import { type Group, groupId, groupItems } from "@orbis/core/groups";
import { type Item, isEmpty } from "@orbis/core/model";
import { type EvalCtx, fieldOf } from "@orbis/core/query";
import { ChevronDown, ChevronRight, EyeOff } from "lucide-react";
import { useState } from "react";
import { itemHref, openItem, useRepo } from "../hooks";
import { titleOf, useT } from "../i18n";
import { left } from "../lib/drag";
import { cn, toggled } from "../lib/utils";
import { CellValue } from "./cells";
import { groupInit, groupSetter, newInit } from "./group-value";
import { fieldLabel, GroupTitle, HiddenGroups, hiddenPatch, useGroups, viewGroups } from "./groups";
import { ItemIcon } from "./item-look";
import { NewRowButton } from "./NewRow";
import { Button, IconButton } from "./primitives";
import { ProgressCount } from "./progress";
import type { ViewProps } from "./view-props";

/** The side of a column where the dragged one would land. */
const LANDING_SIDE = {
	before: "shadow-[-3px_0_0_0_var(--marker)]",
	after: "shadow-[3px_0_0_0_var(--marker)]",
};

export function BoardView({ items, def, ctx, look }: ViewProps) {
	const { t } = useT();
	const ix = ctx.ix;
	const repo = useRepo();
	const by = def.group && def.group !== "path" ? def.group : "status";
	const tab = look?.tab;
	// empty options stay as columns so there is somewhere to drag to ("Done" before anything is done)
	const all = viewGroups(items, { ...def, group: by }, ctx, tab, items.length).filter(
		(g) => !tab?.hideEmpty || g.items.length,
	);
	const { groups: columns, hidden, canOrder, ...order } = useGroups(all, by, look);
	const lanes = groupItems(items, tab?.subgroup, ctx);
	const [folded, setFolded] = useState<ReadonlySet<string>>(new Set());
	// the column of a lane a card is dragged over
	const [over, setOver] = useState<string | null>(null);
	const cardTarget = (k: string, col: Group) => ({
		onDragLeave: (e: React.DragEvent) => {
			if (left(e)) setOver(null);
		},
		onDragOver: (e: React.DragEvent) => {
			e.preventDefault();
			setOver(k);
		},
		onDrop: (e: React.DragEvent) => {
			setOver(null);
			const item = repo.get(e.dataTransfer.getData("orbis/item"));
			if (item) groupSetter(item, by, col, repo)?.();
		},
	});
	// fade the right edge while more columns are off-screen, so it is clear the board scrolls
	const [more, setMore] = useState(false);
	const scroller = (el: HTMLDivElement | null) => {
		if (!el) return;
		const check = () => setMore(el.scrollLeft + el.clientWidth < el.scrollWidth - 4);
		check();
		el.onscroll = check;
	};
	const byLabel = fieldLabel(by, t);
	return (
		<div
			className={cn(
				"-mx-2 overflow-x-auto pb-2",
				more && "[mask-image:linear-gradient(to_right,black_88%,transparent)]",
			)}
			data-sideways
			ref={scroller}
		>
			{lanes.map((lane) => {
				const inLane = new Set(lane.items.map((i) => i.id));
				const isFolded = folded.has(lane.key);
				return (
					<section className={tab?.subgroup ? "mb-4" : undefined} key={lane.key || "_"}>
						{tab?.subgroup && (
							<div className="sticky left-0 flex w-fit items-center gap-2 px-2 py-1.5">
								<Button
									aria-expanded={!isFolded}
									aria-label={t(isFolded ? "table.unfold" : "table.fold")}
									className="tap -ml-1 rounded p-0.5 text-muted-foreground hover:bg-hover hover:text-fg"
									onClick={() => setFolded(toggled(folded, lane.key))}
									variant="plain"
								>
									{isFolded ? <ChevronRight size={15} /> : <ChevronDown size={15} />}
								</Button>
								<GroupTitle by={tab.subgroup} byLabel={fieldLabel(tab.subgroup, t)} g={lane} />
							</div>
						)}
						{!isFolded && (
							<ul className="flex gap-3 px-2">
								{columns.map((col) => {
									const cards = col.items.filter((i) => inLane.has(i.id));
									const k = `${lane.key}|${col.key}`;
									const id = groupId(col);
									const landing = order.landing(id);
									// "+ New" here: the column's value and the lane's
									const init =
										look?.add &&
										groupInit(groupInit(newInit(look.add), by, col, ix), tab?.subgroup, lane, ix);
									return (
										<li
											className={cn(
												"flex w-64 shrink-0 flex-col gap-1.5 rounded-xl bg-surface-2/60 p-2",
												!cards.length && !tab?.subgroup && "w-44",
												over === k && "ring-2 ring-marker",
												landing && LANDING_SIDE[landing],
											)}
											key={col.key || "_"}
											{...(order.dragged === null ? cardTarget(k, col) : order.target(id))}
										>
											<p
												className={cn(
													"group/head flex items-center gap-2 px-1",
													canOrder && "cursor-grab active:cursor-grabbing",
												)}
												{...(canOrder && order.source(id, col.label || col.key || byLabel))}
											>
												<GroupTitle by={by} byLabel={byLabel} count={cards.length} g={col} />
												{look?.onLook && (
													<IconButton
														className="ml-auto opacity-0 focus-visible:opacity-100 group-hover/head:opacity-100 pointer-coarse:opacity-100"
														icon={EyeOff}
														iconSize={13}
														label={t("view.hideColumn")}
														onClick={() => look.onLook!(hiddenPatch(tab, col, true))}
														size="xs"
													/>
												)}
											</p>
											{/* with sub-rows the empty cells stay quiet */}
											{!cards.length && !tab?.subgroup && !init && (
												<p className="rounded-lg border border-dashed border-line px-2 py-3 text-center text-xs text-muted-foreground">
													{t("board.dropHere")}
												</p>
											)}
											{cards.map((i) => (
												<BoardCard cols={def.columns ?? []} ctx={ctx} item={i} key={i.id} />
											))}
											{init && <NewRowButton card init={init} />}
										</li>
									);
								})}
							</ul>
						)}
					</section>
				);
			})}
			<HiddenGroups by={by} byLabel={byLabel} groups={hidden} look={look} />
		</div>
	);
}

function BoardCard({ item: i, cols, ctx }: { item: Item; cols: string[]; ctx: EvalCtx }) {
	const { t } = useT();
	const shown = cols.filter((c) => !isEmpty(fieldOf(i, c, ctx.ix)?.value));
	const pr = !cols.length ? ctx.ix.progressOf(i) : undefined;
	return (
		// biome-ignore lint/a11y/noStaticElementInteractions lint/a11y/useKeyWithClickEvents: the click only widens the title link to the whole card; that link is the way for keyboards
		<div
			className="flex cursor-pointer flex-col gap-1.5 rounded-lg border border-line bg-surface p-2.5 text-sm shadow-sm hover:shadow"
			data-id={i.id}
			draggable
			onClick={(e) => {
				if (!(e.target as HTMLElement).closest("a,button,select,input")) openItem(i.id);
			}}
			onDragStart={(e) => e.dataTransfer.setData("orbis/item", i.id)}
		>
			<a className="flex items-start gap-2" draggable={false} href={itemHref(i.id)}>
				<ItemIcon className="mt-0.5 shrink-0" item={i} size={14} />
				<span className="min-w-0 flex-1 font-medium">{titleOf(i, t)}</span>
			</a>
			{shown.map((c) => (
				<span className="flex min-w-0 text-xs text-muted-foreground" key={c}>
					{c === "subtasks" ? (
						<span>{t("card.subtasks", { count: Number(fieldOf(i, c, ctx.ix)?.value) })}</span>
					) : (
						<CellValue ctx={ctx} item={i} name={c} />
					)}
				</span>
			))}
			{pr?.total ? (
				<ProgressCount
					className="text-xs text-muted-foreground"
					done={pr.done}
					numbers={pr.numbers}
					total={pr.total}
				/>
			) : null}
		</div>
	);
}
