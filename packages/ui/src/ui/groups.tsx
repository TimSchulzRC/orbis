import { type Group, groupId, groupItems, orderGroups } from "@orbis/core/groups";
import type { T } from "@orbis/core/i18n";
import { type Item, type StatusGroup, titleKey, type ViewTab } from "@orbis/core/model";
import { sidebarRoots } from "@orbis/core/placement";
import { type EvalCtx, FIELDS, pathBase, type QueryDef, viewTypeIds } from "@orbis/core/query";
import { ChevronDown, ChevronRight } from "lucide-react";
import { Children, useState } from "react";
import { itemHref, useIndex } from "../hooks";
import { titleOf, useT } from "../i18n";
import { moveOnto, useReorder } from "../lib/drag";
import { cn } from "../lib/utils";
import { ItemIcon, pal, StatusPill, tint } from "./item-look";
import { PeopleNames } from "./People";
import { Button } from "./primitives";
import type { Look } from "./view-props";

/** Built-in keys in the app language, others as the view's `fields` name them. */
export function fieldLabel(
	key: string,
	t: T,
	fields: { key: string; label: string }[] = [],
): string {
	if (key === "status" || key === "statusGroup" || key === "type" || key === "path")
		return t(`group.${key}`);
	if ((FIELDS as readonly string[]).includes(key)) return t(`field.${key}`);
	if (key === "tags") return t("item.tags");
	return fields.find((f) => titleKey(f.key) === titleKey(key))?.label ?? key;
}

/** AreaChip colours follow the area's position in the sidebar. */
const AREA_COLORS = [
	"blue",
	"green",
	"violet",
	"amber",
	"teal",
	"pink",
	"indigo",
	"brown",
	"olive",
	"red",
];
export function AreaChip({ id }: { id: string }) {
	const ix = useIndex();
	const item = ix.get(id);
	if (!item) return null;
	const pinned = sidebarRoots(ix);
	const position = Math.max(
		0,
		pinned.findIndex((p) => p.id === id),
	);
	const color = pal(AREA_COLORS[position % AREA_COLORS.length]);
	return (
		<a
			className="inline-flex max-w-full items-center truncate whitespace-nowrap rounded-full px-2 py-px text-xs font-medium hover:underline"
			href={itemHref(id)}
			style={tint(color)}
		>
			{item.title}
		</a>
	);
}

export function GroupChip({ g, by, byLabel }: { g: Group; by: string; byLabel: string }) {
	const { t } = useT();
	const ix = useIndex();
	if (by === "statusGroup" && g.key)
		return (
			<StatusPill
				option={{
					id: g.key,
					name: t(`group.${g.key}`),
					group: g.key as StatusGroup,
					color: undefined,
				}}
			/>
		);
	if (g.option)
		return (
			<StatusPill
				group={by === "status" ? (g.statusGroup as StatusGroup) : undefined}
				option={g.option}
			/>
		);
	if (g.ref && by === "area") return <AreaChip id={g.ref} />;
	if (g.ref) {
		const target = ix.get(g.ref);
		return target ? (
			<a
				className="flex min-w-0 items-center gap-1.5 text-sm font-medium hover:underline"
				href={itemHref(target.id)}
			>
				<ItemIcon className="shrink-0" item={target} size={14} />
				<span className="truncate">{titleOf(target, t)}</span>
			</a>
		) : null;
	}
	if (g.people)
		return (
			<span className="text-sm font-medium">
				<PeopleNames people={ix.peopleIn(g.people)} />
			</span>
		);
	if (by === "path")
		return (
			<span className="truncate text-sm font-medium">
				{g.path?.length ? ix.pathText(g.path) : t("group.thisLevel")}
			</span>
		);
	if (!g.key)
		return (
			<span className="text-sm text-muted-foreground">{t("group.without", { name: byLabel })}</span>
		);
	return <span className="truncate text-sm font-medium">{g.label || g.key}</span>;
}

/** A group's name with the number of its entries, over them or in a list of groups. */
export function GroupTitle({
	count,
	...chip
}: React.ComponentProps<typeof GroupChip> & { count?: number }) {
	return (
		<>
			<GroupChip {...chip} />
			<span className="text-xs tabular-nums text-muted-foreground">
				{count ?? chip.g.items.length}
			</span>
		</>
	);
}

/**
 * The groups of a view in its order, options without entries too. Ungrouped: all entries in one.
 * `sample`: how many entries are asked for their type, whose options these are.
 */
export function viewGroups(
	items: Item[],
	def: QueryDef,
	ctx: EvalCtx,
	tab?: ViewTab,
	sample?: number,
): Group[] {
	const groups = groupItems(
		items,
		def.group,
		ctx,
		pathBase(def, ctx),
		{ types: viewTypeIds(def.where, items, ctx.ix, sample), where: def.where },
		{ flow: tab?.kind === "board" },
	);
	return orderGroups(groups, tab?.groupOrder);
}

/** The shown groups and the ones hidden by hand. */
export function splitHidden(groups: Group[], tab?: ViewTab): [Group[], Group[]] {
	const hidden = new Set(tab?.hiddenGroups ?? []);
	return [
		groups.filter((g) => !hidden.has(groupId(g))),
		groups.filter((g) => hidden.has(groupId(g))),
	];
}

/**
 * Group `from` put in the place of `to` among `groups` (in the view's order, hidden ones too). The
 * whole order is kept, so it holds as groups come and go: a group of `saved` not shown now (empty,
 * its option gone) stays after the one it followed.
 */
export function groupOrderPatch(
	groups: Group[],
	from: string,
	to: string,
	saved: string[] = [],
): Partial<ViewTab> | undefined {
	const ids = groups.map(groupId);
	if (from === to || !ids.includes(from) || !ids.includes(to)) return;
	const order = moveOnto(ids, from, to);
	saved.forEach((id, n) => {
		if (order.includes(id)) return;
		order.splice(n ? order.indexOf(saved[n - 1]!) + 1 : 0, 0, id);
	});
	return { groupOrder: order };
}

/**
 * The groups of a view (`all`, in its order) parted into the shown and the hidden ones. Dragged by
 * their headings (see `useReorder`) or moved, they stay in the new order.
 */
export function useGroups(all: Group[], by: string | undefined, look: Look | undefined) {
	// ungrouped there is one group, and nothing hides it
	const tab = by ? look?.tab : undefined;
	const [groups, hidden] = splitHidden(all, tab);
	const move = (from: string, to: string) => {
		const patch = groupOrderPatch(all, from, to, tab?.groupOrder);
		if (patch) look?.onLook?.(patch);
	};
	const canOrder = !!by && !!look?.onLook && groups.length > 1;
	return { groups, hidden, canOrder, move, ...useReorder(all.map(groupId), move) };
}

/** The line above or below a group where the dragged one would land. */
export const LANDING_LINE = {
	before: "shadow-[inset_0_2px_0_0_var(--marker)]",
	after: "shadow-[inset_0_-2px_0_0_var(--marker)]",
};

export function hiddenPatch(tab: ViewTab | undefined, g: Group, hide: boolean): Partial<ViewTab> {
	const ids = (tab?.hiddenGroups ?? []).filter((x) => x !== groupId(g));
	return { hiddenGroups: hide ? [...ids, groupId(g)] : ids };
}

export function HiddenGroups({
	groups,
	by,
	byLabel,
	look,
}: {
	groups: Group[];
	by: string;
	byLabel: string;
	look?: Look;
}) {
	const { t } = useT();
	return (
		<Foldout
			className="sticky left-0 w-fit px-2 py-1"
			label={t("view.hiddenGroups", { count: groups.length })}
		>
			{groups.map((g) => (
				<li className="flex items-center gap-2" key={g.key || "_"}>
					<GroupTitle by={by} byLabel={byLabel} g={g} />
					{look?.onLook && (
						<Button
							className="tap rounded px-1.5 py-0.5 text-xs text-muted-foreground hover:bg-hover hover:text-fg"
							onClick={() => look.onLook!(hiddenPatch(look.tab, g, false))}
							variant="plain"
						>
							{t("view.showGroup")}
						</Button>
					)}
				</li>
			))}
		</Foldout>
	);
}

/** A quiet line below a view that unfolds what the view leaves out, if anything (`children`: list items). */
export function Foldout({
	label,
	className,
	children,
}: {
	label: string;
	className?: string;
	children: React.ReactNode;
}) {
	const [open, setOpen] = useState(false);
	if (!Children.count(children)) return null;
	return (
		<div className={cn("text-sm", className)}>
			<Button
				aria-expanded={open}
				className="tap-y flex items-center gap-1.5 text-muted-foreground hover:text-fg"
				onClick={() => setOpen(!open)}
				variant="plain"
			>
				{open ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
				{label}
			</Button>
			{open && <ul className="mt-1 space-y-1 pl-5">{children}</ul>}
		</div>
	);
}
