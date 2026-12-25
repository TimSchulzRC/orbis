import { SETTINGS_ID, setSchemaField, setSettings } from "@orbis/core/model";
import {
	FILES,
	isFixedRow,
	isTypePinned,
	NOTES,
	treeModeOf,
	typeRows,
} from "@orbis/core/placement";
import { keysFor } from "@orbis/core/sortkey";
import type { Repo } from "@orbis/sync";
import { ChevronRight, EyeOff, Paperclip, Pencil, Pin, PinOff, Plus } from "lucide-react";
import { Tip } from "../components/ui/tooltip";
import {
	itemPath,
	spaceHref,
	useIndexValue,
	useLocalStorage,
	useRouteIs,
	useScopedRepo,
	useSpaceId,
} from "../hooks";
import { useT } from "../i18n";
import { left } from "../lib/drag";
import { cn } from "../lib/utils";
import { NOTE_ICON } from "./icons";
import { TypeGlyph } from "./item-look";
import { useLiveOrder } from "./live-order";
import { Button, IconButton, MenuItem, MoreMenu, REVEAL, useContextMenu } from "./primitives";
import { carryText, dragged, useDragEnd } from "./sidebar-drag";
import { ROW_BUTTON, ROW_LINK, rowClass, rowIconSize, rowIndent } from "./sidebar-row";
import { KEYS } from "./storage";
import { pinType, TypeMenu } from "./TypeMenu";
import { editType, openNewType } from "./type-edit";

/**
 * Puts the rows of "Types" (NOTES, types and FILES) in this order: every row gets a fresh key, written
 * only where it changed. The order of the types below each place in the tree follows.
 */
function orderTypeRows(repo: Repo, order: string[]) {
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
	return useRouteIs(
		({ parts }) => here && (isFixedRow(id) ? parts[0] === id : parts[0] === "i" && parts[1] === id),
	);
}
const typeHref = (space: string, id: string) =>
	spaceHref(space, isFixedRow(id) ? `/${id}` : itemPath(id));

/** The name of a type's row or heading; also for "Notes" and "Files". */
export function useTypeLabel(id: string) {
	const { t } = useT();
	const plural = useIndexValue((ix) => ix.typePlural(id));
	return id === FILES ? t("nav.files") : id === NOTES ? t("below.untyped") : plural;
}

function TypeRowIcon({ id, size }: { id: string; size: number }) {
	const schema = useIndexValue((ix) => ix.get(id)?.schema);
	if (id === FILES) return <Paperclip className="shrink-0" size={size} />;
	if (id === NOTES) return <NOTE_ICON className="shrink-0" size={size} />;
	return <TypeGlyph schema={schema} size={size} />;
}

/**
 * The pinned types (and "Notes", "Files") as tiles above the notes, in the order of "Types".
 * `divided`: with a line below.
 */
export function TypeTiles({
	touch,
	here,
	divided,
}: {
	touch?: boolean;
	here: boolean;
	divided: boolean;
}) {
	const { t } = useT();
	const ids = useIndexValue((ix) => typeRows(ix).filter((id) => isTypePinned(id, ix)));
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

/**
 * "Types", below the tree: the notes without a type, every type of the workspace and the files, in
 * an order of their own (synced). A new type comes last.
 */
export function TypeNav({ touch, here }: { touch?: boolean; here: boolean }) {
	const { t } = useT();
	const repo = useScopedRepo();
	const space = useSpaceId()!;
	const [open, setOpen] = useLocalStorage<boolean>(KEYS.sidebarTypes(space), false);
	const menu = useContextMenu();
	const ids = useIndexValue(typeRows);
	const pinned = useIndexValue((ix) => ids.filter((id) => isTypePinned(id, ix)));
	const live = useLiveOrder<HTMLElement>("data-type-row", 14);
	useDragEnd(live.reset);
	/** The rows with the dragged one where the pointer is, if it is one of these. */
	const over = (e: React.DragEvent) => {
		const d = dragged.entry;
		if (d?.from !== "types" || d.space !== space) return;
		e.preventDefault();
		return live.over(e.clientY, d.id, ids);
	};
	const buttonClass = touch
		? "p-1.5"
		: "opacity-0 focus:opacity-100 group-hover/types:opacity-100 pointer-coarse:opacity-100";
	const pinItem = (on: boolean, close: () => void) => (
		<MenuItem
			icon={on ? <Pin size={14} /> : <PinOff size={14} />}
			onClick={() => {
				close();
				for (const id of ids) if (pinned.includes(id) !== on) pinType(repo, id, on);
			}}
		>
			{t(on ? "types.pinAll" : "types.unpinAll")}
		</MenuItem>
	);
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
					className={buttonClass}
					icon={Plus}
					iconSize={14}
					label={t("types.new")}
					onClick={() => openNewType(space)}
					size="xs"
				/>
				<MoreMenu
					align="left"
					className={buttonClass}
					iconSize={14}
					label={t("types.menu")}
					menu={touch ? undefined : menu}
					size="xs"
				>
					{(close) => (
						<>
							{pinned.length < ids.length && pinItem(true, close)}
							{pinned.length > 0 && pinItem(false, close)}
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
						const order = over(e);
						if (!order) return;
						dragged.entry = null;
						live.reset();
						if (order.join() !== ids.join()) orderTypeRows(repo, order);
					}}
					ref={live.area}
				>
					{(live.order ?? ids).map((id) => (
						<div data-type-row={id} key={id}>
							<TypeRow
								held={!!live.order && dragged.entry?.id === id}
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
 * A type, "Notes" or "Files". The pencil opens "Edit type" in one click, "…" or a right click the
 * menu. A type hidden in the tree says so with an icon.
 */
function TypeRow({
	id,
	touch,
	here,
	held,
}: {
	id: string;
	touch?: boolean;
	here: boolean;
	/** It is being dragged. */
	held: boolean;
}) {
	const { t } = useT();
	const hidden = useIndexValue((ix) => treeModeOf(id, ix) === "hide");
	const space = useSpaceId()!;
	const menu = useContextMenu();
	const label = useTypeLabel(id);
	const active = useTypeOpen(id, here);
	return (
		// biome-ignore lint/a11y/noStaticElementInteractions: dragging and the right-click menu; the "…" button carries the menu for keys
		<div
			className={cn(rowClass(active, touch), held && "opacity-40")}
			draggable={!touch}
			onContextMenu={touch ? undefined : menu.onContextMenu}
			onDragStart={(e) => {
				dragged.entry = { id, from: "types", space };
				carryText(e.dataTransfer, label);
			}}
			style={{ paddingLeft: rowIndent(0, touch) }}
		>
			<TypeRowIcon id={id} size={rowIconSize(touch)} />
			<a
				aria-current={active ? "page" : undefined}
				className={ROW_LINK}
				draggable={false}
				href={typeHref(space, id)}
			>
				{label}
			</a>
			{hidden && (
				<span
					className="pointer-events-none shrink-0 text-muted-foreground"
					title={t("tree.hidden")}
				>
					<EyeOff aria-label={t("tree.hidden")} size={13} />
				</span>
			)}
			{!touch && !isFixedRow(id) && (
				<IconButton
					className={cn(ROW_BUTTON, REVEAL.row)}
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
					className={cn(ROW_BUTTON, REVEAL.row)}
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
