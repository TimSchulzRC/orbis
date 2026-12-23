// The inbox panel's own tabs beside "Inbox": each lists all its filter matches, whether it lies in
// the inbox or not, one line per entry to tick off (setup brings "To-dos", all tasks). A tab is data
// in the workspace's settings, like the inbox rule; the app gives no type a role here. Its filter,
// sorting, grouping, the properties a line shows and the statuses it folds are the user's to change.
// Open entries come first; below, folded, the statuses it sets aside ("Paused") and the done ones.
// A quick filter on top narrows by status or select options. A line opens in place with its
// properties and what can be done with it; the page is for writing. A new entry gets what the
// filter asks for (a type, tags, a place).
import { sameValue } from "@orbis/core/equal";
import type { Index } from "@orbis/core/graph";
import { fmtDate, type Lang } from "@orbis/core/i18n";
import { type Item, type TypeItem, titleKey } from "@orbis/core/model";
import {
	type Cond,
	fieldOf,
	groupId,
	groupItems,
	initFromWhere,
	orderGroups,
	pathBase,
	runQuery,
	tabDef,
} from "@orbis/core/query";
import { columnChoices } from "@orbis/core/tabs";
import { defaultOption, dueOf, firstOfGroup, statusOf, statusProp } from "@orbis/core/traits";
import {
	AlertTriangle,
	ArrowDown,
	ArrowUp,
	CalendarDays,
	Check,
	ChevronDown,
	ChevronLeft,
	ChevronRight,
	FolderInput,
	ListFilter,
	Maximize2,
	Pause,
	Plus,
	SlidersHorizontal,
	Trash2,
	X,
} from "lucide-react";
import { useRef, useState } from "react";
import { replica, useAccounts } from "../accounts";
import { Input } from "../components/ui/input";
import { itemPath, spaceHref, useIndex, useRepo } from "../hooks";
import { titleOf, useT } from "../i18n";
import { cn } from "../lib/utils";
import { CellValue } from "./cells";
import { notify } from "./feedback";
import { InlineText } from "./fields";
import { fieldLabel, viewGroups } from "./groups";
import {
	addTab,
	type CaptureKeep,
	captureInTab,
	editTab,
	type InboxEntry,
	type InboxTab,
	moveTab,
	newInit,
	newInTab,
	removeTab,
	setQuickFilter,
	type TabPart,
	type TabResult,
	useInboxSpaces,
	useInboxTabs,
	useQuickFilters,
} from "./inbox";
import { DueLabel, ItemIcon, StatusGlyph, statusColor, TypeGlyph } from "./item-look";
import { PropertyBlock } from "./Properties";
import { Button, Dialog, DraftBar, IconButton, MenuItem, Popover } from "./primitives";
import { QueryEditor } from "./QueryEditor";
import { pathLabel, setStatus } from "./Row";
import { SpaceScope } from "./Spaces";
import { usePickers, useTriageActions } from "./TriageActions";
import { useViewFields, ViewSettings } from "./Views";

/** "Darüber": where an entry is sorted to. A line shows it unless its tab chose other columns. */
const PLACE = "above";
const LINE_COLUMNS = [PLACE];

/**
 * "Inbox" and the inbox's own tabs, each with how many. A click on the shown tab, or a right click
 * on any, opens its menu; "+" adds one. `active`: the shown tab's key, null for "Inbox".
 */
export function InboxTabsBar({
	tabs,
	counts,
	inboxCount,
	active,
	onPick,
}: {
	tabs: InboxTab[];
	counts: number[];
	inboxCount: number;
	active: string | null;
	onPick: (key: string | null) => void;
}) {
	const { t } = useT();
	const [menu, setMenu] = useState<string | null>(null);
	const [filtering, setFiltering] = useState<string | null>(null);
	const filterTab = tabs.find((x) => x.key === filtering);
	return (
		<>
			<h2 className="sr-only">{t("tray.title")}</h2>
			<div
				aria-label={t("inbox.show")}
				className="-ml-1.5 flex min-w-0 items-center gap-1 overflow-x-auto [scrollbar-width:none]"
				role="tablist"
			>
				<TabButton
					count={inboxCount}
					label={t("tray.title")}
					on={active === null}
					onClick={() => onPick(null)}
					tone="text-warn"
				/>
				{/* keyed by the tab's id: renamed, it keeps its menu open */}
				{tabs.map((tab, n) => (
					<Popover
						key={tabId(tab)}
						onOpenChange={(o) => setMenu(o ? tabId(tab) : null)}
						open={menu === tabId(tab)}
						trigger={(p) => (
							<TabButton
								count={counts[n] ?? 0}
								expanded={active === tab.key ? p["aria-expanded"] : undefined}
								label={tab.name}
								on={active === tab.key}
								onClick={() => (active === tab.key ? p.onClick() : onPick(tab.key))}
								onContextMenu={(e) => {
									e.preventDefault();
									setMenu(tabId(tab));
								}}
							/>
						)}
					>
						{(close) => (
							<TabMenu
								first={n === 0}
								last={n === tabs.length - 1}
								onFilter={() => {
									close();
									setFiltering(tab.key);
								}}
								onRemoved={() => {
									close();
									if (active === tab.key) onPick(null);
								}}
								onRenamed={(key) => active === tab.key && onPick(key)}
								tab={tab}
							/>
						)}
					</Popover>
				))}
			</div>
			<AddTab
				onAdded={(key, custom) => {
					onPick(key);
					if (custom) setFiltering(key);
				}}
			/>
			{filterTab && <TabFilter onClose={() => setFiltering(null)} tab={filterTab} />}
		</>
	);
}

/** What stays of a tab while it is renamed: its first workspace's tab id (ids repeat across workspaces). */
const tabId = (tab: InboxTab) => `${tab.parts[0]!.space}/${tab.parts[0]!.tab.id}`;

function TabButton({
	label,
	count,
	on,
	tone = "text-fg",
	expanded,
	onClick,
	onContextMenu,
}: {
	label: string;
	count: number;
	on: boolean;
	tone?: string;
	expanded?: boolean;
	onClick: () => void;
	onContextMenu?: (e: React.MouseEvent) => void;
}) {
	return (
		<Button
			aria-expanded={expanded}
			aria-haspopup={expanded === undefined ? undefined : "menu"}
			aria-selected={on}
			className={cn(
				"tap-y shrink-0 whitespace-nowrap rounded-md px-1.5 py-0.5 text-[15px] font-semibold",
				on ? "text-fg" : "text-muted-foreground hover:bg-hover hover:text-fg",
			)}
			onClick={onClick}
			onContextMenu={onContextMenu}
			role="tab"
			variant="plain"
		>
			{label} <span className={cn("tabular-nums", on && tone)}>{count}</span>
		</Button>
	);
}

/** A tab's menu: its name, its filter, how it shows its entries, its place, and away with it. */
function TabMenu({
	tab,
	first,
	last,
	onFilter,
	onRenamed,
	onRemoved,
}: {
	tab: InboxTab;
	first: boolean;
	last: boolean;
	onFilter: () => void;
	onRenamed: (key: string) => void;
	onRemoved: () => void;
}) {
	const { t, lang } = useT();
	const [settings, setSettings] = useState<"look" | "aside" | null>(null);
	if (settings)
		return (
			<SpaceScope id={tab.parts[0]!.space}>
				{settings === "look" ? (
					<TabSettings onBack={() => setSettings(null)} tab={tab} />
				) : (
					<TabAside onBack={() => setSettings(null)} tab={tab} />
				)}
			</SpaceScope>
		);
	return (
		<div className="w-60">
			<div className="px-1.5 pb-1 pt-0.5">
				<InlineText
					className="rounded-md border border-line bg-bg px-2 py-1 text-sm"
					label={t("view.rename")}
					onCommit={(v) => {
						const name = v.trim();
						if (!name || name === tab.name) return;
						editTab(tab, { name }, lang);
						onRenamed(titleKey(name));
					}}
					value={tab.name}
				/>
			</div>
			<MenuItem icon={<ListFilter size={14} />} onClick={onFilter}>
				{t("inbox.tabFilter")}
			</MenuItem>
			<MenuItem icon={<SlidersHorizontal size={14} />} onClick={() => setSettings("look")}>
				{t("view.settings")}
			</MenuItem>
			<MenuItem icon={<Pause size={14} />} onClick={() => setSettings("aside")}>
				{t("inbox.aside")} …
			</MenuItem>
			{!first && (
				<MenuItem icon={<ChevronLeft size={14} />} onClick={() => moveTab(tab, -1)}>
					{t("view.moveLeft")}
				</MenuItem>
			)}
			{!last && (
				<MenuItem icon={<ChevronRight size={14} />} onClick={() => moveTab(tab, 1)}>
					{t("view.moveRight")}
				</MenuItem>
			)}
			<MenuItem
				danger
				icon={<Trash2 size={14} />}
				onClick={() => {
					const back = removeTab(tab);
					onRemoved();
					notify.undo(t("view.removed", { name: tab.name }), back);
				}}
			>
				{t("view.remove")}
			</MenuItem>
		</div>
	);
}

/** Sorting, grouping and the properties a line shows, as a type's views have them. */
function TabSettings({ tab, onBack }: { tab: InboxTab; onBack: () => void }) {
	const { lang } = useT();
	const ix = useIndex();
	const view = tab.parts[0]!.tab;
	const def = tabDef(undefined, view);
	const items = runQuery(def, { ix }).items;
	const fields = useViewFields(def.where, items);
	return (
		<div>
			<Button
				className="mb-1 flex w-full items-center gap-1 rounded-lg px-1.5 py-1 text-left text-xs font-medium text-muted-foreground hover:text-fg"
				onClick={onBack}
				variant="plain"
			>
				<ChevronLeft size={13} /> {tab.name}
			</Button>
			<ViewSettings
				columns={LINE_COLUMNS}
				fields={fields}
				groups={viewGroups(items, def, { ix }, view)}
				kinds={["list"]}
				lines
				onLook={(patch) => editTab(tab, patch, lang)}
				tab={view}
			/>
		</div>
	);
}

/** Which open status options the tab folds below the list, as it folds the done ones. */
function TabAside({ tab, onBack }: { tab: InboxTab; onBack: () => void }) {
	const { t, lang } = useT();
	const ix = useIndex();
	const view = tab.parts[0]!.tab;
	const type = initFromWhere(view.where, ix)?.type;
	const options = (statusProp(type ? ix.types.get(type)?.schema : undefined)?.options ?? []).filter(
		(o) => o.group !== "done",
	);
	const aside = view.aside ?? [];
	return (
		<div className="w-60">
			<Button
				className="mb-1 flex w-full items-center gap-1 rounded-lg px-1.5 py-1 text-left text-xs font-medium text-muted-foreground hover:text-fg"
				onClick={onBack}
				variant="plain"
			>
				<ChevronLeft size={13} /> {tab.name}
			</Button>
			<p className="px-2.5 pb-1.5 text-xs text-muted-foreground">
				{options.length ? t("inbox.asideHint") : t("inbox.asideNone")}
			</p>
			{options.map((o) => {
				const on = aside.includes(o.id);
				return (
					<MenuItem
						icon={<StatusGlyph option={o} size={14} />}
						key={o.id}
						onClick={() =>
							editTab(tab, { aside: on ? aside.filter((x) => x !== o.id) : [...aside, o.id] }, lang)
						}
					>
						<span className="flex-1">{o.name}</span>
						{on && <Check size={14} />}
					</MenuItem>
				);
			})}
		</div>
	);
}

/** The tab's filter, a draft until "Save". */
function TabFilter({ tab, onClose }: { tab: InboxTab; onClose: () => void }) {
	return (
		<SpaceScope id={tab.parts[0]!.space}>
			<TabFilterDialog onClose={onClose} tab={tab} />
		</SpaceScope>
	);
}

function TabFilterDialog({ tab, onClose }: { tab: InboxTab; onClose: () => void }) {
	const { t, lang } = useT();
	const where = tab.parts[0]!.tab.where;
	// null: untouched; { where: undefined }: every condition removed, to save as such
	const [draft, setDraft] = useState<{ where?: Cond } | null>(null);
	return (
		<Dialog onClose={onClose} title={t("inbox.tabFilterTitle", { name: tab.name })} wide>
			<div className="space-y-3">
				<p className="text-xs text-muted-foreground">{t("inbox.tabFilterHint")}</p>
				<QueryEditor
					autoFocus
					def={{ where: draft ? draft.where : where }}
					onChange={(d) => setDraft({ where: d.where })}
				/>
				{draft && !sameValue(draft.where, where) && (
					<DraftBar
						className="sticky top-0 z-10 mb-3 rounded-xl bg-surface px-3 py-2"
						onDiscard={() => setDraft(null)}
						onSave={() => {
							editTab(tab, { where: draft.where }, lang);
							setDraft(null);
							notify(t("view.saved"));
						}}
					/>
				)}
			</div>
		</Dialog>
	);
}

/** A name not taken yet: "New view", else "New view 2" … */
function freeName(name: string, tabs: InboxTab[]) {
	const taken = (x: string) => tabs.some((tab) => tab.key === titleKey(x));
	let n = 1;
	let out = name;
	while (taken(out)) out = `${name} ${++n}`;
	return out;
}

/** A new tab in every workspace shown: one per type of those listed, or one with a filter of its own. */
function AddTab({ onAdded }: { onAdded: (key: string, custom: boolean) => void }) {
	const { t } = useT();
	const spaces = useAccounts().shown.map((s) => s.id);
	const listed = useInboxSpaces().spaces;
	const tabs = useInboxTabs();
	// the types of the workspaces listed, by name, each with its list name ("Tasks")
	const types = new Map<string, { type: TypeItem; name: string }>();
	for (const s of listed) {
		const ix = replica(s.id).repo.index();
		for (const type of ix.typesByName())
			if (!types.has(titleKey(type.schema.name)))
				types.set(titleKey(type.schema.name), { type, name: ix.typePlural(type.id) });
	}
	return (
		<Popover
			align="right"
			trigger={(p) => (
				<IconButton
					{...p}
					className="shrink-0"
					icon={Plus}
					iconSize={15}
					label={t("inbox.addTab")}
					size="sm"
					title={t("inbox.addTab")}
				/>
			)}
		>
			{(close) => (
				<div className="max-h-[min(24rem,60dvh)] w-60 overflow-y-auto">
					<p className="px-2.5 pb-1 pt-1.5 text-xs font-medium text-muted-foreground">
						{t("inbox.addTabOf")}
					</p>
					{[...types.values()].map(({ type, name }) => {
						return (
							<MenuItem
								icon={<TypeGlyph schema={type.schema} size={14} />}
								key={type.id}
								onClick={() => {
									close();
									const existing = tabs.find((x) => x.key === titleKey(name));
									if (existing?.listed.length) return onAdded(existing.key, false);
									const without = spaces.filter((s) => !existing?.parts.some((p) => p.space === s));
									const key = addTab(without, name, (ix) => {
										const id = ix.typeByName(type.schema.name);
										return id ? { type: id } : null;
									});
									if (key) onAdded(key, false);
								}}
							>
								{name}
							</MenuItem>
						);
					})}
					<div className="my-1 border-t border-line" />
					<MenuItem
						icon={<ListFilter size={14} />}
						onClick={() => {
							close();
							const key = addTab(spaces, freeName(t("inbox.newTabName"), tabs), () => undefined);
							if (key) onAdded(key, true);
						}}
					>
						{t("inbox.addCustomTab")}
					</MenuItem>
				</div>
			)}
		</Popover>
	);
}

/** The status a tick sets: the first done option; ticked again, the type's default unless that is done, else the first open one. */
function tickTarget(item: Item, ix: Index) {
	const schema = ix.schemaOf(item);
	const status = statusOf(item, schema);
	const prop = statusProp(schema);
	const doneOption = firstOfGroup(schema, "done");
	if (!status || !prop || !doneOption) return;
	const done = status.group === "done";
	const options = prop.options ?? [];
	const open =
		options.find((o) => o.id === defaultOption(prop) && o.group !== "done") ??
		options.find((o) => o.group !== "done");
	return { done, to: done ? open?.id : doneOption.id };
}

interface Section {
	key: string;
	heading?: string;
	entries: InboxEntry[];
}

/** The tab's groups across its workspaces: a group of the same name is one. */
function sections(parts: TabPart[], skip: Set<string>, t: ReturnType<typeof useT>["t"]): Section[] {
	const out: Section[] = [];
	for (const { space, view, items } of parts) {
		const repo = replica(space).repo;
		const ctx = { ix: repo.index() };
		const def = tabDef(undefined, view);
		const by = view.group;
		const hidden = new Set(view.hiddenGroups ?? []);
		const groups = orderGroups(
			groupItems(
				items.filter((i) => !skip.has(`${space}/${i.id}`)),
				by,
				ctx,
				pathBase(def, ctx),
			),
			view.groupOrder,
		);
		for (const g of groups) {
			if (hidden.has(groupId(g)) || !g.items.length) continue;
			const heading = !by
				? undefined
				: by === "path"
					? g.path?.length
						? pathLabel(g.path, repo)
						: t("group.thisLevel")
					: g.label ||
						(g.statusGroup
							? t(`group.${g.statusGroup}`)
							: t("group.without", { name: fieldLabel(by, t) }));
			const key = heading ?? "";
			let section = out.find((x) => x.key === key);
			if (!section) {
				section = { key, heading, entries: [] };
				out.push(section);
			}
			for (const item of g.items) section.entries.push({ key: `${space}/${item.id}`, space, item });
		}
	}
	return out;
}

/** Done entries shown before "Show all". */
const DONE_SHOWN = 5;
const foldSection = "mt-2 border-t border-line pt-1";
const fold =
	"flex w-full items-center gap-1.5 rounded-lg px-2 py-1.5 text-left text-[13px] text-muted-foreground hover:bg-hover hover:text-fg";

/** What the tab folds as set aside, by name ("Paused"); none named: "Set aside". */
function asideName(tab: InboxTab, t: ReturnType<typeof useT>["t"]) {
	const { space, tab: view } = tab.parts[0]!;
	const ix = replica(space).repo.index();
	const type = initFromWhere(view.where, ix)?.type;
	const options = statusProp(type ? ix.types.get(type)?.schema : undefined)?.options ?? [];
	const names = options.filter((o) => view.aside?.includes(o.id)).map((o) => o.name);
	return names.length ? names.join(", ") : t("inbox.aside");
}

/**
 * The tab's list: its open entries, then folded what it sets aside ("Paused") and what is done, the
 * last done first. `result`: its entries (tabEntries). `keys`: the panel hands its keys over while
 * the tab shows; true if taken.
 */
export function TabView({
	tab,
	result,
	keys,
}: {
	tab: InboxTab;
	result: TabResult;
	keys: React.RefObject<((e: KeyboardEvent) => boolean) | null>;
}) {
	const { t } = useT();
	const { parts, entries, aside, done, missing } = result;
	const [asideOpen, setAsideOpen] = useState(false);
	const [doneOpen, setDoneOpen] = useState(false);
	const [allDone, setAllDone] = useState(false);
	const [open, setOpen] = useState<string | null>(null);
	const [selected, setSelected] = useState<string | null>(null);
	// new ones stay on top while the panel is open, where they were typed in
	const [fresh, setFresh] = useState<string[]>([]);
	const byKey = new Map(entries.map((e) => [e.key, e]));
	const freshHere = fresh.flatMap((k) => byKey.get(k) ?? []);
	const groups = sections(parts, new Set(fresh), t);
	const live = (e: InboxEntry) => replica(e.space).repo.get(e.item.id) ?? e.item;
	const doneShown = !doneOpen ? [] : allDone ? done : done.slice(0, DONE_SHOWN);
	const all = [
		...freshHere,
		...groups.flatMap((g) => g.entries),
		...(asideOpen ? aside : []),
		...doneShown,
	];
	// the workspace of the entry acted on (the same id may be in two)
	const acting = useRef("");
	const act = useTriageActions(() => acting.current);
	const pick = usePickers(
		() => acting.current,
		(list, place) => act.place(list, place),
		(list, type) => act.giveType(list, type),
	);
	const actOn = (e: InboxEntry) => {
		acting.current = e.space;
		return live(e);
	};
	const init = newInit(tab);
	// grouped by place or by a column, the group's heading names it already
	const columnsOf = (space: string) => {
		const view = parts.find((p) => p.space === space)?.view;
		const cols = view?.columns ?? LINE_COLUMNS;
		const heading = view?.group === "path" ? PLACE : view?.group;
		return heading ? cols.filter((c) => c !== heading) : cols;
	};
	// a column naming an entry (a place, a project) is as wide in every line
	const wide = new Set(
		all.flatMap((e) => {
			const ix = replica(e.space).repo.index();
			const item = live(e);
			return columnsOf(e.space).filter((c) => fieldOf(item, c, ix)?.kind === "item");
		}),
	);
	const current = (k: string | null) => (k ? all.find((e) => e.key === k) : undefined);
	const tick = async (e: InboxEntry) => {
		const repo = replica(e.space).repo;
		const item = live(e);
		const target = tickTarget(item, repo.index());
		if (target?.to) await setStatus(item, target.to, repo);
	};
	const actions = {
		place: (e: InboxEntry) => pick.setPlacing([actOn(e)]),
		trash: (e: InboxEntry) => void act.trash([actOn(e)]),
	};
	keys.current = (ev) => {
		if (pick.placing || pick.typing) return false;
		const k = ev.key;
		const at = all.findIndex((e) => e.key === selected);
		const step = (d: 1 | -1) => {
			const next = all[at < 0 ? (d > 0 ? 0 : all.length - 1) : at + d];
			if (next) {
				setSelected(next.key);
				document.querySelector(`[data-row="${CSS.escape(next.key)}"]`)?.scrollIntoView({
					block: "nearest",
				});
			}
		};
		const e = current(selected);
		if (k === "Escape" && open) setOpen(null);
		else if (k === "ArrowDown" || k === "j") step(1);
		else if (k === "ArrowUp" || k === "k") step(-1);
		else if (!e) return false;
		else if (k === " ") void tick(e);
		else if (k === "Enter") setOpen(open === e.key ? null : e.key);
		else if (k === "e") actions.place(e);
		else if (k === "x" || k === "Delete") actions.trash(e);
		else return false;
		return true;
	};
	const row = (e: InboxEntry) => (
		<TabRow
			actions={actions}
			columns={columnsOf(e.space)}
			entry={e}
			key={e.key}
			onOpen={() => {
				setSelected(e.key);
				setOpen(open === e.key ? null : e.key);
			}}
			onTick={() => void tick(e)}
			open={open === e.key}
			selected={selected === e.key}
			wide={wide}
		/>
	);
	const folded = (
		label: string,
		icon: React.ReactNode,
		list: InboxEntry[],
		on: boolean,
		toggle: () => void,
		body: React.ReactNode,
	) =>
		list.length > 0 && (
			<section aria-label={label} className={foldSection}>
				<Button aria-expanded={on} className={fold} onClick={toggle} variant="plain">
					{on ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
					{icon} {label}
					<span className="tabular-nums">· {list.length}</span>
				</Button>
				{on && body}
			</section>
		);
	return (
		<section
			aria-label={tab.name}
			className="@container min-h-0 flex-1 overflow-y-auto px-2 pb-3 pt-2 sm:px-3"
		>
			{missing.length > 0 && (
				<p className="mx-1 mb-2 flex items-center gap-1.5 rounded-lg bg-surface-2 px-2.5 py-1.5 text-xs text-warn">
					<AlertTriangle size={13} /> {t("query.typeDeleted", { names: missing.join(", ") })}
				</p>
			)}
			{init && (
				<NewEntry
					onAdd={(text, keep) => {
						const k = newInTab(tab, text, keep);
						if (k) setFresh((list) => [k, ...list]);
						return !!k;
					}}
					tab={tab}
				/>
			)}
			<HeaderRow columns={columnsOf(tab.parts[0]!.space)} tab={tab} wide={wide} />
			{!entries.length ? (
				<p className="px-4 py-8 text-center text-[15px] text-muted-foreground">
					{t("inbox.tabEmpty")}
				</p>
			) : (
				<>
					{freshHere.length > 0 && <ul>{freshHere.map(row)}</ul>}
					{groups.map((g) => (
						<div className="mt-1" key={g.key}>
							{g.heading !== undefined && (
								<p className="truncate px-2 pb-1 pt-2 text-xs font-semibold text-muted-foreground">
									{g.heading} · {g.entries.length}
								</p>
							)}
							<ul>{g.entries.map(row)}</ul>
						</div>
					))}
				</>
			)}
			{folded(
				asideName(tab, t),
				<Pause size={14} />,
				aside,
				asideOpen,
				() => setAsideOpen((o) => !o),
				<ul>{aside.map(row)}</ul>,
			)}
			{folded(
				t("group.done"),
				<Check className="text-ok" size={14} />,
				done,
				doneOpen,
				() => setDoneOpen((o) => !o),
				<>
					<ul>{doneShown.map(row)}</ul>
					{done.length > DONE_SHOWN && (
						<Button
							aria-expanded={allDone}
							className={fold}
							onClick={() => setAllDone((o) => !o)}
							variant="plain"
						>
							{allDone ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
							{allDone ? t("review.sortedFewer") : t("review.sortedAll", { count: done.length })}
						</Button>
					)}
				</>,
			)}
			{pick.node}
		</section>
	);
}

/**
 * Above the list, over its columns: the status, the title, the columns the tab shows and the due
 * date. A click on one sorts by it, again the other way round, a third time no longer (the tab's
 * sort, kept in the workspace). Its arrow opens a menu with the same and, where the column has
 * options or names entries (a project), a filter by them, kept on this device. Narrow, the heads
 * wrap in a row of their own.
 */
function HeaderRow({
	tab,
	columns,
	wide,
}: {
	tab: InboxTab;
	columns: string[];
	wide: Set<string>;
}) {
	const { t, lang } = useT();
	const filter = useQuickFilters()[tab.key] ?? {};
	const { space, tab: view } = tab.parts[0]!;
	const ix = replica(space).repo.index();
	const sort = view.sort?.[0];
	const setSort = (key: string, desc: boolean | null) =>
		editTab(tab, { sort: desc === null ? undefined : [{ key, desc }] }, lang);
	const cycle = (key: string) => setSort(key, sort?.key !== key ? false : sort.desc ? null : true);
	const any = Object.values(filter).some((o) => o.length);
	const head = (key: string, label: string, width: string, iconOnly = false) => {
		const sorted = sort?.key === key ? sort : undefined;
		const on = filter[titleKey(key)] ?? [];
		const choices = columnChoices(view, key, ix);
		return (
			<div className={cn("group/head flex min-w-0 shrink-0 items-center", width)} key={key}>
				<Button
					aria-label={t("inbox.sortBy", { name: label })}
					className={cn(
						"flex min-w-0 items-center gap-1 rounded-md px-1 py-0.5 text-left text-xs font-medium hover:bg-hover hover:text-fg",
						sorted || on.length ? "text-fg" : "text-muted-foreground",
					)}
					onClick={() => cycle(key)}
					title={t("inbox.sortBy", { name: label })}
					variant="plain"
				>
					<span className={cn("truncate", iconOnly && "@[640px]:sr-only")}>{label}</span>
					{sorted &&
						(sorted.desc ? (
							<ArrowDown className="shrink-0" size={12} />
						) : (
							<ArrowUp className="shrink-0" size={12} />
						))}
				</Button>
				<Popover
					trigger={(p) => (
						<Button
							{...p}
							aria-label={t("inbox.columnMenu", { name: label })}
							className={cn(
								"flex shrink-0 items-center gap-0.5 rounded-md px-0.5 py-0.5 text-xs hover:bg-hover hover:text-fg",
								on.length
									? "text-fg"
									: "text-muted-foreground/60 group-hover/head:text-muted-foreground",
							)}
							title={t("inbox.columnMenu", { name: label })}
							variant="plain"
						>
							{on.length > 0 && <ListFilter size={12} />}
							{on.length > 1 && <span className="tabular-nums">{on.length}</span>}
							<ChevronDown size={12} />
						</Button>
					)}
				>
					{(close) => (
						<div className="max-h-[min(24rem,60dvh)] w-56 overflow-y-auto">
							<MenuItem
								icon={<ArrowUp size={14} />}
								onClick={() => {
									close();
									setSort(key, false);
								}}
							>
								{t("inbox.sortAsc")}
							</MenuItem>
							<MenuItem
								icon={<ArrowDown size={14} />}
								onClick={() => {
									close();
									setSort(key, true);
								}}
							>
								{t("inbox.sortDesc")}
							</MenuItem>
							{sorted && (
								<MenuItem
									icon={<X size={14} />}
									onClick={() => {
										close();
										setSort(key, null);
									}}
								>
									{t("inbox.sortOff")}
								</MenuItem>
							)}
							{choices.length > 0 && (
								<>
									<p className="mt-1 border-t border-line px-2.5 pb-1 pt-2 text-xs font-medium text-muted-foreground">
										{t("inbox.filterBy")}
									</p>
									{choices.map((c) => {
										const has = on.includes(titleKey(c));
										return (
											<MenuItem
												icon={has ? <Check size={14} /> : <span className="w-3.5" />}
												key={c}
												onClick={() =>
													setQuickFilter(tab.key, {
														...filter,
														[titleKey(key)]: has
															? on.filter((x) => x !== titleKey(c))
															: [...on, titleKey(c)],
													})
												}
											>
												{c}
											</MenuItem>
										);
									})}
									{on.length > 0 && (
										<MenuItem
											icon={<X size={14} />}
											onClick={() => setQuickFilter(tab.key, { ...filter, [titleKey(key)]: [] })}
										>
											{t("inbox.filterReset")}
										</MenuItem>
									)}
								</>
							)}
						</div>
					)}
				</Popover>
			</div>
		);
	};
	const label = (key: string) => fieldLabel(key, t);
	return (
		<div className="mb-0.5 flex flex-wrap items-center gap-x-2 gap-y-1 border-b border-line px-1 pb-1 @[640px]:flex-nowrap @[640px]:gap-1.5">
			{head("status", label("status"), "@[640px]:w-[25px] @[640px]:justify-center", true)}
			<div className="contents @[640px]:flex @[640px]:min-w-0 @[640px]:flex-1 @[640px]:items-center @[640px]:gap-3">
				{head("title", label("title"), "@[640px]:min-w-40 @[640px]:flex-1")}
				{columns.map((c) => head(c, label(c), wide.has(c) ? "@[640px]:w-40" : "@[640px]:w-28"))}
				{head("due", label("due"), "@[640px]:w-24")}
			</div>
			{any && (
				<Button
					className="ml-auto flex shrink-0 items-center gap-1 rounded-md px-1.5 py-0.5 text-xs text-muted-foreground hover:bg-hover hover:text-fg"
					onClick={() => setQuickFilter(tab.key, {})}
					variant="plain"
				>
					<X size={12} /> {t("inbox.filterReset")}
				</Button>
			)}
		</div>
	);
}

/**
 * Types a new entry into the tab: Enter adds it, the field stays for the next. A place the line
 * names ("Garten: …" or "@Garten") and a due date at its end show as chips before Enter. A click
 * on one, or Backspace at the start of the field, takes it back: its words stay in the title.
 */
function NewEntry({
	tab,
	onAdd,
}: {
	tab: InboxTab;
	onAdd: (text: string, keep: CaptureKeep) => boolean;
}) {
	const { t, lang } = useT();
	const [text, setText] = useState("");
	const [keep, setKeep] = useState<CaptureKeep>({});
	const got = text.trim() ? captureInTab(tab, text, keep) : undefined;
	const { place, due } = got?.captured ?? {};
	const placeItem = place && got && replica(got.space).repo.index().get(place.id);
	const drop = (what: "place" | "due") => {
		const token = got?.captured[what]?.token;
		if (token) setKeep((k) => ({ ...k, [what]: token }));
	};
	const chip =
		"tap-y inline-flex max-w-48 items-center gap-1 rounded-full bg-surface-2 py-0.5 pl-2 pr-1.5 text-xs font-medium text-fg hover:bg-hover";
	return (
		<form
			className="framed mx-1 mb-2 flex flex-wrap items-center gap-x-2 gap-y-1 rounded-xl border border-line px-3 py-2"
			onSubmit={(e) => {
				e.preventDefault();
				if (onAdd(text, keep)) {
					setText("");
					setKeep({});
				}
			}}
		>
			<Plus aria-hidden className="shrink-0 text-muted-foreground" size={16} />
			<Input
				aria-label={t("inbox.newIn", { name: tab.name })}
				className="min-w-0 flex-1 basis-56 text-[15px]"
				onChange={(e) => {
					setText(e.target.value);
					if (!e.target.value.trim()) setKeep({});
				}}
				onKeyDown={(e) => {
					const at = e.currentTarget;
					if (e.key !== "Backspace" || at.selectionStart !== 0 || at.selectionEnd !== 0) return;
					if (!due && !place) return;
					e.preventDefault();
					drop(due ? "due" : "place");
				}}
				placeholder={t("inbox.newIn", { name: tab.name })}
				value={text}
				variant="bare"
			/>
			{(placeItem || due) && (
				<span className="flex min-w-0 shrink-0 items-center gap-1">
					{placeItem && place && (
						<button
							aria-label={t("inbox.capture.dropPlace", { name: place.title })}
							className={chip}
							onClick={() => drop("place")}
							title={t("inbox.capture.dropPlace", { name: place.title })}
							type="button"
						>
							<ItemIcon item={placeItem} ix={replica(got!.space).repo.index()} size={12} />
							<span className="truncate">{titleOf(placeItem, t)}</span>
							<X aria-hidden className="shrink-0 text-muted-foreground" size={12} />
						</button>
					)}
					{due && (
						<button
							aria-label={t("inbox.capture.dropDue", { date: dueText(lang, due.date) })}
							className={chip}
							onClick={() => drop("due")}
							title={t("inbox.capture.dropDue", { date: dueText(lang, due.date) })}
							type="button"
						>
							<CalendarDays aria-hidden className="shrink-0 text-muted-foreground" size={12} />
							<span className="whitespace-nowrap">{dueText(lang, due.date)}</span>
							<X aria-hidden className="shrink-0 text-muted-foreground" size={12} />
						</button>
					)}
				</span>
			)}
		</form>
	);
}

/** "Fr., 11. Dez." */
const dueText = (lang: Lang, date: string) =>
	fmtDate(lang, date, { weekday: "short", day: "numeric", month: "short" });

type RowActions = Record<"place" | "trash", (e: InboxEntry) => void>;

/**
 * One line: the circle to tick it off (types with a done status), its title, the fields the tab
 * shows (where it is sorted to, unless the tab says otherwise) and when it is due. Wide, these stand in columns; narrow, below the title. Clicked, it opens below.
 */
function TabRow({
	entry,
	columns,
	wide,
	open,
	selected,
	actions,
	onOpen,
	onTick,
}: {
	entry: InboxEntry;
	columns: string[];
	wide: Set<string>;
	open: boolean;
	selected: boolean;
	actions: RowActions;
	onOpen: () => void;
	onTick: () => void;
}) {
	const { t } = useT();
	const repo = replica(entry.space).repo;
	const ix = repo.index();
	const item = repo.get(entry.item.id) ?? entry.item;
	const schema = ix.schemaOf(item);
	const status = statusOf(item, schema);
	const done = status?.group === "done";
	const title = titleOf(item, t);
	const due = dueOf(item, schema);
	const canTick = !!tickTarget(item, ix);
	const filled = (c: string) => {
		const v = fieldOf(item, c, ix)?.value;
		return v !== undefined && v !== null && v !== "" && !(Array.isArray(v) && !v.length);
	};
	// wide, the cells keep their columns while there is room, then give way before the title does
	const cell = "min-w-0 truncate";
	return (
		<li className="rounded-lg" data-row={entry.key}>
			{/* biome-ignore lint/a11y/noStaticElementInteractions lint/a11y/useKeyWithClickEvents: the click widens the title's button to the line; that button is the way for keys */}
			<div
				className={cn(
					"relative flex cursor-pointer items-start gap-1.5 rounded-lg px-1 hover:bg-hover",
					(selected || open) && "bg-selected",
					selected &&
						"before:absolute before:inset-y-2 before:left-0 before:w-[3px] before:rounded-r before:bg-inbox",
				)}
				onClick={(e) => {
					if (!(e.target as HTMLElement).closest("a, button, input")) onOpen();
				}}
			>
				{canTick && status ? (
					<Button
						aria-label={done ? t("inbox.reopen", { title }) : t("inbox.tick", { title })}
						className="tap mt-1 shrink-0 rounded-full p-1 hover:bg-surface"
						onClick={onTick}
						style={{ color: statusColor(status.option, done) }}
						variant="plain"
					>
						<StatusGlyph option={status.option} size={17} />
					</Button>
				) : (
					<span className="mt-1 shrink-0 p-1">
						<ItemIcon item={item} ix={ix} size={16} />
					</span>
				)}
				<div className="flex min-w-0 flex-1 flex-col gap-0.5 py-2 @[640px]:flex-row @[640px]:items-center @[640px]:gap-3">
					<Button
						aria-expanded={open}
						className={cn(
							"min-w-0 text-left text-[15px] @[640px]:min-w-40 @[640px]:flex-1 @[640px]:truncate",
							done && "text-muted-foreground line-through",
						)}
						onClick={onOpen}
						variant="plain"
					>
						{title}
					</Button>
					<span className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-0.5 text-[13px] text-muted-foreground @[640px]:flex-nowrap">
						{columns.map((c) => {
							const hit = fieldOf(item, c, ix);
							// an entry it names reads like the sidebar: its icon and title, no link
							const named = hit?.kind === "item" ? ix.get(String(hit.value)) : undefined;
							return (
								<span
									className={cn(
										cell,
										wide.has(c) ? "flex items-center gap-1 @[640px]:w-40" : "@[640px]:w-28",
										!filled(c) && "@max-[640px]:hidden",
									)}
									key={c}
								>
									{named ? (
										<>
											<ItemIcon item={named} ix={ix} size={13} />
											<span className="truncate">{titleOf(named, t)}</span>
										</>
									) : (
										filled(c) && <CellValue ctx={{ ix }} item={item} name={c} />
									)}
								</span>
							);
						})}
						<span className={cn(cell, "@[640px]:w-24", !due && "@max-[640px]:hidden")}>
							{due && <DueLabel done={done} due={due} />}
						</span>
					</span>
				</div>
			</div>
			{open && (
				<SpaceScope id={entry.space}>
					<RowDetail actions={actions} entry={entry} />
				</SpaceScope>
			)}
		</li>
	);
}

/** Opened in place: the title to change, the properties, and what to do with it. */
function RowDetail({ entry, actions }: { entry: InboxEntry; actions: RowActions }) {
	const { t } = useT();
	const repo = useRepo();
	const ix = repo.index();
	const item = repo.get(entry.item.id) ?? entry.item;
	const schema = ix.schemaOf(item);
	const action = (
		icon: React.ReactNode,
		label: string,
		onClick: () => void,
		opts: { disabled?: boolean; why?: string; danger?: boolean } = {},
	) => (
		<Button
			className={cn(
				"inline-flex h-8 items-center gap-1.5 rounded-lg border border-line bg-surface px-2.5 text-[13px] hover:bg-hover disabled:opacity-50",
				opts.danger && "text-danger",
			)}
			disabled={opts.disabled}
			onClick={onClick}
			title={opts.why}
			variant="plain"
		>
			{icon}
			{label}
		</Button>
	);
	return (
		<div className="mb-2 ml-1 mr-1 mt-0.5 space-y-3 rounded-xl border border-line bg-surface p-3 @[640px]:ml-9">
			{/* a field, so it reads as one: a long title scrolls in it */}
			<InlineText
				className="rounded-md border border-line bg-bg px-2 py-1 text-[15px]"
				label={t("inbox.titleLabel")}
				onCommit={(v) => v.trim() && repo.setTitle(item.id, v.trim())}
				value={item.title}
			/>
			{schema && <PropertyBlock item={item} schema={schema} />}
			<div className="flex flex-wrap items-center gap-1.5 border-t border-line pt-2.5">
				{action(<FolderInput size={14} />, t("review.placeAction"), () => actions.place(entry))}
				<a
					className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-line bg-surface px-2.5 text-[13px] hover:bg-hover"
					href={spaceHref(entry.space, itemPath(item.id))}
				>
					<Maximize2 size={14} /> {t("tray.openFull")}
				</a>
				<span className="flex-1" />
				{action(<Trash2 size={14} />, t("triage.delete"), () => actions.trash(entry), {
					danger: true,
				})}
			</div>
		</div>
	);
}
