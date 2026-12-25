import { sameValue } from "@orbis/core/equal";
import { MAIN_TAB, shortId, singleTab, type ViewTab } from "@orbis/core/model";
import { andWhere, type QueryDef, tabDef } from "@orbis/core/query";
import { readBlock } from "@orbis/core/query-blocks";
import { cmpKey } from "@orbis/core/sortkey";
import { filesAmong } from "@orbis/core/zip";
import { ArrowUpDown, EyeOff, Funnel, Heading, MoreHorizontal, Rows3, Trash2 } from "lucide-react";
import { useRef, useState } from "react";
import { useIndex } from "../hooks";
import { useT } from "../i18n";
import { cn } from "../lib/utils";
import { defaultColumns } from "./cells";
import { DownloadFilesItem } from "./DownloadFiles";
import { InlineText } from "./fields";
import { viewGroups } from "./groups";
import { DraftBar, IconButton, InCard, MenuItem, Popover } from "./primitives";
import { QueryEditor } from "./QueryEditor";
import { useQuery } from "./queries";
import { Results } from "./Results";
import { ViewSettings } from "./ViewSettings";
import { copyTab, newTab, type TabEdit, useTabChoice, ViewTabs } from "./ViewTabs";
import { useViewFields } from "./view-fields";

/** A block's views: its tabs, or its one look as the only tab. */
function blockTabs(def: QueryDef): ViewTab[] {
	if (def.tabs && def.tabs.length > 1) return def.tabs;
	return [
		{
			...(def.tabs?.[0] && ownLook(def.tabs[0])),
			...singleTab({ display: def.view, sort: def.sort, group: def.group, columns: def.columns }),
		},
	];
}

/** What a single view keeps in the block's one tab: all that the block itself has no field for. */
function ownLook({ id, pos, kind, where, sort, group, columns, ...look }: ViewTab) {
	return look;
}

/** The block's own look ("main") turns into a tab with an id of its own once there are several. */
function promoteMainTab(tabs: ViewTab[]): ViewTab[] {
	return tabs.map((x, i) => (i === 0 && x.id === MAIN_TAB ? { ...x, id: shortId("v") } : x));
}

/** The live results of a query block (its JSON: `src`), with its views and its tools. */
export function QueryBlockView({
	src,
	thisId,
	n = 0,
	onChange,
	onDelete,
	readOnly,
}: {
	src: string;
	thisId?: string;
	n?: number;
	onChange?: (def: QueryDef) => void;
	onDelete?: () => void;
	readOnly?: boolean;
}) {
	const ix = useIndex();
	const { t } = useT();
	const { def: stored } = readBlock(src, ix);
	// the tools beside the tabs open one popover at a time; a new block starts with its filter
	const [panel, setPanel] = useState<"filter" | "sort" | "group" | "more" | null>(
		!stored.where && !readOnly ? "filter" : null,
	);
	const [addingTitle, setAddingTitle] = useState(false);
	// the conditions are a draft until "Save" or until the filter closes: trying a filter
	// changes nothing. Title, view and "hide when empty" apply at once, like everywhere.
	type Draft = { scope: string; where: QueryDef["where"] } | null; // scope: "base" or a tab id
	const [draft, setDraftState] = useState<Draft>(null);
	// the latest draft at once: closing the filter commits typed text and saves in one go
	const draftRef = useRef<Draft>(null);
	const setDraft = (d: Draft) => {
		draftRef.current = d;
		setDraftState(d);
	};
	const tabs = blockTabs(stored);
	const [tab, pickTab] = useTabChoice(`block:${thisId}:${n}`, tabs);
	const baseWhere = draft?.scope === "base" ? draft.where : stored.where;
	const tabWhere = draft?.scope === tab.id ? draft.where : tab.where;
	const def: QueryDef = { ...stored, where: baseWhere };
	const differs = (d: Draft): d is NonNullable<Draft> => {
		if (!d) return false;
		const saved = d.scope === "base" ? stored : tabs.find((x) => x.id === d.scope);
		return !sameValue(d.where, saved?.where);
	};
	const dirty = differs(draft);
	/** Write the views: several as tabs, a single one as the block's own look (its filter joins the query). */
	const writeTabs = (next: ViewTab[], base: QueryDef = stored) => {
		const first = next[0]!;
		const { tabs: _, ...rest } = base;
		const one = next.length === 1;
		onChange?.({
			...rest,
			where: one ? andWhere(base.where, first.where) : base.where,
			view: first.kind,
			sort: first.sort,
			group: first.group,
			columns: first.columns,
			tabs: one
				? Object.values(ownLook(first)).some((v) => v !== undefined)
					? [{ ...first, where: undefined }]
					: undefined
				: next,
		});
	};
	const clean = (x: ViewTab) =>
		Object.fromEntries(
			Object.entries(x).filter(
				([, v]) => v !== undefined && v !== null && !(Array.isArray(v) && !v.length),
			),
		) as unknown as ViewTab;
	const patchTab = (id: string, patch: Partial<ViewTab>) =>
		writeTabs(tabs.map((x) => (x.id === id ? clean({ ...x, ...patch }) : x)));
	const save = () => {
		const d = draftRef.current;
		if (onChange && differs(d)) {
			if (d.scope === "base") onChange({ ...stored, where: d.where });
			else patchTab(d.scope, { where: d.where });
		}
		setDraft(null);
	};
	const tabEdit: TabEdit = {
		add: (kind) => {
			// the first time: the block's own look becomes the first tab
			const base = promoteMainTab(tabs);
			const tab = newTab(base, kind);
			writeTabs([...base, tab]);
			pickTab(tab.id);
		},
		rename: (id, name) => patchTab(id, { name: name || undefined }),
		duplicate: (id) => {
			const copy = copyTab(tabs, id, t);
			writeTabs(promoteMainTab(tabs.flatMap((x) => (x.id === id ? [x, copy] : x))));
			pickTab(copy.id);
		},
		remove: (id) => writeTabs(tabs.filter((x) => x.id !== id)),
		move: (id, pos) =>
			writeTabs(
				tabs.map((x) => (x.id === id ? { ...x, pos } : x)).sort((a, b) => cmpKey(a.pos, b.pos)),
			),
		settings: () => setPanel("more"),
	};
	// the block's query with the shown tab's filter and look
	const eff: QueryDef = { ...def, ...tabDef(baseWhere, { ...tab, where: tabWhere }) };
	const { items, ctx } = useQuery(eff, thisId);
	const fields = useViewFields(def.where, items);
	if (def.hideEmpty && !items.length && !panel) return <div className="h-0" />;
	const editable = !!onChange && !readOnly;
	/** Opening one tool closes the others; closing the filter keeps what was typed. */
	const openPanel = (next: typeof panel) => {
		if (panel === "filter" && next !== "filter") {
			// the text form commits on blur, which would come after the popover is gone
			const focused = document.activeElement;
			if (focused instanceof HTMLElement && focused.closest("[data-popover]")) focused.blur();
			save();
		}
		setPanel(next);
	};
	const settingsFor = (part: "sort" | "group" | "more") => (
		<ViewSettings
			columns={tab.kind === "table" ? defaultColumns(items, ctx) : undefined}
			fields={fields}
			groups={viewGroups(items, eff, ctx, tab)}
			onLook={(p) => patchTab(tab.id, p)}
			part={part}
			tab={{ ...tab, where: tabWhere }}
		/>
	);
	const hasMore =
		tab.kind === "table" ||
		tab.kind === "board" ||
		tab.kind === "calendar" ||
		tab.kind === "timeline";
	const tool = (
		key: "filter" | "sort" | "group",
		icon: typeof Funnel,
		label: string,
		active: boolean,
		body: () => React.ReactNode,
		wide?: boolean,
	) => (
		<Popover
			align="right"
			onOpenChange={(o) => openPanel(o ? key : null)}
			open={panel === key}
			trigger={(p) => (
				<IconButton
					{...p}
					className={cn(active && "text-fg")}
					icon={icon}
					iconSize={15}
					label={label}
					size="sm"
				/>
			)}
		>
			{() => (wide ? <div className="w-[min(26rem,85vw)] p-2 text-sm">{body()}</div> : body())}
		</Popover>
	);
	const toolbar = editable && (
		<div className="flex items-center gap-0.5">
			{tool(
				"filter",
				Funnel,
				t("block.filter"),
				!!stored.where,
				() => (
					<div className="space-y-3">
						<QueryEditor
							autoFocus={!stored.where}
							context
							def={{ where: baseWhere }}
							fields={fields}
							onChange={(d) =>
								!sameValue(d.where, baseWhere) && setDraft({ scope: "base", where: d.where })
							}
						/>
						{tabs.length > 1 && (
							<div>
								<p className="mb-1 text-xs text-muted-foreground">{t("block.filterTab")}</p>
								<QueryEditor
									def={{ where: tabWhere }}
									fields={fields}
									onChange={(d) =>
										!sameValue(d.where, tabWhere) && setDraft({ scope: tab.id, where: d.where })
									}
								/>
							</div>
						)}
						{dirty && <DraftBar onDiscard={() => setDraft(null)} onSave={save} />}
					</div>
				),
				true,
			)}
			{tab.kind !== "triage" &&
				tool("sort", ArrowUpDown, t("view.sort"), !!tab.sort?.length, () => settingsFor("sort"))}
			{tab.kind !== "triage" &&
				tab.kind !== "calendar" &&
				tool("group", Rows3, t("view.groupBy"), !!tab.group, () => settingsFor("group"))}
			<Popover
				align="right"
				onOpenChange={(o) => openPanel(o ? "more" : null)}
				open={panel === "more"}
				trigger={(p) => (
					<IconButton {...p} icon={MoreHorizontal} iconSize={15} label={t("more")} size="sm" />
				)}
			>
				{(close) => (
					<div className="min-w-56">
						{hasMore && <div className="mb-1 border-b border-line pb-1">{settingsFor("more")}</div>}
						{!def.title && (
							<MenuItem
								icon={<Heading size={14} />}
								onClick={() => {
									close();
									setAddingTitle(true);
								}}
							>
								{t("block.addTitle")}
							</MenuItem>
						)}
						<MenuItem
							active={!!def.hideEmpty}
							icon={<EyeOff size={14} />}
							onClick={() => onChange?.({ ...stored, hideEmpty: !def.hideEmpty || undefined })}
						>
							{t("block.hideEmpty")}
						</MenuItem>
						<DownloadFilesItem
							close={close}
							files={filesAmong(items)}
							icon
							title={def.title || (thisId && ix.get(thisId)?.title) || t("file.downloadAllName")}
						/>
						<MenuItem
							danger
							icon={<Trash2 size={14} />}
							onClick={() => {
								close();
								onDelete?.();
							}}
						>
							{t("block.delete")}
						</MenuItem>
					</div>
				)}
			</Popover>
		</div>
	);
	const setTitle = (v: string) => {
		setAddingTitle(false);
		const title = v.trim() || undefined;
		if (title !== def.title) onChange?.({ ...stored, title });
	};
	const showTitle = !!def.title || addingTitle;
	const title = (
		<>
			{editable ? (
				<InlineText
					autoFocus={addingTitle}
					className="w-auto min-w-0 max-w-full truncate text-[16px] font-semibold leading-[22px] [field-sizing:content]"
					label={t("block.heading")}
					onCommit={setTitle}
					placeholder={t("block.title")}
					value={def.title ?? ""}
				/>
			) : (
				<h2 className="min-w-0 truncate text-[16px] font-semibold leading-[22px] text-fg">
					{def.title}
				</h2>
			)}
			{!!items.length && (
				<span className="shrink-0 text-[13px] tabular-nums text-muted-foreground">
					{items.length}
				</span>
			)}
		</>
	);
	return (
		// a card of its own in the text: what it shows comes from elsewhere. Padding, not margin,
		// around it: CodeMirror leaves a block widget's margins out of its heights
		<div className="py-3" contentEditable={false}>
			<div className="relative rounded-xl border border-line bg-surface">
				<div className="px-4 pb-3 pt-1 max-sm:px-3">
					<InCard.Provider value>
						{/* the title shares the tabs' line and stays put while they scroll */}
						<div data-handle-anchor="">
							<ViewTabs
								active={tab.id}
								edit={editable ? tabEdit : undefined}
								left={showTitle && title}
								onPick={pickTab}
								right={toolbar}
								tabs={tabs}
							/>
						</div>
						{/* a new block shows nothing until it has a condition (not "everything") */}
						{!def.where ? (
							<p className="py-1 text-sm text-muted-foreground">{t("query.start")}</p>
						) : (
							<Results
								def={eff}
								empty={
									<p className="px-0 py-1 text-sm text-muted-foreground">
										{"inbox" in def.where ? t("inbox.emptyShort") : t("query.empty")}
									</p>
								}
								look={{
									key: `block:${thisId}:${n}:${tab.id}`,
									tab,
									onLook: editable ? (p) => patchTab(tab.id, p) : undefined,
								}}
								thisId={thisId}
							/>
						)}
					</InCard.Provider>
				</div>
			</div>
		</div>
	);
}
