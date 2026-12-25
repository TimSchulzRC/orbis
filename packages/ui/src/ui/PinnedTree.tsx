import type { Item } from "@orbis/core/model";
import { FILES, NOTES, sidebarGroups, sidebarRoots, treeGroupOf } from "@orbis/core/placement";
import { filesBelow } from "@orbis/core/zip";
import { ChevronDown, ChevronRight, Plus } from "lucide-react";
import { memo, useCallback, useEffect, useEffectEvent, useMemo, useRef, useState } from "react";
import { createAndOpen } from "../actions";
import { Input } from "../components/ui/input";
import {
	itemPath,
	spaceHref,
	useFiles,
	useIndexValue,
	useLocalStorage,
	useRepo,
	useRoute,
	useScopedRepo,
	useSpaceId,
} from "../hooks";
import { useT } from "../i18n";
import { cn } from "../lib/utils";
import { DeleteDialog, deleteOrAsk } from "./DeleteDialog";
import { DownloadFilesItem } from "./DownloadFiles";
import { ItemIcon } from "./item-look";
import { placeWithUndo } from "./PageParts";
import {
	Button,
	IconButton,
	MenuItem,
	MoreMenu,
	Popover,
	REVEAL,
	useContextMenu,
} from "./primitives";
import { carryText, dragged } from "./sidebar-drag";
import { ROW_BUTTON, ROW_LINK, rowClass, rowIconSize, rowIndent } from "./sidebar-row";
import { KEYS } from "./storage";
import { TypeChoice } from "./TypeChoice";
import { useTypeLabel } from "./TypeNav";
import { notify } from "./toasts";
import { useTreeDrag } from "./tree-drag";
import { useTreeLines } from "./tree-lines";

const NOTHING_OPEN: Record<string, boolean> = {};
const NO_WAY: string[] = [];

/** The path to the open page unfolds by itself; nothing closes by itself. `here`: the open workspace. */
export function PinnedTree({ touch, here }: { touch?: boolean; here: boolean }) {
	const repo = useRepo();
	const ix = repo.index();
	const { parts } = useRoute();
	const [open, setOpen] = useLocalStorage<Record<string, boolean>>(KEYS.sidebarTree, NOTHING_OPEN);
	const activeId = here && parts[0] === "i" ? parts[1] : undefined;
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
	const isOpen = useCallback((key: string, depth: number) => open[key] ?? depth === 0, [open]);
	const toggle = useCallback(
		(key: string, depth: number) => setOpen({ ...open, [key]: !isOpen(key, depth) }),
		[open, setOpen, isOpen],
	);
	// done entries stay out of the tree – except the open page and the way to it
	const way = useIndexValue((ix) => (activeId ? [...ix.ancestors(activeId), activeId] : NO_WAY));
	/** The entries of one list of the tree: the pinned, or those of one group below `parent`. */
	const listOf = (parent: string | null, group: string) =>
		parent === null
			? roots
			: (sidebarGroups(parent, ix, way).find((g) => g.key === group)?.items ?? []);

	const { area, drag, arranged, leaving } = useTreeDrag(listOf, (key, depth) => {
		if (!isOpen(key, depth)) toggle(key, depth);
	});
	const tree: Tree = useMemo(
		() => ({ isOpen, toggle, touch, drag, arranged, leaving }),
		[isOpen, toggle, touch, drag, arranged, leaving],
	);
	return (
		<div className="min-h-1" {...area}>
			{arranged(roots, null).map((root) => (
				<TreeNode
					depth={0}
					item={root}
					key={root.id}
					parent={null}
					tree={tree}
					way={way.includes(root.id) ? way : NO_WAY}
				/>
			))}
		</div>
	);
}

/**
 * A child that repeats its parent's title ("Relaunch Frankreich" or a file "Relaunch_Angebot.pdf"
 * below "Relaunch") shows only what it adds: "… Frankreich", "… Angebot.pdf". Anything else keeps
 * its title and is cut at the end (the full title is the tooltip) – never stumps like "… im Alltag".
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

/** The line of an open row, at `left`, along its entries; `last` where it ends. */
function Guide({ left, last }: { left: number; last?: boolean }) {
	return (
		useTreeLines() && (
			<span
				aria-hidden
				className="pointer-events-none absolute inset-y-0 w-px bg-line"
				data-tree-guide={last ? "end" : ""}
				style={{ left }}
			/>
		)
	);
}

/** What every row of the tree needs of it. */
interface Tree extends Omit<ReturnType<typeof useTreeDrag>, "area"> {
	isOpen: (key: string, depth: number) => boolean;
	toggle: (key: string, depth: number) => void;
	touch?: boolean;
}

/** Memoized: another page or a changed entry draws only the rows it concerns, of hundreds. */
const TreeNode = memo(function TreeNode({
	item,
	parent,
	depth,
	guide,
	last,
	tree,
	way,
}: {
	item: Item;
	parent: string | null;
	depth: number;
	/** Where the line of the row above runs, along this entry and its own; `last`: it ends here. */
	guide?: number;
	last?: boolean;
	tree: Tree;
	/** The way to the open page if this row lies on it, else empty. Its entries show even when done. */
	way: string[];
}) {
	const { touch, drag } = tree;
	const { t } = useT();
	const repo = useScopedRepo();
	const space = useSpaceId()!;
	const active = way.at(-1) === item.id;
	const key = `${parent ?? ""}>${item.id}`;
	const groups = useIndexValue((ix) => sidebarGroups(item.id, ix, way));
	const label = useIndexValue((ix) =>
		distinctLabel(item.title, parent ? ix.get(parent)?.title : undefined),
	);
	const held = drag?.id === item.id;
	const atSlot = held && drag.slot?.parent === parent;
	const atSource = held && !drag.link && drag.from === parent;
	// a dragged row is folded: one row changes places, not all that lies below it
	const isOpen = !atSlot && !atSource && tree.isOpen(key, depth);
	const [deleting, setDeleting] = useState(false);
	const menu = useContextMenu();
	// the open page goes back when it goes to the trash; anything else stays where it is
	const toTrash = () => {
		const title = item.title || t("untitled");
		if (deleteOrAsk(repo, item.id, () => setDeleting(true), active))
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
			onClick={() => tree.toggle(key, depth)}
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
		const open = tree.isOpen(fold, 0);
		return [
			{ heading: g.key, open, fold } as const,
			...(open ? tree.arranged(g.items, item.id, g.key).map((k) => ({ item: k })) : []),
		];
	});
	const line = indent + Math.floor(rowIconSize(touch) / 2);

	return (
		<div
			className={cn(guide !== undefined && "relative", held && parent === tree.leaving && "hidden")}
			data-tree-row={key}
		>
			{guide !== undefined && <Guide last={last} left={guide} />}
			{/* biome-ignore lint/a11y/noStaticElementInteractions: dragging and the right-click menu; the link and the "…" button carry the same for keys */}
			<div
				className={cn(
					rowClass(active, touch),
					drag?.inside === key && "ring-2 ring-marker",
					(atSlot || (atSource && !drag.slot)) && "opacity-40",
				)}
				data-tree-slide
				draggable={!touch}
				onContextMenu={touch ? undefined : menu.onContextMenu}
				onDragStart={(e) => {
					dragged.entry = { id: item.id, from: parent, space };
					carryText(e.dataTransfer, item.title);
					e.dataTransfer.effectAllowed = "copyMove";
				}}
				style={{ paddingLeft: indent }}
			>
				{touch || !fold ? icon : fold}
				{/* the row is dragged, not the link in it */}
				<a
					aria-current={active ? "page" : undefined}
					className={ROW_LINK}
					draggable={false}
					href={spaceHref(space, itemPath(item.id))}
					title={item.title}
				>
					{label || t("untitled")}
				</a>
				{touch && fold}
				{/* on a phone there is no hover: no invisible buttons to hit by accident */}
				{!touch && (
					<Popover
						trigger={(p) => (
							<IconButton
								{...p}
								className={cn(ROW_BUTTON, REVEAL.row, "aria-expanded:opacity-100")}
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
									if (!isOpen) tree.toggle(key, depth);
									createAndOpen({ parent: item.id, type: type ?? undefined }, repo, space);
								}}
							/>
						)}
					</Popover>
				)}
				{!touch && (
					<MoreMenu
						className={cn(ROW_BUTTON, REVEAL.row)}
						iconSize={14}
						menu={menu}
						size="xs"
						tabIndex={-1}
					>
						{(close) => <RowMenu close={close} item={item} toTrash={toTrash} />}
					</MoreMenu>
				)}
			</div>
			{deleting && <DeleteDialog item={item} leave={active} onClose={() => setDeleting(false)} />}
			{isOpen &&
				rows.map((r, i) => {
					const end = i === rows.length - 1;
					return "heading" in r ? (
						<TypeHeading
							depth={depth + 1}
							group={r.heading}
							guide={line}
							key={`#${r.heading}`}
							last={end}
							onToggle={() => tree.toggle(r.fold, 0)}
							open={r.open}
							parent={item.id}
							touch={touch}
						/>
					) : (
						<TreeNode
							depth={depth + 1}
							guide={line}
							item={r.item}
							key={r.item.id}
							last={end}
							parent={item.id}
							tree={tree}
							way={way.includes(r.item.id) ? way : NO_WAY}
						/>
					);
				})}
			{/* some room after an open row's entries, before the next row (after the last, the room of
			    the row above follows) */}
			{isOpen && rows.length > 0 && !last && <div className="h-4" data-tree-gap />}
		</div>
	);
});

function RowMenu({ item, close, toTrash }: { item: Item; close: () => void; toTrash: () => void }) {
	const { t } = useT();
	const repo = useRepo();
	return (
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
				files={filesBelow(item.id, repo.index())}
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
	);
}

/** The fold key of the entries of one type below `parent` (beside the keys of the rows, `parent>id`). */
const groupKey = (parent: string, group: string) => `${parent}>@${group}`;

/**
 * The name of a type (or "Files", "Notes") over its entries below a place, with a short curved
 * branch to it from the line of the row above. A click folds them; the chevron shows on hover, and
 * always while they are folded. The plus left of it adds an entry of the type at this place (for
 * "Files": picks files to add).
 */
function TypeHeading({
	group,
	parent,
	depth,
	guide,
	last,
	open,
	onToggle,
	touch,
}: {
	group: string;
	/** The item the entries lie below. */
	parent: string;
	depth: number;
	/** Where the line of the row above runs; `last`: it ends here. */
	guide: number;
	last: boolean;
	open: boolean;
	onToggle: () => void;
	touch?: boolean;
}) {
	const { t } = useT();
	const repo = useScopedRepo();
	const files = useFiles();
	const space = useSpaceId()!;
	const picker = useRef<HTMLInputElement>(null);
	const label = useTypeLabel(group);
	const name = useIndexValue((ix) => ix.typeName(group));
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
				<Guide last={last} left={guide} />
				{/* a short branch from the line, curving into the height of the name (without lines it
				    still holds the name's place) */}
				<span
					aria-hidden
					className={cn(
						"pointer-events-none h-1.5 shrink-0 -translate-y-1/2 rounded-bl-md border-b border-l border-line",
						!lines && "invisible",
					)}
					data-tree-branch
					style={{ marginLeft: guide - indent, width: indent - guide - 4 }}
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
				label={group === FILES ? t("files.add") : t("view.new", { name: name ?? t("kind.note") })}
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
