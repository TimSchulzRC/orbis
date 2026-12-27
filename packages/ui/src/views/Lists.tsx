import { sameValue } from "@orbis/core/equal";
import { FILE_TYPES, type FileType } from "@orbis/core/filetype";
import {
	type Item,
	type ItemInit,
	NOTES_TABS,
	SETTINGS_ID,
	setTab,
	setTabs,
	type ViewTab,
} from "@orbis/core/model";
import { NOTES } from "@orbis/core/placement";
import { type Cond, type QueryDef, tabDef } from "@orbis/core/query";
import { NOTES_WHERE, notesTabs, typeTabs } from "@orbis/core/setup";
import { ArrowUpDown, Plus, SlidersHorizontal, Upload } from "lucide-react";
import { useId, useState } from "react";
import { createAndOpen } from "../actions";
import { Input } from "../components/ui/input";
import { setParams, useDocumentTitle, useFiles, useRepo, useRoute, useSpaceId } from "../hooks";
import { useT } from "../i18n";
import { cn } from "../lib/utils";
import { defaultColumns } from "../ui/cells";
import { FilterMenu } from "../ui/FilterMenu";
import { notify } from "../ui/feedback";
import { viewGroups } from "../ui/groups";
import { NOTE_ICON } from "../ui/icons";
import { Button, DraftBar, Empty, IconButton, Popover } from "../ui/primitives";
import { useQuery } from "../ui/queries";
import { Results } from "../ui/Results";
import { StuckBelow } from "../ui/ScrollX";
import { SpaceEyebrow } from "../ui/Spaces";
import { ViewSettings } from "../ui/ViewSettings";
import { copyTab, newTab, type TabEdit, tabName, useTabChoice, ViewTabs } from "../ui/ViewTabs";
import { useViewFields } from "../ui/view-fields";

/** A toolbar button while its menu is open. */
const OPEN = "aria-expanded:bg-hover aria-expanded:text-fg";

type TabPatch = Parameters<typeof setTab>[2];

/** The entries of a type, in its views. */
export function TypeList({ type }: { type: Item }) {
	const repo = useRepo();
	const { lang } = useT();
	const tabs = typeTabs(type, lang);
	return (
		<EntryList
			base={{ type: type.id }}
			id={type.id}
			init={{ type: type.id }}
			name={type.schema!.name}
			tabs={tabs}
			// the first change keeps the default views: they are written along with it
			writeTab={(id, patch) =>
				repo.change(type.id, (d) => {
					if (!type.schema!.views) setTabs(d, tabs);
					setTab(d, id, patch);
				})
			}
		/>
	);
}

/** "Notes": what has no type and is not in the inbox, in views like a type's (kept in the settings). */
export function NotesPage() {
	const repo = useRepo();
	const { t, lang } = useT();
	const settings = repo.get(SETTINGS_ID);
	const tabs = notesTabs(settings, lang);
	useDocumentTitle(t("below.untyped"));
	return (
		<div className="page-wide">
			<SpaceEyebrow />
			<div className="mb-4 flex items-center gap-3">
				<NOTE_ICON className="shrink-0 text-muted-foreground" size={22} />
				<h1 className="page-title">{t("below.untyped")}</h1>
			</div>
			<EntryList
				base={NOTES_WHERE}
				id={NOTES}
				// made here it is a note at once, not one to sort first
				init={{ type: null, inbox: 0 }}
				name={t("kind.note")}
				tabs={tabs}
				writeTab={(id, patch) =>
					repo.change(SETTINGS_ID, (d) => {
						if (!settings?.settings?.notesViews) setTabs(d, tabs, NOTES_TABS);
						setTab(d, id, patch, NOTES_TABS);
					})
				}
			/>
		</div>
	);
}

/** How high the bar of an unsaved filter is, in pixels. */
const DRAFT_BAR = 52;

type Drafts = Record<string, QueryDef["where"]>;
const keptDrafts = new Map<string, Drafts>();

/** The filters of a list's views that are not saved yet: they stay until saved, discarded or the app reloads. */
function useFilterDrafts(listId: string) {
	const key = `${useSpaceId()} ${listId}`;
	const [drafts, setDrafts] = useState<Drafts>(() => keptDrafts.get(key) ?? {});
	const setDraft = (tab: string, draft: { where: QueryDef["where"] } | null) => {
		const { [tab]: _, ...others } = drafts;
		const next = draft ? { ...others, [tab]: draft.where } : others;
		keptDrafts.set(key, next);
		setDrafts(next);
	};
	return { drafts, setDraft };
}

/**
 * Entries in views shown as tabs. A view's look is saved at once; a filter is a draft until "Save".
 * `base`: what every view lists; `init`: what a new entry starts with; `id`: the list's key per device.
 */
function EntryList({
	id: listId,
	base,
	init,
	name,
	tabs,
	writeTab,
}: {
	id: string;
	base: Cond;
	init: ItemInit & { type: string | null };
	name: string;
	tabs: ViewTab[];
	writeTab: (id: string, patch: TabPatch) => void;
}) {
	const { t } = useT();
	const [tab, pickTab] = useTabChoice(listId, tabs, true);
	const { drafts, setDraft } = useFilterDrafts(listId);
	const tabWhere = tab.id in drafts ? drafts[tab.id] : tab.where;
	const def: QueryDef = tabDef(base, { ...tab, where: tabWhere });
	const dirty = !sameValue(tabWhere, tab.where);
	const saveLook = (patch: Partial<ViewTab>) => {
		const changed = Object.entries(patch).filter(
			([k, v]) => !sameValue(v, tab[k as keyof ViewTab]),
		);
		if (!changed.length) return;
		writeTab(tab.id, Object.fromEntries(changed.map(([k, v]) => [k, v ?? null])));
		if (patch.kind && patch.kind !== tab.kind)
			notify.undo(t("view.viewSet", { view: t(`view.${patch.kind}`) }), () =>
				writeTab(tab.id, { kind: tab.kind }),
			);
	};
	const addTab = ({ id, ...tab }: ViewTab) => {
		writeTab(id, tab);
		pickTab(id);
	};
	const tabEdit: TabEdit = {
		add: (kind) => addTab(newTab(tabs, kind)),
		rename: (id, name) => writeTab(id, { name: name || null }),
		duplicate: (id) => addTab(copyTab(tabs, id, t)),
		remove: (id) => {
			const { id: _, ...whole } = tabs.find((x) => x.id === id)!;
			writeTab(id, null);
			setDraft(id, null);
			notify.undo(t("view.removed", { name: tabName(whole, t) }), () => writeTab(id, whole));
		},
		move: (id, pos) => writeTab(id, { pos }),
		settings: () => setSettingsOpen(true),
	};
	const { items, ctx } = useQuery(def);
	const fields = useViewFields(base, items);
	const [settingsOpen, setSettingsOpen] = useState(false);
	const shownTab = { ...tab, where: tabWhere };
	const settings = (part?: "sort") => (
		<ViewSettings
			columns={tab.kind === "table" ? defaultColumns(items, ctx) : undefined}
			fields={fields}
			groups={viewGroups(items, def, ctx, tab)}
			onLook={saveLook}
			part={part}
			tab={shownTab}
		/>
	);
	const setTabFilter = (where: QueryDef["where"]) =>
		!sameValue(where, tabWhere) &&
		// back at what is saved: no draft, so the view follows what other devices save
		setDraft(tab.id, sameValue(where, tab.where) ? null : { where });
	const saveDraft = () => {
		writeTab(tab.id, { where: tabWhere ?? null });
		setDraft(tab.id, null);
		notify(t("view.saved"));
	};
	return (
		<>
			<ViewTabs
				active={tab.id}
				edit={tabEdit}
				onPick={pickTab}
				right={
					<>
						<FilterMenu base={base} fields={fields} onChange={setTabFilter} where={tabWhere} />
						{tab.kind !== "triage" && (
							<Popover
								align="right"
								trigger={(p) => (
									<IconButton
										{...p}
										className={cn(OPEN, tab.sort?.length && "text-fg")}
										icon={ArrowUpDown}
										label={t("view.sort")}
									/>
								)}
							>
								{() => settings("sort")}
							</Popover>
						)}
						<Popover
							align="right"
							onOpenChange={setSettingsOpen}
							open={settingsOpen}
							trigger={(p) => (
								<IconButton
									{...p}
									className={OPEN}
									icon={SlidersHorizontal}
									label={t("view.settings")}
								/>
							)}
						>
							{() => settings()}
						</Popover>
						<Button
							aria-label={t("view.new", { name })}
							onClick={() => createAndOpen(init)}
							variant="primary"
						>
							<Plus size={14} /> <span className="hidden sm:inline">{name}</span>
						</Button>
					</>
				}
				tabs={tabs}
			/>
			{dirty && (
				// as wide as a table, so no rows show beside the bar
				<div className="sticky top-0 z-10 -mx-2 mb-3 bg-bg px-2">
					<DraftBar
						className="flex-nowrap rounded-xl bg-surface px-3 py-2"
						onDiscard={() => setDraft(tab.id, null)}
						onSave={saveDraft}
						style={{ height: DRAFT_BAR }}
					/>
				</div>
			)}
			{!items.length && tabWhere ? (
				// empty because of the view's filter: say so, with the way out
				<Empty title={t("view.emptyFiltered")}>
					<Button onClick={() => setTabFilter(undefined)} variant="outline">
						{t("view.removeFilter")}
					</Button>
				</Empty>
			) : (
				// a table's column names stop below the bar
				<StuckBelow value={dirty ? DRAFT_BAR : 0}>
					<Results
						def={def}
						empty={<Empty title={t("query.empty")} />}
						look={{
							key: `${listId}:${tab.id}`,
							tab: shownTab,
							onLook: saveLook,
							add: { type: init.type, init },
						}}
					/>
				</StuckBelow>
			)}
		</>
	);
}

/** "?kind=image": the file type. */
const kindOf = (param: string | null) => FILE_TYPES.find((k) => k === param) ?? null;

export function FilesPage() {
	const uploadId = useId();
	const files = useFiles();
	const { t } = useT();
	const kind = kindOf(useRoute().query.get("kind"));
	const setKind = (k: FileType | null) => setParams({ kind: k });
	const all = useQuery({ where: { file: true } }).items;
	const kinds = FILE_TYPES.map((type) => ({
		type,
		count: all.filter((i) => i.file?.filetype === type).length,
	})).filter((x) => x.count > 0);
	const def: QueryDef = {
		where: kind ? { and: [{ file: true }, { filetype: kind }] } : { file: true },
		sort: [{ key: "created", desc: true }],
	};
	useDocumentTitle(t("nav.files"));
	return (
		<div className="page-wide">
			<SpaceEyebrow />
			<div className="mb-4 flex items-center gap-3">
				<h1 className="page-title">{t("nav.files")}</h1>
				<span className="flex-1 text-[15px] tabular-nums text-muted-foreground">{all.length}</span>
				<label
					className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-line bg-surface px-2.5 py-1.5 text-sm font-medium hover:bg-hover"
					htmlFor={uploadId}
				>
					<Upload size={14} /> <span className="hidden sm:inline">{t("files.add")}</span>
					<Input
						className="hidden"
						id={uploadId}
						multiple
						onChange={async (e) => {
							for (const f of [...(e.target.files ?? [])]) await files.add(f, f.name);
						}}
						type="file"
						variant="bare"
					/>
				</label>
			</div>
			{kinds.length > 1 && (
				<fieldset
					aria-label={t("files.filter")}
					className="-mx-4 mb-3 flex min-w-0 gap-1 overflow-x-auto px-4 text-sm [scrollbar-width:none] md:mx-0 md:px-0"
				>
					{[{ type: null, count: all.length }, ...kinds].map(({ type, count }) => (
						<Button
							aria-pressed={kind === type}
							className={cn(
								"shrink-0 whitespace-nowrap rounded-full border px-3 py-1",
								kind === type
									? "border-focus bg-surface text-fg"
									: "border-line text-muted-foreground hover:bg-hover hover:text-fg",
							)}
							key={type ?? "all"}
							onClick={() => setKind(type)}
							variant="plain"
						>
							{type ? t(`filetype.many.${type}`) : t("files.all")}{" "}
							<span className="tabular-nums text-muted-foreground">{count}</span>
						</Button>
					))}
				</fieldset>
			)}
			<Results
				def={def}
				display={kind === "image" ? "gallery" : "list"}
				empty={<Empty title={t("files.empty")} />}
			/>
		</div>
	);
}
