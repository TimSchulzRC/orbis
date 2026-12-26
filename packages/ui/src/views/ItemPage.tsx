// One page for every note. Types change the properties and which sections appear, never
// the layout.

import type { EditorView } from "@codemirror/view";
import type { Index } from "@orbis/core/graph";
import { type Item, isContentKind, META_TYPE, type PropDef } from "@orbis/core/model";
import { isInInbox } from "@orbis/core/placement";
import { pluralOf } from "@orbis/core/plural";
import { hasUpdates, isDone, numbersInBar, progressSpec } from "@orbis/core/traits";
import { movedItems } from "@orbis/core/transfer";
import { updateFeed } from "@orbis/core/updates";
import {
	AlertTriangle,
	ArrowRightLeft,
	Bot,
	Check,
	FilePlus,
	FolderInput,
	FolderMinus,
	type LucideIcon,
	Pin,
	PinOff,
	Trash2,
} from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useAccounts } from "../accounts";
import { createAndOpen, isBlank } from "../actions";
import { Tip } from "../components/ui/tooltip";
import { setParams, showTitle, useDocumentTitle, useIndex, useRepo, useRepoValue } from "../hooks";
import { getLang, titleOf, tr, useT } from "../i18n";
import { cn } from "../lib/utils";
import { moveTo } from "../move";
import { useShownToOthers } from "../peers";
import { AgentRulesDialog } from "../ui/AgentRules";
import { DeleteDialog, deleteOrAsk } from "../ui/DeleteDialog";
import { acceptFileDrops } from "../ui/editor/insertFiles";
import type { Topic } from "../ui/editor/passages";
import { INBOX_ICON, NOTE_ICON } from "../ui/icons";
import { TypeChip, TypeGlyph } from "../ui/item-look";
import { NoteEditor } from "../ui/NoteEditor";
import { AddRef, LinksMenu, LinksRow, pinnedRefs } from "../ui/PageLinks";
import { Crumbs, PageDates, PlaceDialog, placeWithUndo, TrashBanner } from "../ui/PageParts";
import { PropertyBlock } from "../ui/Properties";
import { NumberField } from "../ui/PropertyField";
import { Button, Dialog, MenuItem, MoreMenu, PagePlaceholder, Popover } from "../ui/primitives";
import { ProgressBand } from "../ui/progress";
import { Below } from "../ui/Sections";
import { TitleField } from "../ui/TitleField";
import { PagePanel } from "../ui/Updates";
import { FilePage } from "./FilePage";
import { TypePage } from "./TypePage";

export function ItemPage({ id, isNew }: { id: string; isNew: boolean }) {
	const scoped = useRepo();
	const synced = useRepoValue((repo) => repo.status.synced);
	const { t } = useT();
	useShownToOthers(id);
	const item = scoped.get(id);
	// the title after the id: at once when the page opens, while typing a moment later
	// (browsers limit how often an address may change)
	const hasPage = item && isContentKind(item.kind);
	const title = !hasPage
		? undefined
		: item.type === META_TYPE
			? scoped.index().typePlural(id)
			: item.title;
	const shown = useRef<string | undefined>(undefined);
	useLayoutEffect(() => {
		if (title === undefined) return;
		if (shown.current !== id) {
			shown.current = id;
			showTitle(title);
			return;
		}
		const wait = setTimeout(() => showTitle(title), 400);
		return () => clearTimeout(wait);
	}, [id, title]);
	if (item?.kind === "op") return <PagePlaceholder>{item.title}</PagePlaceholder>;
	if (!hasPage)
		return <PagePlaceholder>{synced ? t("item.missing") : t("item.loading")}</PagePlaceholder>;
	if (item.kind === "file") return <FilePage item={item} key={id} />;
	if (item.type === META_TYPE) return <TypePage item={item} key={id} />;
	return <InfoView isNew={isNew} item={item} key={id} />;
}

const openItems = new Set<string>();

type PageDialog = "place" | "move" | "delete" | "rules";

function InfoView({ item, isNew: created }: { item: Item; isNew: boolean }) {
	const repo = useRepo();
	// "?new=1" is for opening it once: gone from the address, so a reload or Back later does not take it as new
	const [isNew] = useState(created);
	useEffect(() => void setParams({ new: null }), []);
	const ix = useIndex();
	const { t } = useT();
	useDocumentTitle(titleOf(item, t));
	const schema = ix.schemaOf(item);
	const [view, setView] = useState<EditorView | null>(null);
	const [dialog, setDialog] = useState<PageDialog | null>(null);

	// An item created with "New …" and left empty is discarded, not left as "Untitled".
	useEffect(() => {
		if (!isNew) return;
		openItems.add(item.id);
		return () => {
			openItems.delete(item.id);
			setTimeout(() => {
				if (!openItems.has(item.id) && isBlank(repo, item.id)) repo.remove(item.id);
			}, 50);
		};
	}, [repo, item.id, isNew]);

	// a file dragged anywhere on the page goes into its text
	useEffect(() => {
		const area = view?.dom.closest("main");
		return view && area ? acceptFileDrops(view, area) : undefined;
	}, [view]);

	const closeDialog = () => setDialog(null);
	const cycle = ix.get(ix.cycleParentOf(item.id));
	const progress = progressSpec(schema) ? ix.progressOf(item) : undefined;
	const inBar = numbersInBar(item, schema, ix);

	// the top bar's place for the side panel's buttons, left of "…"
	const [panelSlot, setPanelSlot] = useState<HTMLElement | null>(null);
	const [topic, setTopic] = useState<Topic | null>(null);
	const updatable = hasUpdates(schema) && !item.deleted;
	// with an update the card follows the properties and needs no line above it
	const updateCard = updatable && updateFeed(ix, item.id).length > 0;

	return (
		<div className="page-read">
			{item.deleted && <TrashBanner onRestore={() => repo.restore(item.id)} />}
			{/* 1 · head: path, title, type and status, progress, properties */}
			<Crumbs
				item={item}
				onPlace={() => setDialog("place")}
				tools={
					<>
						<span className="contents" ref={setPanelSlot} />
						<PageMenu item={item} onAsk={setDialog} />
					</>
				}
			/>
			<div className="mt-6 flex items-start gap-4 max-md:mt-3">
				<div className="min-w-0 flex-1 rounded-lg" data-page-title>
					<TitleField autoFocus={isNew && !item.title} item={item} />
				</div>
			</div>
			<PageDates className="mt-1" item={item} />
			{cycle && (
				<p className="mt-1 flex items-center gap-1.5 text-xs text-warn">
					<AlertTriangle size={12} /> {t("item.cycle", { title: titleOf(cycle, t) })}
				</p>
			)}
			<div className="mt-3 border-t border-line" />
			{/* what the page is as badges, the links, its dates, its progress, then the properties with their names */}
			<PropertyBlock
				head={{
					first: <TypeSwitch item={item} />,
					// "+ Ref" next to "+ Tags" until refs are pinned; then the "+" follows their chips
					afterTags: !pinnedRefs(item, ix).length && <AddRef item={item} text />,
					end: (
						<>
							<LinksMenu item={item} />
							{!item.deleted && (
								<Tip label={t("rules.title")}>
									<Button
										aria-label={t("rules.title")}
										className={cn(
											"tap inline-flex items-center justify-center rounded-lg p-1.5 transition-colors hover:bg-hover hover:text-fg",
											item.rules.trim() ? "text-fg" : "text-muted-foreground",
										)}
										onClick={() => setDialog("rules")}
										variant="plain"
									>
										<Bot size={16} />
									</Button>
								</Tip>
							)}
						</>
					),
					links: <LinksRow item={item} />,
					noEndLine: updateCard,
					progress: progress && (
						<ProgressBand
							desc={progressText(item, ix, progress.done, progress.total)}
							done={progress.done}
							total={progress.total}
						>
							{inBar && <BarNumbers item={item} {...inBar} />}
						</ProgressBand>
					),
					inProgress: inBar && [inBar.value.id, inBar.total.id],
				}}
				item={item}
				schema={schema}
			/>
			{/* the newest update, and the side panel with all of them and the page's history */}
			<PagePanel bar={panelSlot} item={item} topic={topic} updates={updatable} />

			{/* 2 · text */}
			<div className="mt-6">
				<NoteEditor
					autoFocus={isNew && !!item.title}
					item={item}
					// room to start writing only while the text is empty and nothing else follows
					minHeight={item.body.trim() || ix.childrenOf(item.id).length ? "min-h-6" : "min-h-[30vh]"}
					onTalk={setTopic}
					onView={setView}
				/>
			</div>

			{/* a line between the text one writes and what the page adds below it;
          mt-7, not mt-6: the editor has 4px padding on top only, so the text sits in the middle */}
			<div className="mt-7 border-t border-line" />
			<div className="[&>:first-child]:mt-6">
				{/* 3 · below: everything under the page, the same for every type (the links are in the head) */}
				<Below item={item} />
			</div>

			{dialog === "place" && <PlaceDialog item={item} onClose={closeDialog} />}
			{dialog === "move" && <MoveDialog item={item} onClose={closeDialog} />}
			{dialog === "delete" && <DeleteDialog item={item} onClose={closeDialog} />}
			{dialog === "rules" && <AgentRulesDialog item={item} onClose={closeDialog} />}
		</div>
	);
}

/** The "…" of the page; `onAsk` opens the dialog an action needs. */
function PageMenu({ item, onAsk }: { item: Item; onAsk: (dialog: PageDialog) => void }) {
	const repo = useRepo();
	const ix = useIndex();
	const { t } = useT();
	const several = useAccounts().spaces.length > 1;
	const parent = ix.get(ix.parentOf(item.id));
	return (
		<MoreMenu>
			{(close) => {
				const action = (Icon: LucideIcon, label: string, run: () => void, danger = false) => (
					<MenuItem
						danger={danger}
						icon={<Icon size={14} />}
						onClick={() => {
							close();
							run();
						}}
					>
						{label}
					</MenuItem>
				);
				const pin = () => repo.pin(item.id, !item.pinned);
				return (
					<>
						{action(FolderInput, t(parent ? "place.change" : "place.place"), () => onAsk("place"))}
						{!item.deleted &&
							parent &&
							action(FolderMinus, t("place.removeFrom", { place: titleOf(parent, t) }), () =>
								placeWithUndo(repo, item, null),
							)}
						{item.pinned ? action(PinOff, t("item.unpin"), pin) : action(Pin, t("item.pin"), pin)}
						{/* the inbox is where one works: put an open entry there, or done with it there */}
						{!item.deleted &&
							!isDone(item, ix.schemaOf(item)) &&
							(isInInbox(item, ix)
								? action(Check, t("item.outOfInbox"), () => repo.setInbox(item.id, false))
								: action(INBOX_ICON, t("item.toInbox"), () => repo.setInbox(item.id, true)))}
						{action(FilePlus, t("item.newBelow"), () => createAndOpen({ parent: item.id }))}
						{several &&
							!item.deleted &&
							action(ArrowRightLeft, t("move.menu"), () => onAsk("move"))}
						{!item.deleted &&
							action(
								Trash2,
								t("item.delete"),
								() => deleteOrAsk(repo, item.id, () => onAsk("delete")),
								true,
							)}
					</>
				);
			}}
		</MoreMenu>
	);
}

/** "2 of 9 tasks done, all levels", or "Current page: 120 of 300" for a progress from numbers. */
function progressText(item: Item, ix: Index, done: number, total: number): string {
	const schema = ix.schemaOf(item);
	const spec = progressSpec(schema);
	if (spec?.value !== undefined) {
		const name = schema?.properties.find((p) => p.id === spec.value)?.name ?? "";
		return tr("progress.numbers", { done, total, name });
	}
	const of = spec?.of;
	const name = of ? (ix.typeName(of) ?? "") : "";
	return tr(of ? "progress.allLevelsOf" : "progress.allLevels", {
		done,
		total,
		name: name && pluralOf(name, getLang()),
	});
}

/** "Current page 120 of 300 Pages" next to the bar, both numbers to edit right there. */
function BarNumbers({ item, value, total }: { item: Item; value: PropDef; total: PropDef }) {
	const { t } = useT();
	const field = (prop: PropDef) => (
		<NumberField
			className="w-auto min-w-6 max-w-full rounded-md px-1 text-center text-[13px] text-fg [field-sizing:content] hover:bg-hover"
			item={item}
			prop={prop}
		/>
	);
	return (
		<span className="flex flex-wrap items-center gap-x-0.5">
			{value.name} {field(value)} {t("progress.of")} {field(total)} {total.name}
		</span>
	);
}

function TypeSwitch({ item }: { item: Item }) {
	const repo = useRepo();
	const ix = useIndex();
	const { t } = useT();
	const schema = ix.schemaOf(item);
	const inbox = isInInbox(item, ix);
	const types = ix.typesByName();
	const deletedType = item.type && !schema ? ix.all.get(item.type)?.schema?.name : undefined;
	return (
		<Popover
			trigger={(p) =>
				schema ? (
					<span {...p} className="inline-flex">
						<TypeChip onClick={p.onClick} schema={schema} />
					</span>
				) : (
					// no type: a plain line, not a chip – "Note" is no type
					<Button
						variant="plain"
						{...p}
						className={cn(
							"tap-y inline-flex items-center gap-1 rounded px-0.5 text-[13px] hover:underline",
							inbox ? "text-warn" : "text-muted-foreground",
						)}
						title={t("item.giveType")}
					>
						{inbox ? <INBOX_ICON size={12} /> : <NOTE_ICON size={12} />}
						{inbox ? t("kind.inbox") : t("kind.note")}
						{deletedType && (
							<span className="text-muted-foreground">
								· {t("type.deletedName", { name: deletedType })}
							</span>
						)}
					</Button>
				)
			}
		>
			{(close) => (
				<>
					<p className="px-2.5 pb-1 pt-1.5 text-xs text-muted-foreground">{t("item.giveType")}</p>
					<MenuItem
						active={!item.type}
						icon={<NOTE_ICON size={14} style={{ color: "var(--t-note)" }} />}
						onClick={() => {
							repo.setType(item.id, null);
							close();
						}}
					>
						{t("kind.note")}
					</MenuItem>
					{types.map((type) => (
						<MenuItem
							active={type.id === item.type}
							icon={<TypeGlyph schema={type.schema} size={14} />}
							key={type.id}
							onClick={() => {
								repo.setType(item.id, type.id);
								close();
							}}
						>
							{type.schema.name}
						</MenuItem>
					))}
				</>
			)}
		</Popover>
	);
}

/** "Move to another workspace": with what lies below it; here it goes to the trash. */
function MoveDialog({ item, onClose }: { item: Item; onClose: () => void }) {
	const repo = useRepo();
	const { t } = useT();
	const { spaces, active } = useAccounts();
	const count = movedItems(repo.index(), item.id).length - 1;
	return (
		<Dialog onClose={onClose} title={t("move.title", { title: titleOf(item, t) })}>
			<p className="text-sm text-muted-foreground">
				{count > 0 ? t("move.introBelow", { count }) : t("move.intro")}
			</p>
			<ul className="mt-3 space-y-1">
				{spaces
					.filter((s) => s.id !== active?.id)
					.map((s) => (
						<li key={s.id}>
							<Button
								className="tap-row flex w-full items-center gap-2 rounded-lg border border-line px-3 py-2 text-left text-sm hover:bg-hover"
								onClick={() => {
									onClose();
									void moveTo(item.id, active!.id, s.id);
								}}
								variant="plain"
							>
								<span className="min-w-0 flex-1 truncate font-medium">{s.name}</span>
							</Button>
						</li>
					))}
			</ul>
		</Dialog>
	);
}
