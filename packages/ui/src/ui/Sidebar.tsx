// Fold state is remembered per device. In the tree, dragging moves an entry. Over a row's upper or
// lower edge the dragged row goes before or after it at once, and the drop keeps what is shown; over
// its middle it goes into it. A link to an item dragged in from the page moves the item below a row,
// or pins it where it lies. Dropped into another workspace's block, an item moves there. Dragging a
// workspace's name moves its block among the others, also at once; the order is the account's, on
// every device (how the workspaces of several servers mix: this device's).

import { type Item, META_TYPE, SETTINGS_ID, setSchemaField, setSettings } from "@orbis/core/model";
import {
	FILES,
	isFixedRow,
	isTypePinned,
	NOTES,
	sidebarGroups,
	sidebarRoots,
	treeGroupOf,
	treeModeOf,
	typeRows,
} from "@orbis/core/placement";
import { keyAt, keyBetween, keysFor } from "@orbis/core/sortkey";
import { filesBelow } from "@orbis/core/zip";
import {
	ArrowDown,
	ArrowLeft,
	ArrowUp,
	ChevronDown,
	ChevronRight,
	EyeOff,
	History,
	House,
	Paperclip,
	Pencil,
	Pin,
	PinOff,
	Plus,
	Search,
	Settings,
	Trash2,
	Waypoints,
} from "lucide-react";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { moveSpace, placeOf, type Space, setShown, useAccounts } from "../accounts";
import { createAndOpen } from "../actions";
import { Input } from "../components/ui/input";
import { Tip } from "../components/ui/tooltip";
import {
	itemPath,
	leavePage,
	navigate,
	parseHash,
	spaceHref,
	useFiles,
	useLocalStorage,
	useRepo,
	useRoute,
	useSpaceId,
} from "../hooks";
import { useT } from "../i18n";
import { dropZone } from "../lib/drag";
import { shortcut } from "../lib/platform";
import { cn } from "../lib/utils";
import { moveTo } from "../move";
import { DeleteDialog, deleteOrAsk } from "../views/ItemPage";
import { DownloadFilesItem } from "./DownloadFiles";
import { NOTE_ICON, spaceIcon } from "./icons";
import { ItemIcon, TypeGlyph } from "./item-look";
import { left, useLiveOrder, useSlide } from "./live-order";
import { NewSpaceDialog } from "./NewSpace";
import { placeWithUndo } from "./PageParts";
import {
	Button,
	IconButton,
	Kbd,
	MenuItem,
	MoreMenu,
	Popover,
	REVEAL,
	useContextMenu,
} from "./primitives";
import { ResizeHandle } from "./ResizeHandle";
import { SpaceScope, SpaceSelector } from "./Spaces";
import { StatusButton } from "./StatusButton";
import { openSettings, openSpaceSettings } from "./settings-open";
import { KEYS } from "./storage";
import { TypeChoice } from "./TypeChoice";
import { pinType, TypeMenu } from "./TypeMenu";
import { notify } from "./toasts";
import { useTreeLines } from "./tree-lines";
import { editType, openNewType } from "./type-edit";

/**
 * What is being dragged in the sidebar: an item (from below `from`, null: pinned) or a row of
 * "Types" (`from` "types"), which only changes its place there, and from which workspace. `link`: an
 * item dragged in from the page, wherever it lies.
 */
let dragging: {
	id: string;
	from: string | null;
	space: string;
	link?: boolean;
} | null = null;
/**
 * Carries only the title as text. The URL the browser adds for a link is dropped, or the drag
 * would be taken as a link to open elsewhere (a new tab, a split view).
 */
const startDrag = (e: React.DragEvent, d: NonNullable<typeof dragging>, text: string) => {
	dragging = d;
	e.dataTransfer.clearData();
	e.dataTransfer.setData("text/plain", text);
};
/** The item a link leads to and the workspace it names: "#/w/<workspace>/i/<id>/<title>". */
function linkedItem(a: HTMLAnchorElement): { id: string; space?: string } | null {
	// also a full address of this app, as pasted into a text
	if (a.origin !== location.origin || a.pathname !== location.pathname) return null;
	const { space, rest } = parseHash(a.hash);
	const id = /^\/i\/([^/?]+)/.exec(rest)?.[1];
	return id ? { id: decodeURIComponent(id), space } : null;
}
/**
 * Whatever is dragged on the page and leads to one item (a link, or something dragged with one
 * link in it: a card, a chip) can be dropped into the tree of its workspace. A dragged link carries
 * only its text: with its URL the browser would take the drag as a link to open elsewhere.
 */
function useLinkDrags(space: string, here: boolean, on: boolean) {
	const repo = useRepo();
	useEffect(() => {
		if (!on) return;
		const start = (e: DragEvent) => {
			const el = e.target;
			if (!(el instanceof Element) || e.defaultPrevented || el.closest("[data-space-block]"))
				return;
			const link = el.closest<HTMLAnchorElement>("a[href]");
			const inside = link ? [link] : [...el.querySelectorAll<HTMLAnchorElement>("a[href]")];
			// links that lead elsewhere (a URL property on a card) do not count
			const found = inside.map(linkedItem).filter((f) => !!f);
			const to = found[0];
			if (!to || found.some((f) => f.id !== to.id || f.space !== to.space)) return;
			if (to.space ? to.space !== space : !here) return;
			const item = repo.get(to.id);
			if (!item || item.deleted || item.type === META_TYPE) return;
			dragging = { id: to.id, from: null, space, link: true };
			if (!link || !e.dataTransfer) return;
			e.dataTransfer.clearData();
			e.dataTransfer.setData("text/plain", link.textContent?.trim() || item.title);
		};
		const end = () => (dragging = null);
		document.addEventListener("dragstart", start);
		document.addEventListener("dragend", end);
		return () => {
			document.removeEventListener("dragstart", start);
			document.removeEventListener("dragend", end);
		};
	}, [repo, space, here, on]);
}
/** Calls `end` when any drag is over, wherever it was let go. */
function useDragEnd(end: () => void) {
	const onEnd = useEffectEvent(end);
	useEffect(() => {
		const ended = () => onEnd();
		addEventListener("dragend", ended);
		return () => removeEventListener("dragend", ended);
	}, []);
}
/** The workspace whose block is being dragged to another place among the blocks. */
let draggingSpace: string | null = null;
/** Width of the sidebar in px: by default, and how narrow dragging its edge can make it. */
export const SIDEBAR_WIDTH = { initial: 256, min: 200 };

/** Can it go into another workspace? Items can (a move), rows of "Types" not. */
const movable = (d: typeof dragging) => !!d && d.from !== "types" && !d.link;
/** Icons of tree rows: larger in the phone menu. */
const rowIconSize = (touch?: boolean) => (touch ? 17 : 15);
/** Where a tree row's icon starts: per level under the title of the row above (icon and gap). */
const rowIndent = (depth: number, touch?: boolean) => 4 + depth * (rowIconSize(touch) + 4);
/** `toggle`: the button that closes it, at the end of its top row. */
export function Sidebar({ onSearch, toggle }: { onSearch: () => void; toggle: React.ReactNode }) {
	const { t, lang } = useT();
	const route = useRoute();
	const { shown } = useAccounts();
	const [creating, setCreating] = useState(false);
	const [storedWidth, setStoredWidth] = useLocalStorage<number>(
		KEYS.sidebarWidth,
		SIDEBAR_WIDTH.initial,
	);
	// while dragging: only on screen, stored when let go
	const [liveWidth, setLiveWidth] = useState<number | null>(null);
	const width = liveWidth ?? Math.max(SIDEBAR_WIDTH.min, storedWidth);
	// held by its name, in the middle of its height
	const blocks = useLiveOrder<HTMLDivElement>("data-space-block", 14);
	// a drag let go outside the sidebar (or broken off) leaves the blocks where they were
	useDragEnd(blocks.reset);
	const ids = shown.map((s) => s.id);
	// a workspace's block dragged by its name: anywhere in the list. On "enter" too, here and in the
	// lists below: another row can slide under the pointer right before the drop, and the browser
	// drops only on what has taken the drag
	const overBlocks = (e: React.DragEvent) => {
		if (!draggingSpace) return;
		e.preventDefault();
		blocks.over(e.clientY, draggingSpace, ids);
	};
	const place = (s: Space) => blocks.order?.indexOf(s.id) ?? 0;
	const inOrder = [...shown].sort((a, b) => place(a) - place(b));
	const iconCls = (active: boolean) =>
		cn(
			"tap inline-flex size-8 shrink-0 items-center justify-center rounded-md",
			active ? "bg-hover text-fg" : "text-muted-foreground hover:bg-hover hover:text-fg",
		);
	const navCls = (active: boolean) =>
		cn(
			"flex items-center gap-2.5 rounded-md px-2.5 py-1.5 text-sm",
			active
				? "bg-hover font-medium text-fg"
				: "text-muted-foreground hover:bg-hover hover:text-fg",
		);

	return (
		<aside
			// gives way where the window has no room for its width (styles.css: data-column)
			className="relative flex flex-col border-r border-line bg-sidebar pt-safe"
			data-sidebar
			style={{ width, minWidth: SIDEBAR_WIDTH.min }}
		>
			<div className="titlebar titlebar-lights flex h-11 shrink-0 items-center gap-1 px-2">
				<SpaceSelector className="flex-1" onNew={() => setCreating(true)} />
				{toggle}
			</div>
			{/* search and home stay at the top; only the workspaces below scroll */}
			<nav aria-label={t("nav.main")} className="flex flex-col gap-px px-2 pb-1">
				<Button className={cn(navCls(false), "group/search")} onClick={onSearch} variant="plain">
					<Search size={16} /> <span className="flex-1 text-left">{t("nav.search")}</span>
					<span className="opacity-0 transition-opacity group-hover/search:opacity-100">
						<Kbd>{shortcut("K", lang)}</Kbd>
					</span>
				</Button>
				<a className={navCls(route.path === "/")} href="#/">
					<House size={16} /> {t("nav.home")}
				</a>
			</nav>
			{/* biome-ignore lint/a11y/noStaticElementInteractions: dropping a dragged workspace between the others; the workspace menu moves them by keyboard */}
			<div
				className="scroll-fade relative min-h-0 flex-1 overflow-y-auto pb-3 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
				onDragEnter={overBlocks}
				onDragLeave={(e) => left(e) && blocks.reset()}
				onDragOver={overBlocks}
				onDrop={(e) => {
					const id = draggingSpace;
					if (!id) return;
					e.preventDefault();
					draggingSpace = null;
					const order = blocks.over(e.clientY, id, ids);
					blocks.reset();
					const at = order.indexOf(id);
					if (at === ids.indexOf(id)) return;
					const next = order[at + 1];
					void moveSpace(id, next ?? order[at - 1]!, !!next).catch(() =>
						notify(t("account.offline")),
					);
				}}
				ref={blocks.area}
			>
				{inOrder.map((s) => (
					<SpaceScope id={s.id} key={s.id}>
						<SpaceTree space={s} />
					</SpaceScope>
				))}
				{creating && <NewSpaceDialog onClose={() => setCreating(false)} />}
			</div>
			{/* the line below the list, always there: strongest in the middle, running out to the sides.
          Outside the list, so that its fade leaves the line alone */}
			<div className="mx-2 h-px bg-faint opacity-55 [mask-image:linear-gradient(90deg,transparent,#000,transparent)]" />
			{/* below, as icons: the settings and the pages about all workspaces seen (activity, trash) –
          on those pages the way back instead; at the right how sync and version stand */}
			<div className="flex items-center gap-1 p-2">
				{route.parts[0] === "activity" || route.parts[0] === "trash" ? (
					<Button
						className={cn(navCls(false), "min-w-0 flex-1")}
						onClick={leavePage}
						variant="plain"
					>
						<ArrowLeft size={16} /> {t("nav.back")}
					</Button>
				) : (
					<>
						<Tip label={t("nav.settings")}>
							<Button
								aria-label={t("nav.settings")}
								className={iconCls(false)}
								onClick={openSettings}
								variant="plain"
							>
								<Settings size={17} />
							</Button>
						</Tip>
						<Tip label={t("nav.activity")}>
							<a aria-label={t("nav.activity")} className={iconCls(false)} href="#/activity">
								<History size={17} />
							</a>
						</Tip>
						<Tip label={t("nav.trash")}>
							<a aria-label={t("nav.trash")} className={iconCls(false)} href="#/trash">
								<Trash2 size={17} />
							</a>
						</Tip>
					</>
				)}
				<StatusButton className="ml-auto" />
			</div>
			<ResizeHandle
				label={t("nav.resize")}
				min={SIDEBAR_WIDTH.min}
				onDone={(w) => {
					setStoredWidth(w);
					setLiveWidth(null);
				}}
				onReset={() => setStoredWidth(SIDEBAR_WIDTH.initial)}
				onWidth={setLiveWidth}
				side="left"
				width={width}
			/>
		</aside>
	);
}

/** `touch` (phone menu): taller rows, no drag and drop, no hover buttons. */
export function SpaceTree({ space, touch }: { space: Space; touch?: boolean }) {
	const { t } = useT();
	const repo = useRepo();
	const { active, shown } = useAccounts();
	const here = active?.id === space.id;
	const [open, setOpen] = useLocalStorage<boolean>(KEYS.sidebarSpace(space.id), true);
	const [over, setOver] = useState(false);
	const menu = useContextMenu();
	useLinkDrags(space.id, here, !touch);
	const ix = repo.index();
	const roots = sidebarRoots(ix);
	const ready = !!repo.get(SETTINGS_ID);
	const Icon = spaceIcon(repo.get(SETTINGS_ID)?.settings?.icon);
	const chevron = (
		<ChevronRight
			className={cn("shrink-0 text-faint transition-transform", open && "rotate-90")}
			size={13}
		/>
	);
	const row = cn(
		"flex items-center gap-2 rounded-lg pr-2",
		touch ? "py-2 text-[15px]" : "py-1 text-sm",
	);
	// up and down among the blocks seen (the hidden ones keep their place in the order)
	const at = shown.findIndex((s) => s.id === space.id);
	const reorder = (to: string | undefined, before: boolean) =>
		to && moveSpace(space.id, to, before).catch(() => notify(t("account.offline")));
	const go = (path: string) => navigate(path, { space: space.id });
	return (
		<section aria-label={space.name} className="mt-4" data-space-block={space.id}>
			{/* biome-ignore lint/a11y/noStaticElementInteractions: pointer shortcuts (drag, right-click); the row's buttons and "…" menu serve the keyboard */}
			<div
				className={cn(
					"group/space flex h-7 items-center gap-0.5 rounded-lg",
					touch ? "px-3" : "mx-2 px-2",
					over && "bg-hover ring-1 ring-marker",
				)}
				draggable={!touch && shown.length > 1}
				onContextMenu={touch ? undefined : menu.onContextMenu}
				onDragEnd={() => (draggingSpace = null)}
				onDragLeave={() => setOver(false)}
				onDragOver={(e) => {
					if (!movable(dragging) || dragging!.space === space.id) return;
					e.preventDefault();
					setOver(true);
				}}
				onDragStart={(e) => {
					dragging = null;
					draggingSpace = space.id;
					e.dataTransfer.clearData();
					e.dataTransfer.setData("text/plain", space.name);
					e.dataTransfer.effectAllowed = "move";
				}}
				onDrop={(e) => {
					e.preventDefault();
					setOver(false);
					const dragged = dragging;
					dragging = null;
					if (movable(dragged) && dragged!.space !== space.id)
						void moveTo(dragged!.id, dragged!.space, space.id);
				}}
			>
				{/* late: it is not to pop up whenever the mouse crosses the sidebar, nor to stay over the row above */}
				<Tip delay={700} hoverable={false} label={placeOf(space, t)}>
					<Button
						aria-expanded={open}
						className="group/fold -ml-2 flex min-w-0 flex-1 items-center self-stretch pl-1 gap-1 text-[11px] font-semibold uppercase tracking-[0.05em] text-muted-foreground hover:text-fg"
						onClick={() => setOpen(!open)}
						variant="plain"
					>
						{/* with the mouse where a click folds, or by keys, the chevron takes its place; a phone has it at the end */}
						<span className="grid shrink-0 place-items-center" data-space-icon>
							<Icon
								className={cn(
									"[grid-area:1/1]",
									!touch && "group-hover/fold:invisible group-focus-visible/fold:invisible",
								)}
								size={14}
							/>
							{!touch && (
								<span className="invisible [grid-area:1/1] group-hover/fold:visible group-focus-visible/fold:visible">
									{chevron}
								</span>
							)}
						</span>
						<span className="min-w-0 truncate">{space.name}</span>
						{/* the divider between the workspaces runs on from the name */}
						<span className="ml-1 h-px min-w-4 flex-1 bg-line" data-space-divider />
						{touch && chevron}
					</Button>
				</Tip>
				{/* on hover, by keys (not after a click) or with the menu open the divider makes room for them;
				    on a phone always there */}
				<div
					className={
						touch
							? "contents"
							: "flex w-0 items-center gap-0.5 overflow-hidden group-has-[:focus-visible]/space:w-auto group-hover/space:w-auto has-[[aria-expanded=true]]:w-auto"
					}
				>
					{ready && (
						<IconButton
							className={touch ? "p-1.5" : undefined}
							icon={Plus}
							iconSize={14}
							label={t("nav.newPinned")}
							onClick={() =>
								createAndOpen(
									{ pinned: keyBetween(roots.at(-1)?.pinned ?? null, null) },
									repo,
									space.id,
								)
							}
							size="xs"
						/>
					)}
					<MoreMenu
						// into the page, not back over the sidebar
						align="left"
						className={touch ? "p-1.5" : undefined}
						iconSize={14}
						label={t("space.menu", { name: space.name })}
						menu={touch ? undefined : menu}
						size="xs"
					>
						{(close) => (
							<>
								<MenuItem
									icon={<Settings size={14} />}
									onClick={() => {
										close();
										openSpaceSettings(space.id);
									}}
								>
									{t("space.settings")}
								</MenuItem>
								<MenuItem
									icon={<Waypoints size={14} />}
									onClick={() => {
										close();
										go("/graph");
									}}
								>
									{t("nav.graph")}
								</MenuItem>
								{/* as unticking it in the selector above; the last one shown stays */}
								{shown.length > 1 && (
									<MenuItem
										icon={<EyeOff size={14} />}
										onClick={() => {
											close();
											setShown(shown.filter((s) => s.id !== space.id).map((s) => s.id));
										}}
									>
										{t("space.hide")}
									</MenuItem>
								)}
								{shown.length > 1 && (
									<>
										<div className="my-1 border-t border-line" />
										{at > 0 && (
											<MenuItem
												icon={<ArrowUp size={14} />}
												onClick={() => {
													close();
													reorder(shown[at - 1]?.id, true);
												}}
											>
												{t("space.moveUp")}
											</MenuItem>
										)}
										{at < shown.length - 1 && (
											<MenuItem
												icon={<ArrowDown size={14} />}
												onClick={() => {
													close();
													reorder(shown[at + 1]?.id, false);
												}}
											>
												{t("space.moveDown")}
											</MenuItem>
										)}
									</>
								)}
							</>
						)}
					</MoreMenu>
				</div>
			</div>
			{/* set up as soon as it is in step with the server */}
			{open && !ready && (
				<p className={cn(row, "pl-[30px] text-muted-foreground", !touch && "mx-2")}>
					{t("app.syncing")}
				</p>
			)}
			{open && ready && (
				<div className={cn("flex flex-col gap-2.5", !touch && "px-2")}>
					<TypeTiles divided={roots.length > 0} here={here} touch={touch} />
					<PinnedTree here={here} touch={touch} />
					<TypeNav here={here} touch={touch} />
				</div>
			)}
		</section>
	);
}

/** A drag as the tree shows it, before anything is dropped. */
interface TreeDrag {
	id: string;
	/** the place it comes from, as in `dragging` */
	from: string | null;
	link?: boolean;
	/**
	 * Where it stands now: below `parent` (null: at the top), before the entry `before` (null: last).
	 * null: it has not left its place.
	 */
	slot: { parent: string | null; before: string | null } | null;
	/** the key of the row it would go into */
	inside: string | null;
}

/** The path to the open page unfolds by itself; nothing closes by itself. `here`: the open workspace. */
function PinnedTree({ touch, here }: { touch?: boolean; here: boolean }) {
	const repo = useRepo();
	const space = useSpaceId()!;
	const ix = repo.index();
	const route = useRoute();
	const [open, setOpen] = useLocalStorage<Record<string, boolean>>(KEYS.sidebarTree, {});
	const activeId = here && route.parts[0] === "i" ? route.parts[1] : undefined;
	// unfolds when the open page changes, with the tree as it is then
	const unfold = useEffectEvent((activeId: string) => {
		const chain = [...ix.ancestors(activeId), activeId];
		const root = chain.findIndex((id) => !!ix.get(id)?.pinned);
		if (root < 0) return;
		const keys = chain
			.slice(root, -1)
			.map((id, i) => `${i === 0 ? "" : chain[root + i - 1]}>${id}`);
		// and the folded types on the way
		const folded = chain
			.slice(root + 1)
			.map((id, i) => groupKey(chain[root + i]!, treeGroupOf(ix.get(id)!, ix)))
			.filter((k) => open[k] === false);
		if (folded.length || keys.some((k) => !open[k]))
			setOpen({
				...open,
				...Object.fromEntries([...keys, ...folded].map((k) => [k, true])),
			});
	});
	useEffect(() => {
		if (activeId) unfold(activeId);
	}, [activeId]);
	const roots = sidebarRoots(ix);
	const isOpen = (key: string, depth: number) => open[key] ?? depth === 0;
	const toggle = (key: string, depth: number) => setOpen({ ...open, [key]: !isOpen(key, depth) });
	// done entries stay out of the tree – except the open page and the way to it
	const keep = activeId ? [...ix.ancestors(activeId), activeId] : [];
	/** The entries of one list of the tree: the pinned, or those of one group below `parent`. */
	const listOf = (parent: string | null, group: string) =>
		parent === null
			? roots
			: (sidebarGroups(parent, ix, keep).find((g) => g.key === group)?.items ?? []);

	const area = useRef<HTMLDivElement>(null);
	const slide = useSlide(area, "[data-tree-slide]");
	const [drag, setDrag] = useState<TreeDrag | null>(null);
	// what counts at the drop: the state can lag a render behind
	const now = useRef<TreeDrag | null>(null);
	const pointer = useRef("");
	const show = (next: TreeDrag | null) => {
		if (JSON.stringify(next) === JSON.stringify(now.current)) return;
		slide();
		now.current = next;
		setDrag(next);
	};
	/** Back to where the drag began; the row stays folded until it ends. */
	const back = () => {
		pointer.current = "";
		const d = dragging;
		show(
			d && !d.link && d.space === space && d.from !== "types"
				? { id: d.id, from: d.from, slot: null, inside: null }
				: null,
		);
	};
	useDragEnd(() => {
		dragging = null;
		back();
	});

	/** Is the pointer below all rows? Told from the layout: a sliding row leaves a hole behind. */
	const empty = (e: React.DragEvent) =>
		![...e.currentTarget.children].some((el) => {
			const box = el.getBoundingClientRect();
			return e.clientY >= box.top && e.clientY < box.bottom;
		});
	/** What the tree shows with the pointer here. Where nothing can go, the slot stays as it is. */
	const aim = (e: React.DragEvent, d: NonNullable<typeof dragging>): TreeDrag => {
		const other = d.space !== space;
		const base = { id: d.id, from: d.from, link: d.link };
		const stay: TreeDrag = { ...base, slot: now.current?.slot ?? null, inside: null };
		// the empty space of the tree: pinned at the end
		if (!other && empty(e)) return { ...base, slot: { parent: null, before: null }, inside: null };
		// the row at this height as they lie, not the one drawn there on its way to another place
		let hit: { key: string; y: number; height: number; room: boolean; gap: boolean } | undefined;
		for (const el of e.currentTarget.querySelectorAll<HTMLElement>("[data-tree-row]")) {
			const y = e.clientY - el.getBoundingClientRect().top;
			if (y < 0 || y >= el.offsetHeight) continue;
			const height = el.querySelector<HTMLElement>("[data-tree-slide]")!.offsetHeight;
			const last = el.lastElementChild as HTMLElement;
			const room = "treeGap" in last.dataset;
			const gap = room && y >= el.offsetHeight - last.offsetHeight;
			if (y < height || gap) hit = { key: el.dataset.treeRow!, y, height, room, gap };
		}
		if (!hit) return stay;
		const [above, id] = hit.key.split(">") as [string, string];
		const parent = above || null;
		const item = ix.get(id);
		if (!item || id === d.id) return stay;
		// from another workspace only into this item (a move)
		if (other && !movable(d)) return stay;
		// below a parent the entries stand by group: one of another group only goes inside
		const dragged = ix.get(d.id);
		const group = treeGroupOf(item, ix);
		const only = other || (parent !== null && !!dragged && treeGroupOf(dragged, ix) !== group);
		if (only && !other && item.kind !== "note") return stay;
		let zone = dropZone(hit.y, hit.height);
		if (hit.gap) {
			// the room below an open row's entries: after that row
			if (only) return stay;
			zone = "after";
		} else if (only) zone = "inside";
		// after an open row is below its entries, where it has room for that: here it goes into it
		else if (zone === "after" && hit.room) zone = "inside";
		// nothing goes below itself
		const into = zone === "inside" ? id : parent;
		if (!other && into && ix.wouldCycle(d.id, into)) return stay;
		if (zone === "inside") return { ...stay, inside: hit.key };
		const rest = listOf(parent, group).filter((s) => s.id !== d.id);
		const before =
			zone === "before" ? id : (rest[rest.findIndex((s) => s.id === id) + 1]?.id ?? null);
		return { ...base, slot: { parent, before }, inside: null };
	};
	const over = (e: React.DragEvent) => {
		const d = dragging;
		if (!d || d.from === "types") return;
		// the browser repeats this while the pointer rests: only its own way moves anything
		const y = e.clientY - e.currentTarget.getBoundingClientRect().top;
		const at = `${e.clientX} ${y}`;
		if (at !== pointer.current) {
			pointer.current = at;
			show(aim(e, d));
		}
		if (now.current?.slot || now.current?.inside || (movable(d) && empty(e))) e.preventDefault();
	};

	const placeBelow = (d: NonNullable<typeof dragging>, parent: string) => {
		// where a link's item lay is out of sight: the notice says what happened and takes it back
		if (d.link) return placeWithUndo(repo, ix.get(d.id)!, parent);
		repo.place(d.id, parent);
		if (d.from === null) repo.pin(d.id, false); // from the top: no longer pinned
	};
	const dropInto = (d: NonNullable<typeof dragging>, key: string) => {
		const [parent, id] = key.split(">") as [string, string];
		if (d.space !== space) return void moveTo(d.id, d.space, space, id);
		placeBelow(d, id);
		const depth = parent ? 1 : 0;
		if (!isOpen(key, depth)) toggle(key, depth);
	};
	const dropAt = (d: NonNullable<typeof dragging>, slot: NonNullable<TreeDrag["slot"]>) => {
		const { parent, before } = slot;
		const item = ix.get(d.id);
		if (!item) return;
		const siblings = listOf(parent, treeGroupOf(item, ix));
		const rest = siblings.filter((s) => s.id !== d.id);
		const found = rest.findIndex((s) => s.id === before);
		const at = found < 0 ? rest.length : found;
		// a link dragged in does not say where it came from: is the item below this parent already?
		const there = d.link && parent ? item.place?.parent === parent : d.from === parent;
		// let go where it was
		if (there && siblings[at]?.id === d.id) return;
		const sortOf = (x: Item) => (parent ? x.place?.sort : x.pinned) ?? "";
		// where two have the same key, all get fresh ones
		const { key: sort, all } = keyAt(rest.map(sortOf), at);
		if (parent && !there) placeBelow(d, parent);
		else if (!parent && d.from) repo.place(d.id, null);
		repo.setSort(d.id, parent, sort);
		all?.forEach((k, i) => {
			const s = i < at ? rest[i] : rest[i - 1];
			if (i !== at && s && sortOf(s) !== k) repo.setSort(s.id, parent, k);
		});
	};

	/** One list as the drag shows it: with the dragged entry at its slot. */
	const arranged = (items: Item[], parent: string | null, group?: string): Item[] => {
		const item = drag?.slot?.parent === parent && ix.get(drag.id);
		if (!item || item.deleted || (parent && treeGroupOf(item, ix) !== group)) return items;
		const rest = items.filter((i) => i.id !== item.id);
		const at = rest.findIndex((i) => i.id === drag.slot!.before);
		rest.splice(at < 0 ? rest.length : at, 0, item);
		return rest;
	};
	// the place it leaves for another list: hidden, not gone, since it carries the drag
	const leaving =
		drag?.slot && !drag.link && drag.slot.parent !== drag.from ? drag.from : undefined;
	const list = arranged(roots, null);
	const tree = { isOpen, toggle, activeId, keep, touch, drag, arranged, leaving };
	return (
		// biome-ignore lint/a11y/noStaticElementInteractions: drop target for dragging pages in the tree; pinning works from each page's menu
		<div
			className="min-h-1"
			onDragEnter={over}
			onDragLeave={(e) => left(e) && back()}
			onDragOver={over}
			onDragStart={() => {
				// folds the dragged row; not at once, or the browser breaks the drag off
				const d = dragging;
				setTimeout(() => d && dragging === d && !now.current && back());
			}}
			onDrop={(e) => {
				over(e);
				const d = dragging;
				const at = now.current;
				if (!d || d.from === "types") return;
				e.preventDefault();
				dragging = null;
				back();
				if (at?.inside) dropInto(d, at.inside);
				else if (d.space !== space) {
					if (movable(d) && empty(e)) void moveTo(d.id, d.space, space);
				} else if (at?.slot) dropAt(d, at.slot);
			}}
			ref={area}
		>
			{list.map((root) => (
				<TreeNode depth={0} item={root} key={root.id} parent={null} {...tree} />
			))}
		</div>
	);
}

/**
 * Puts the rows of "Types" (NOTES, types and FILES) in this order: every row gets a fresh key, written
 * only where it changed. The order of the types below each place in the tree follows.
 */
function orderTypeRows(repo: ReturnType<typeof useRepo>, order: string[]) {
	const ix = repo.index();
	const settings = ix.all.get(SETTINGS_ID)?.settings;
	keysFor(order.length).forEach((pos, i) => {
		const row = order[i]!;
		if (isFixedRow(row)) {
			if (settings?.[`${row}Pos`] !== pos)
				repo.change(SETTINGS_ID, (d) => setSettings(d, { [`${row}Pos`]: pos }));
		} else if (ix.get(row)?.schema?.pos !== pos)
			repo.change(row, (d) => setSchemaField(d, "pos", pos));
	});
}

/** Is the page of this type (or "Notes", "Files") open, in this workspace? */
function useTypeOpen(id: string, here: boolean) {
	const route = useRoute();
	if (!here) return false;
	return isFixedRow(id) ? route.parts[0] === id : route.parts[0] === "i" && route.parts[1] === id;
}
const typeHref = (space: string, id: string) =>
	spaceHref(space, isFixedRow(id) ? `/${id}` : itemPath(id));

function useTypeLabel(id: string) {
	const { t } = useT();
	const ix = useRepo().index();
	return id === FILES ? t("nav.files") : id === NOTES ? t("below.untyped") : ix.typePlural(id);
}

function TypeRowIcon({ id, size }: { id: string; size: number }) {
	const ix = useRepo().index();
	if (id === FILES) return <Paperclip className="shrink-0" size={size} />;
	if (id === NOTES) return <NOTE_ICON className="shrink-0" size={size} />;
	return <TypeGlyph schema={ix.get(id)?.schema} size={size} />;
}

/** The pinned types (and "Notes", "Files") as tiles above the notes, in the order of "Types"; `divided`: with a line below. */
function TypeTiles({ touch, here, divided }: { touch?: boolean; here: boolean; divided: boolean }) {
	const { t } = useT();
	const ix = useRepo().index();
	const ids = typeRows(ix).filter((id) => isTypePinned(id, ix));
	if (!ids.length) return null;
	return (
		<>
			<nav
				aria-label={t("types.pinned")}
				className="grid grid-cols-[repeat(auto-fit,minmax(3rem,1fr))] gap-1.5 pt-1"
			>
				{ids.map((id) => (
					<TypeTile here={here} id={id} key={id} touch={touch} />
				))}
			</nav>
			{/* dashed and fading out from the middle, unlike the line beside the workspace's name */}
			{divided && (
				<div className="h-px bg-[repeating-linear-gradient(90deg,var(--faint)_0_4px,transparent_4px_8px)] opacity-55 [mask-image:linear-gradient(90deg,transparent,#000,transparent)]" />
			)}
		</>
	);
}

/** Only the icon, the name as its tooltip. A right click opens the type's menu. */
function TypeTile({ id, touch, here }: { id: string; touch?: boolean; here: boolean }) {
	const space = useSpaceId()!;
	const menu = useContextMenu();
	const active = useTypeOpen(id, here);
	const label = useTypeLabel(id);
	return (
		// biome-ignore lint/a11y/noStaticElementInteractions: the right-click menu; the type's row in "Types" carries it for keys
		<div className="relative" onContextMenu={touch ? undefined : menu.onContextMenu}>
			<Tip label={label}>
				<a
					aria-current={active ? "page" : undefined}
					aria-label={label}
					className={cn(
						"grid place-items-center rounded-lg border",
						touch ? "h-11" : "h-9",
						active
							? "border-line bg-hover text-fg"
							: "border-line bg-surface text-muted-foreground hover:bg-hover hover:text-fg",
					)}
					draggable={false}
					href={typeHref(space, id)}
				>
					<TypeRowIcon id={id} size={17} />
				</a>
			</Tip>
			{!touch && (
				// only opened by the right click: its button takes no room and is not seen
				<span
					aria-hidden
					className="pointer-events-none absolute right-0 top-0 overflow-hidden opacity-0"
				>
					<TypeMenu id={id} menu={menu} size="xs" tabIndex={-1} />
				</span>
			)}
		</div>
	);
}

/** The notes without a type, every type of a workspace and the files, below its tree, in an order of their own (synced); a new type comes last. */
function TypeNav({ touch, here }: { touch?: boolean; here: boolean }) {
	const { t } = useT();
	const repo = useRepo();
	const space = useSpaceId()!;
	const ix = repo.index();
	const [open, setOpen] = useLocalStorage<boolean>(KEYS.sidebarTypes(space), false);
	const menu = useContextMenu();
	const ids = typeRows(ix);
	const live = useLiveOrder<HTMLElement>("data-type-row", 14);
	useDragEnd(() => {
		dragging = null;
		live.reset();
	});
	const pinned = ids.filter((id) => isTypePinned(id, ix));
	const pinAll = (on: boolean) => {
		for (const id of ids) if (isTypePinned(id, ix) !== on) pinType(repo, id, on);
	};
	const ours = () => dragging?.from === "types" && dragging.space === space;
	const over = (e: React.DragEvent) => {
		if (!ours()) return;
		e.preventDefault();
		live.over(e.clientY, dragging!.id, ids);
	};
	return (
		<div>
			{/* small capitals, no hover, starting where the rows start */}
			{/* biome-ignore lint/a11y/noStaticElementInteractions: right-click opens the menu that the "…" button beside it opens too */}
			<div
				className="group/types flex items-center pr-1"
				onContextMenu={touch ? undefined : menu.onContextMenu}
			>
				<Button
					aria-expanded={open}
					className={cn(
						"flex min-w-0 flex-1 items-center gap-1 pl-1 font-semibold uppercase tracking-[0.06em] text-muted-foreground hover:text-fg",
						touch ? "py-1.5 text-[11px]" : "py-1 text-[10px]",
					)}
					onClick={() => setOpen(!open)}
					variant="plain"
				>
					<ChevronRight
						className={cn("shrink-0 text-faint transition-transform", open && "rotate-90")}
						// as wide as the icons of the rows, so the names stand below each other
						size={rowIconSize(touch)}
					/>
					{t("nav.types")}
				</Button>
				<IconButton
					className={
						touch
							? "p-1.5"
							: "opacity-0 focus:opacity-100 group-hover/types:opacity-100 pointer-coarse:opacity-100"
					}
					icon={Plus}
					iconSize={14}
					label={t("types.new")}
					onClick={() => openNewType(space)}
					size="xs"
				/>
				<MoreMenu
					align="left"
					className={
						touch
							? "p-1.5"
							: "opacity-0 focus:opacity-100 group-hover/types:opacity-100 pointer-coarse:opacity-100"
					}
					iconSize={14}
					label={t("types.menu")}
					menu={touch ? undefined : menu}
					size="xs"
				>
					{(close) => (
						<>
							{pinned.length < ids.length && (
								<MenuItem
									icon={<Pin size={14} />}
									onClick={() => {
										close();
										pinAll(true);
									}}
								>
									{t("types.pinAll")}
								</MenuItem>
							)}
							{pinned.length > 0 && (
								<MenuItem
									icon={<PinOff size={14} />}
									onClick={() => {
										close();
										pinAll(false);
									}}
								>
									{t("types.unpinAll")}
								</MenuItem>
							)}
						</>
					)}
				</MoreMenu>
			</div>
			{open && (
				<nav
					aria-label={t("nav.types")}
					className="flex flex-col"
					onDragEnter={over}
					onDragLeave={(e) => left(e) && live.reset()}
					onDragOver={over}
					onDrop={(e) => {
						if (!ours()) return;
						e.preventDefault();
						const order = live.over(e.clientY, dragging!.id, ids);
						dragging = null;
						live.reset();
						if (order.join() !== ids.join()) orderTypeRows(repo, order);
					}}
					ref={live.area}
				>
					{(live.order ?? ids).map((id) => (
						<div data-type-row={id} key={id}>
							<TypeRow
								dragged={!!live.order && dragging?.id === id}
								here={here}
								id={id}
								touch={touch}
							/>
						</div>
					))}
				</nav>
			)}
		</div>
	);
}

/**
 * A type, "Notes" or "Files": looks like the rows of the tree. The pencil opens "Edit type" in one click, "…" or a right click the menu. A type hidden in the tree says so with an icon. The link
 * covers the whole row (::after), only the buttons lie above it.
 */
function TypeRow({
	id,
	touch,
	here,
	dragged,
}: {
	id: string;
	touch?: boolean;
	here: boolean;
	dragged: boolean;
}) {
	const { t } = useT();
	const ix = useRepo().index();
	const space = useSpaceId()!;
	const menu = useContextMenu();
	const label = useTypeLabel(id);
	const active = useTypeOpen(id, here);
	return (
		// biome-ignore lint/a11y/noStaticElementInteractions: dragging and the right-click menu; the "…" button carries the menu for keys
		<div
			className={cn(
				"group/row relative flex items-center gap-1 rounded-lg pr-1",
				touch ? "py-2 text-[15px]" : "py-1 text-sm",
				active
					? "bg-hover font-medium text-fg"
					: "text-muted-foreground hover:bg-hover hover:text-fg",
				dragged && "opacity-40",
			)}
			draggable={!touch}
			onContextMenu={touch ? undefined : menu.onContextMenu}
			onDragStart={(e) => startDrag(e, { id, from: "types", space }, label)}
			style={{ paddingLeft: rowIndent(0, touch) }}
		>
			<TypeRowIcon id={id} size={rowIconSize(touch)} />
			<a
				aria-current={active ? "page" : undefined}
				className="min-w-0 flex-1 truncate after:absolute after:inset-0 after:rounded-lg"
				draggable={false}
				href={typeHref(space, id)}
			>
				{label}
			</a>
			{treeModeOf(id, ix) === "hide" && (
				<span
					className="pointer-events-none shrink-0 text-muted-foreground"
					title={t("tree.hidden")}
				>
					<EyeOff aria-label={t("tree.hidden")} size={13} />
				</span>
			)}
			{!touch && !isFixedRow(id) && (
				<IconButton
					className={cn("relative z-10 hover:bg-surface-2", REVEAL.row)}
					icon={Pencil}
					iconSize={14}
					label={t("type.edit")}
					onClick={() => editType(id, space)}
					size="xs"
					tabIndex={-1}
				/>
			)}
			{!touch && (
				<TypeMenu
					className={cn("relative z-10 hover:bg-surface-2", REVEAL.row)}
					iconSize={14}
					id={id}
					menu={menu}
					size="xs"
					tabIndex={-1}
				/>
			)}
		</div>
	);
}

/**
 * A child that repeats its parent's title ("Relaunch Frankreich" or a file "Relaunch_Angebot.pdf"
 * below "Relaunch") shows only what it adds: "… Frankreich", "… Angebot.pdf". Anything else keeps its title and is cut at the end (the
 * full title is the tooltip) – never stumps like "… im Alltag".
 */
function distinctLabel(title: string, parentTitle?: string): string {
	const prefix = parentTitle?.trim();
	if (!prefix || title.length <= prefix.length) return title;
	if (title.slice(0, prefix.length).toLowerCase() !== prefix.toLowerCase()) return title;
	const rest = title.slice(prefix.length);
	if (!/^[\s:·–_-]/.test(rest)) return title; // "RelaunchX" is no repetition
	const words = rest.replace(/^[\s:·–_-]+/, "");
	return words.replace(/[^\p{L}\p{N}]/gu, "").length >= 2 ? `… ${words}` : title;
}

function TreeNode({
	item,
	parent,
	depth,
	isOpen: opened,
	toggle,
	activeId,
	keep,
	touch,
	guide,
	drag,
	arranged,
	leaving,
}: {
	item: Item;
	parent: string | null;
	depth: number;
	/** the line of the open row above, at `left`, along this entry and its own; `last` where it ends */
	guide?: { left: number; last: boolean };
	isOpen: (k: string, depth: number) => boolean;
	toggle: (k: string, depth: number) => void;
	activeId?: string;
	keep: string[];
	touch?: boolean;
	drag: TreeDrag | null;
	arranged: (items: Item[], parent: string, group: string) => Item[];
	/** the list the dragged entry leaves for another one */
	leaving: string | null | undefined;
}) {
	const { t } = useT();
	const repo = useRepo();
	const space = useSpaceId()!;
	const ix = repo.index();
	const key = `${parent ?? ""}>${item.id}`;
	const groups = sidebarGroups(item.id, ix, keep);
	const held = drag?.id === item.id;
	const atSlot = held && drag.slot?.parent === parent;
	const atSource = held && !drag.link && drag.from === parent;
	// a dragged row is folded: one row changes places, not all that lies below it
	const isOpen = !atSlot && !atSource && opened(key, depth);
	const [deleting, setDeleting] = useState(false);
	const menu = useContextMenu();
	const lines = useTreeLines();
	// the open page goes back when it goes to the trash; anything else stays where it is
	const toTrash = () => {
		const title = item.title || t("untitled");
		if (deleteOrAsk(repo, item.id, () => setDeleting(true), activeId === item.id))
			notify.undo(t("item.trashed", { title }), () => repo.restore(item.id));
	};

	const indent = rowIndent(depth, touch);
	const icon = <ItemIcon item={item} size={rowIconSize(touch)} />;
	const fold = groups.length > 0 && (
		<Button
			aria-expanded={isOpen}
			aria-label={isOpen ? t("tree.collapse") : t("tree.expand")}
			className={cn(
				"relative z-10 grid shrink-0 place-items-center rounded text-muted-foreground hover:bg-surface-2",
				// on a phone at the end of the row; else in place of the icon, shown while the mouse is on the row
				touch ? "tap -my-1.5 size-8" : "-m-0.5 p-0.5",
			)}
			onClick={() => toggle(key, depth)}
			tabIndex={-1}
			variant="plain"
		>
			{!touch && <span className="[grid-area:1/1] group-hover/row:invisible">{icon}</span>}
			<span className={cn("[grid-area:1/1]", !touch && "invisible group-hover/row:visible")}>
				{isOpen ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
			</span>
		</Button>
	);
	// below the row each type (and the notes without one) under its heading, which folds its entries
	const rows = groups.flatMap((g) => {
		const fold = groupKey(item.id, g.key);
		const open = opened(fold, 0);
		return [
			{ heading: g.key, open, fold } as const,
			...(open ? arranged(g.items, item.id, g.key).map((k) => ({ item: k })) : []),
		];
	});
	const below = { left: indent + Math.floor(rowIconSize(touch) / 2) };

	return (
		<div
			className={cn(guide && "relative", held && parent === leaving && "hidden")}
			data-tree-row={key}
		>
			{guide && lines && (
				<span
					aria-hidden
					className="pointer-events-none absolute inset-y-0 w-px bg-line"
					data-tree-guide={guide.last ? "end" : ""}
					style={{ left: guide.left }}
				/>
			)}
			{/* biome-ignore lint/a11y/noStaticElementInteractions: dragging and the right-click menu; the link and the "…" button carry the same for keys */}
			<div
				className={cn(
					"group/row relative flex items-center gap-1 rounded-lg pr-1",
					touch ? "py-2 text-[15px]" : "py-1 text-sm",
					activeId === item.id
						? "bg-hover font-medium text-fg"
						: "text-muted-foreground hover:bg-hover hover:text-fg",
					drag?.inside === key && "ring-2 ring-marker",
					(atSlot || (atSource && !drag.slot)) && "opacity-40",
				)}
				data-tree-slide
				draggable={!touch}
				onContextMenu={touch ? undefined : menu.onContextMenu}
				onDragStart={(e) => {
					startDrag(e, { id: item.id, from: parent, space }, item.title);
					e.dataTransfer.effectAllowed = "copyMove";
				}}
				style={{ paddingLeft: indent }}
			>
				{touch || !fold ? icon : fold}
				{/* the row is dragged, not the link in it; the link covers the whole row (::after), only
            the buttons lie above it */}
				<a
					aria-current={activeId === item.id ? "page" : undefined}
					className="min-w-0 flex-1 truncate after:absolute after:inset-0 after:rounded-lg"
					draggable={false}
					href={spaceHref(space, itemPath(item.id))}
					title={item.title}
				>
					{distinctLabel(item.title, parent ? ix.get(parent)?.title : undefined) || t("untitled")}
				</a>
				{touch && fold}
				{/* on a phone there is no hover: no invisible buttons to hit by accident */}
				{!touch && (
					<Popover
						trigger={(p) => (
							<IconButton
								{...p}
								className={cn(
									"relative z-10 hover:bg-surface-2 aria-expanded:opacity-100",
									REVEAL.row,
								)}
								icon={Plus}
								iconSize={13}
								label={t("tree.newBelow")}
								size="xs"
								tabIndex={-1}
							/>
						)}
					>
						{(close) => (
							<TypeChoice
								onPick={(type) => {
									close();
									if (!isOpen) toggle(key, depth);
									createAndOpen({ parent: item.id, type: type ?? undefined }, repo, space);
								}}
							/>
						)}
					</Popover>
				)}
				{!touch && (
					<MoreMenu
						className={cn("relative z-10 hover:bg-surface-2", REVEAL.row)}
						iconSize={14}
						menu={menu}
						size="xs"
						tabIndex={-1}
					>
						{(close) => (
							<>
								<MenuItem
									onClick={() => {
										close();
										repo.pin(item.id, !item.pinned);
									}}
								>
									{item.pinned ? t("item.unpin") : t("item.pin")}
								</MenuItem>
								<DownloadFilesItem
									close={close}
									files={filesBelow(item.id, ix)}
									title={item.title || t("untitled")}
								/>
								<MenuItem
									danger
									onClick={() => {
										close();
										toTrash();
									}}
								>
									{t("item.delete")}
								</MenuItem>
							</>
						)}
					</MoreMenu>
				)}
			</div>
			{deleting && (
				<DeleteDialog item={item} leave={activeId === item.id} onClose={() => setDeleting(false)} />
			)}
			{isOpen &&
				rows.map((r, i) => {
					const at = { ...below, last: i === rows.length - 1 };
					return "heading" in r ? (
						<TypeHeading
							depth={depth + 1}
							group={r.heading}
							guide={at}
							key={`#${r.heading}`}
							onToggle={() => toggle(r.fold, 0)}
							open={r.open}
							parent={item.id}
							touch={touch}
						/>
					) : (
						<TreeNode
							activeId={activeId}
							arranged={arranged}
							depth={depth + 1}
							drag={drag}
							guide={at}
							isOpen={opened}
							item={r.item}
							keep={keep}
							key={r.item.id}
							leaving={leaving}
							parent={item.id}
							toggle={toggle}
							touch={touch}
						/>
					);
				})}
			{/* some room after an open row's entries, before the next row (after the last, the room of
			    the row above follows) */}
			{isOpen && rows.length > 0 && !guide?.last && <div className="h-4" data-tree-gap />}
		</div>
	);
}

/** The fold key of the entries of one type below `parent` (beside the keys of the rows, `parent>id`). */
const groupKey = (parent: string, group: string) => `${parent}>@${group}`;

/**
 * The name of a type (or "Files", "Notes") over its entries below a place, in small capitals like
 * a workspace's name, with some room above, and a short curved branch to it from the line of the row above. A click folds them; the chevron shows on hover, and
 * always while they are folded. The plus left of it adds an entry of the type at this place (for
 * "Files": picks files to add).
 */
function TypeHeading({
	group,
	parent,
	depth,
	guide,
	open,
	onToggle,
	touch,
}: {
	group: string;
	/** the item the entries lie below */
	parent: string;
	depth: number;
	/** where the line of the row above runs past it, and whether it ends here */
	guide: { left: number; last: boolean };
	open: boolean;
	onToggle: () => void;
	touch?: boolean;
}) {
	const { t } = useT();
	const repo = useRepo();
	const files = useFiles();
	const space = useSpaceId()!;
	const picker = useRef<HTMLInputElement>(null);
	const label = useTypeLabel(group);
	const indent = rowIndent(depth, touch);
	const lines = useTreeLines();
	return (
		<div className="group/head relative" data-tree-heading data-tree-slide>
			<Button
				aria-expanded={open}
				className="flex w-full items-center gap-1 pb-0.5 pr-1.5 pt-3 text-left text-[10px] font-semibold uppercase tracking-[0.06em] text-faint hover:text-muted-foreground"
				onClick={onToggle}
				// where the icons of the rows start
				style={{ paddingLeft: indent }}
				tabIndex={-1}
				variant="plain"
			>
				{lines && (
					<span
						aria-hidden
						className="pointer-events-none absolute inset-y-0 w-px bg-line"
						data-tree-guide={guide.last ? "end" : ""}
						style={{ left: guide.left }}
					/>
				)}
				{/* a short branch from the line, curving into the height of the name (without lines it
				    still holds the name's place) */}
				<span
					aria-hidden
					className={cn(
						"pointer-events-none h-1.5 shrink-0 -translate-y-1/2 rounded-bl-md border-b border-l border-line",
						!lines && "invisible",
					)}
					data-tree-branch
					style={{ marginLeft: guide.left - indent, width: indent - guide.left - 4 }}
				/>
				<span className="min-w-0 flex-1 truncate">{label}</span>
				{/* the margin is the place of the plus */}
				<span className={cn("shrink-0", touch ? "ml-8" : "ml-5", open && REVEAL.head)}>
					{open ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
				</span>
			</Button>
			{/* beside the fold button, not in it: a button holds no other */}
			<IconButton
				className={cn(
					"absolute",
					touch ? "bottom-0 right-8" : ["bottom-[1.5px] right-5", REVEAL.head],
				)}
				icon={Plus}
				iconSize={touch ? 14 : 12}
				label={
					group === FILES
						? t("files.add")
						: t("view.new", { name: repo.index().typeName(group) ?? t("kind.note") })
				}
				onClick={() => {
					if (group === FILES) return picker.current?.click();
					if (!open) onToggle();
					createAndOpen({ parent, type: group === NOTES ? undefined : group }, repo, space);
				}}
				size="xs"
				tabIndex={-1}
			/>
			{group === FILES && (
				<Input
					className="hidden"
					multiple
					onChange={async (e) => {
						const picked = [...(e.target.files ?? [])];
						// the same file can be picked again
						e.target.value = "";
						if (picked.length && !open) onToggle();
						for (const f of picked) {
							const { id } = await files.add(f, f.name, { parent });
							// a file the workspace already has is not added again: it moves here
							const item = repo.get(id);
							if (item && item.place?.parent !== parent) placeWithUndo(repo, item, parent);
						}
					}}
					ref={picker}
					type="file"
					variant="bare"
				/>
			)}
		</div>
	);
}
