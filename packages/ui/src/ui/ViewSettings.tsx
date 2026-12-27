import { type Group, groupId } from "@orbis/core/groups";
import { titleKey, type ViewTab } from "@orbis/core/model";
import { statusProp } from "@orbis/core/traits";
import {
	ArrowDown,
	ArrowUp,
	CalendarDays,
	ChevronLeft,
	ChevronRight,
	Eye,
	EyeOff,
	GripVertical,
	Plus,
	Rows3,
	X,
} from "lucide-react";
import { useState } from "react";
import { useIndex } from "../hooks";
import { useT } from "../i18n";
import { moveOnto, useReorder } from "../lib/drag";
import { cn } from "../lib/utils";
import { fieldLabel, GroupChip, groupOrderPatch, hiddenPatch } from "./groups";
import { Button, IconButton, MenuItem } from "./primitives";
import { KIND_ICON, TAB_KINDS } from "./ViewTabs";
import { FieldIcon, nextSort, sameField, type ViewField } from "./view-fields";

type OnLook = (patch: Partial<ViewTab>) => void;

/** What the built-in keys of sorting and grouping hold, for their icon. */
const BUILTIN_KIND: Record<string, ViewField["kind"]> = {
	status: "status",
	statusGroup: "status",
	title: "text",
	type: "select",
	due: "date",
	done: "date",
	created: "builtin-date",
	updated: "builtin-date",
};

const sameKey = (a: string, b: string) => titleKey(a) === titleKey(b);

const fieldKind = (key: string, fields: ViewField[]): ViewField["kind"] =>
	fields.find((f) => sameKey(f.key, key))?.kind ?? BUILTIN_KIND[key] ?? "item";

const Heading = ({ children }: { children: string }) => (
	<p className="px-2.5 pb-1 pt-2 text-xs font-medium text-muted-foreground">{children}</p>
);

/** A line of the view's menu that leads on: what it sets and what is set now. */
function MenuRow({
	icon: Icon,
	label,
	value,
	onClick,
}: {
	icon: React.ComponentType<{ size?: number; className?: string }>;
	label: string;
	value?: string;
	onClick: () => void;
}) {
	return (
		<Button
			className="tap-row flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-sm hover:bg-hover outline-none focus-visible:bg-hover"
			data-menu-item
			onClick={onClick}
			variant="plain"
		>
			<Icon className="shrink-0 text-muted-foreground" size={15} />
			<span className="min-w-0 flex-1 truncate">{label}</span>
			<span className="max-w-28 truncate text-muted-foreground">{value}</span>
			<ChevronRight className="shrink-0 text-muted-foreground" size={14} />
		</Button>
	);
}

/** One field or none: what a view groups its entries by, or the date it places them by. */
function FieldChoice({
	keys,
	value,
	none,
	fields,
	onPick,
}: {
	keys: string[];
	value?: string;
	none: string;
	fields: ViewField[];
	onPick: (key: string | undefined) => void;
}) {
	const { t } = useT();
	return (
		<>
			<MenuItem active={!value} onClick={() => onPick(undefined)}>
				{none}
			</MenuItem>
			{keys.map((k) => (
				<MenuItem
					active={value === k}
					icon={<FieldIcon kind={fieldKind(k, fields)} />}
					key={k}
					onClick={() => onPick(k)}
				>
					{fieldLabel(k, t, fields)}
				</MenuItem>
			))}
		</>
	);
}

/** A row that is switched on or off by its eye, as in the lists of properties and groups. */
function EyeRow({
	on,
	label,
	children,
	onToggle,
	...drag
}: {
	on: boolean;
	label: string;
	children: React.ReactNode;
	onToggle: () => void;
} & React.ComponentProps<"li">) {
	return (
		<li
			className={cn(
				"flex items-center gap-2 rounded-lg py-1 pl-1 pr-1 text-sm hover:bg-hover",
				!on && "text-muted-foreground",
			)}
			{...drag}
		>
			<GripVertical
				aria-hidden
				className={cn("shrink-0 text-faint", drag.draggable ? "cursor-grab" : "invisible")}
				size={13}
			/>
			<span className="flex min-w-0 flex-1 items-center gap-2">{children}</span>
			<IconButton
				aria-pressed={on}
				icon={on ? Eye : EyeOff}
				iconSize={14}
				label={label}
				onClick={onToggle}
				size="xs"
			/>
		</li>
	);
}

function PropList({
	shown,
	fields,
	onLook,
}: {
	shown: string[];
	fields: ViewField[];
	onLook: OnLook;
}) {
	const { t } = useT();
	const order = useReorder(shown, (k, onto) => onLook({ columns: moveOnto(shown, k, onto) }));
	const hidden = fields.filter((f) => !shown.some((k) => sameKey(k, f.key)));
	return (
		<>
			<ul>
				{shown.map((k) => {
					const name = fieldLabel(k, t, fields);
					return (
						<EyeRow
							key={k}
							label={t("view.hideProp", { name })}
							on
							onToggle={() => onLook({ columns: shown.filter((x) => x !== k) })}
							{...order.source(k)}
							{...order.target(k)}
						>
							<FieldIcon kind={fieldKind(k, fields)} />
							<span className="truncate">{name}</span>
						</EyeRow>
					);
				})}
			</ul>
			{hidden.length > 0 && <Heading>{t("view.hidden")}</Heading>}
			<ul>
				{hidden.map((f) => (
					<EyeRow
						key={f.key}
						label={t("view.showProp", { name: f.label })}
						on={false}
						onToggle={() => onLook({ columns: [...shown, f.key] })}
					>
						<FieldIcon kind={f.kind} />
						<span className="truncate">{f.label}</span>
					</EyeRow>
				))}
			</ul>
		</>
	);
}

/** Every field at once: a click sorts by it, another one turns the direction. */
function SortList({
	keys,
	sorts,
	fields,
	onLook,
}: {
	keys: string[];
	sorts: NonNullable<ViewTab["sort"]>;
	fields: ViewField[];
	onLook: OnLook;
}) {
	const { t } = useT();
	// and what the view is sorted by that is no field of it (set by an agent, "progress")
	const others = sorts.map((s) => s.key).filter((x) => !keys.some((k) => sameField(k, x, fields)));
	return (
		<>
			{[...keys, ...others].map((k) => {
				const n = sorts.findIndex((s) => sameField(s.key, k, fields));
				const rule = sorts[n];
				const Arrow = rule?.desc ? ArrowDown : ArrowUp;
				const name = fieldLabel(k, t, fields);
				return (
					<div className="flex items-center rounded-lg pr-1 hover:bg-hover" key={k}>
						<Button
							aria-pressed={!!rule}
							className={cn(
								"tap-row flex min-w-0 flex-1 items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-sm outline-none focus-visible:bg-hover",
								rule && "font-medium",
							)}
							data-menu-item
							onClick={() => onLook({ sort: nextSort(sorts, k, fields) })}
							variant="plain"
						>
							<FieldIcon kind={fieldKind(k, fields)} />
							<span className="min-w-0 flex-1 truncate">{name}</span>
							{rule && (
								<span className="flex shrink-0 items-center gap-1 text-xs font-normal text-muted-foreground">
									{sorts.length > 1 && <span className="tabular-nums">{n + 1}.</span>}
									{t(rule.desc ? "view.desc" : "view.asc")}
									<Arrow size={13} />
								</span>
							)}
						</Button>
						{rule ? (
							<IconButton
								icon={X}
								iconSize={13}
								label={t("view.sortRemove", { name })}
								onClick={() => onLook({ sort: sorts.filter((_, m) => m !== n) })}
								size="xs"
							/>
						) : (
							sorts.length > 0 && (
								<IconButton
									className="text-faint"
									icon={Plus}
									iconSize={13}
									label={t("view.sortThen", { name })}
									onClick={() => onLook({ sort: [...sorts, { key: k }] })}
									size="xs"
								/>
							)
						)}
					</div>
				);
			})}
			<div className="my-1 border-t border-line" />
			{sorts.length ? (
				<MenuItem icon={<X size={14} />} onClick={() => onLook({ sort: [] })}>
					{t("view.sortClear")}
				</MenuItem>
			) : (
				<p className="px-2.5 py-1.5 text-xs text-muted-foreground">{t("view.sortNone")}</p>
			)}
		</>
	);
}

function GroupList({
	tab,
	by,
	groups,
	fields,
	onLook,
}: {
	tab: ViewTab;
	by: string;
	groups: Group[];
	fields: ViewField[];
	onLook: OnLook;
}) {
	const { t } = useT();
	const order = useReorder(groups.map(groupId), (from, onto) => {
		const patch = groupOrderPatch(groups, from, onto, tab.groupOrder);
		if (patch) onLook(patch);
	});
	return (
		<>
			<div className="my-1 border-t border-line" />
			<MenuItem
				active={!!tab.hideEmpty}
				onClick={() => onLook({ hideEmpty: !tab.hideEmpty || undefined })}
			>
				{t("view.hideEmpty")}
			</MenuItem>
			{groups.length > 1 && (
				<>
					<Heading>{t("view.visibleGroups")}</Heading>
					<ul>
						{groups.map((g) => {
							const id = groupId(g);
							const hidden = !!tab.hiddenGroups?.includes(id);
							return (
								<EyeRow
									key={g.key || "_"}
									label={t(hidden ? "view.showGroup" : "view.hideGroup")}
									on={!hidden}
									onToggle={() => onLook(hiddenPatch(tab, g, !hidden))}
									{...order.source(id)}
									{...order.target(id)}
								>
									<GroupChip by={by} byLabel={fieldLabel(by, t, fields)} g={g} />
								</EyeRow>
							);
						})}
					</ul>
				</>
			)}
		</>
	);
}

type Page = "layout" | "props" | "group" | "sub" | "date";

/**
 * What a view shows and how: a menu that leads to one page per setting. Every change is saved at
 * once. `part`: that page alone, for a popover of its own (the sort button, a query block's tools);
 * "more" is what has no tool there: properties and the date.
 */
export function ViewSettings({
	tab,
	fields,
	columns = [],
	groups,
	onLook,
	part,
}: {
	tab: ViewTab;
	fields: ViewField[];
	/** The properties shown while none are chosen. */
	columns?: string[];
	groups: Group[];
	onLook: OnLook;
	part?: "sort" | "group" | "more";
}) {
	const { t } = useT();
	const ix = useIndex();
	const [page, setPage] = useState<Page | null>(null);
	const hasStatus = [...ix.types.values()].some((x) => statusProp(x.schema));
	const groupable = [
		...(hasStatus ? ["status", "statusGroup"] : []),
		"above",
		"area",
		"type",
		"path",
		...fields
			.filter((f) => f.prop && ["select", "person", "relation"].includes(f.kind))
			.map((f) => f.key),
	];
	const sortable = [
		"title",
		...(hasStatus && !fields.some((f) => f.builtin === "status") ? ["status"] : []),
		...fields.filter((f) => f.kind !== "tags").map((f) => f.key),
	];
	const dates = fields.filter((f) => f.kind === "date" || f.kind === "builtin-date");
	const shown = tab.columns ?? columns;
	const isBoard = tab.kind === "board";
	const isCalendar = tab.kind === "calendar";
	const hasProps = tab.kind === "table" || isBoard || isCalendar;
	const hasDate = isCalendar || tab.kind === "timeline";
	const name = (key: string) => fieldLabel(key, t, fields);

	const layout = [...TAB_KINDS, ...(TAB_KINDS.includes(tab.kind) ? [] : [tab.kind])].map((k) => {
		const Icon = KIND_ICON[k];
		return (
			<MenuItem
				active={k === tab.kind}
				icon={<Icon size={14} />}
				key={k}
				onClick={() => onLook({ kind: k })}
			>
				{t(`view.${k}`)}
			</MenuItem>
		);
	});
	const props = <PropList fields={fields} onLook={onLook} shown={shown} />;
	const group = (
		<>
			<FieldChoice
				fields={fields}
				keys={groupable}
				none={t("view.noGroup")}
				onPick={(k) => onLook({ group: k })}
				value={tab.group}
			/>
			{tab.group && (
				<GroupList by={tab.group} fields={fields} groups={groups} onLook={onLook} tab={tab} />
			)}
		</>
	);
	const sub = (
		<FieldChoice
			fields={fields}
			keys={groupable.filter((g) => g !== (tab.group ?? "status"))}
			none={t("view.noGroup")}
			onPick={(k) => onLook({ subgroup: k })}
			value={tab.subgroup}
		/>
	);
	const date = (
		<FieldChoice
			fields={fields}
			keys={dates.map((f) => f.key)}
			none={t("view.dateAuto")}
			onPick={(k) => onLook({ date: k })}
			value={tab.date}
		/>
	);

	const pages: Record<Page, { title: string; body: React.ReactNode }> = {
		layout: { title: t("view.layout"), body: layout },
		props: { title: t(isBoard ? "view.cardProps" : "view.properties"), body: props },
		group: { title: t("view.groupBy"), body: group },
		sub: { title: t("view.subgroup"), body: sub },
		date: { title: t("view.date"), body: date },
	};
	const row = (to: Page, icon: (typeof KIND_ICON)["table"], value: string) => (
		<MenuRow icon={icon} label={pages[to].title} onClick={() => setPage(to)} value={value} />
	);
	const body = () => {
		if (part === "sort")
			return <SortList fields={fields} keys={sortable} onLook={onLook} sorts={tab.sort ?? []} />;
		if (part === "group")
			return (
				<>
					{group}
					{isBoard && (
						<>
							<Heading>{t("view.subgroup")}</Heading>
							{sub}
						</>
					)}
				</>
			);
		if (part === "more")
			return (
				<>
					{isCalendar && <Heading>{t("view.date")}</Heading>}
					{hasDate && date}
					{isCalendar && <Heading>{t("view.properties")}</Heading>}
					{hasProps && props}
				</>
			);
		if (page)
			return (
				<>
					<Button
						className="mb-1 flex w-full items-center gap-1 rounded-lg px-1.5 py-1 text-left text-xs font-medium text-muted-foreground hover:text-fg"
						onClick={() => setPage(null)}
						variant="plain"
					>
						<ChevronLeft size={13} /> {pages[page].title}
					</Button>
					{pages[page].body}
				</>
			);
		return (
			<>
				{row("layout", KIND_ICON[tab.kind], t(`view.${tab.kind}`))}
				{hasProps && row("props", Eye, t("view.shownCount", { count: shown.length }))}
				{tab.kind !== "triage" &&
					!isCalendar &&
					row("group", Rows3, tab.group ? name(tab.group) : t("view.noGroup"))}
				{isBoard && row("sub", Rows3, tab.subgroup ? name(tab.subgroup) : t("view.noGroup"))}
				{hasDate && row("date", CalendarDays, tab.date ? name(tab.date) : t("view.dateAuto"))}
			</>
		);
	};
	return <div className="w-[min(18rem,85vw)] text-sm">{body()}</div>;
}
