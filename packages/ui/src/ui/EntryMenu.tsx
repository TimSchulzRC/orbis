// What can be done with an entry, the same wherever it shows: in the "…" of its page, in its row's
// menu in the sidebar and, by a right click, in every list on a page (EntryMenuHost).

import { type Item, META_TYPE } from "@orbis/core/model";
import { isInInbox } from "@orbis/core/placement";
import { firstOfGroup, isDone } from "@orbis/core/traits";
import { filesBelow } from "@orbis/core/zip";
import {
	Check,
	ExternalLink,
	FolderInput,
	FolderMinus,
	type LucideIcon,
	Pin,
	PinOff,
	Trash2,
} from "lucide-react";
import { type MouseEvent, type ReactNode, useEffect, useState } from "react";
import { isOpenItem, useItemHref, useRepo, useScopedRepo, useSpaceId } from "../hooks";
import { titleOf, useT } from "../i18n";
import { desktop } from "../platform";
import { DeleteDialog, deleteOrAsk } from "./DeleteDialog";
import { DownloadFilesItem } from "./DownloadFiles";
import { INBOX_ICON } from "./icons";
import { PlaceDialog, placeWithUndo } from "./PageParts";
import { MenuItem, Popover } from "./primitives";
import { setStatus } from "./Row";
import { SpaceScope } from "./Spaces";
import { notify } from "./toasts";

/** What an action asks first, in a dialog. */
export type EntryAsk = "place" | "delete";

/**
 * The actions of an entry's menu. `listed`: it is one of a list, not the page itself, so finishing
 * and opening it are offered too. `children`: more of them, above the last one, which deletes.
 */
export function EntryActions({
	item,
	close,
	onAsk,
	listed,
	children,
}: {
	item: Item;
	close: () => void;
	onAsk: (ask: EntryAsk) => void;
	listed?: boolean;
	children?: ReactNode;
}) {
	const { t } = useT();
	const repo = useRepo();
	const hrefOf = useItemHref();
	const ix = repo.index();
	const schema = ix.schemaOf(item);
	const parent = ix.get(ix.parentOf(item.id));
	const open = !item.deleted && !isDone(item, schema);
	const done = open && listed ? firstOfGroup(schema, "done") : undefined;
	const title = titleOf(item, t);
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
	return (
		<>
			{done && action(Check, done.name, () => void setStatus(item, done.id, repo))}
			{listed &&
				!desktop &&
				action(ExternalLink, t("item.openInTab"), () => window.open(hrefOf(item.id)))}
			{action(FolderInput, t(parent ? "place.change" : "place.place"), () => onAsk("place"))}
			{!item.deleted &&
				parent &&
				action(FolderMinus, t("place.removeFrom", { place: titleOf(parent, t) }), () =>
					placeWithUndo(repo, item, null),
				)}
			{action(item.pinned ? PinOff : Pin, t(item.pinned ? "item.unpin" : "item.pin"), () =>
				repo.pin(item.id, !item.pinned),
			)}
			{/* the inbox is where one works: put an open entry there, or done with it there, also with a
			    finished one that somebody said something in */}
			{!item.deleted && isInInbox(item, ix)
				? action(Check, t("item.outOfInbox"), () => repo.setInbox(item.id, false))
				: open && action(INBOX_ICON, t("item.toInbox"), () => repo.setInbox(item.id, true))}
			{listed && (
				<DownloadFilesItem close={close} files={filesBelow(item.id, ix)} icon title={title} />
			)}
			{children}
			{!item.deleted &&
				action(
					Trash2,
					t("item.delete"),
					() => {
						// the open page goes back; from a list one stays where one is
						if (deleteOrAsk(repo, item.id, () => onAsk("delete"), isOpenItem(item.id)))
							notify.undo(t("item.trashed", { title }), () => repo.restore(item.id));
					},
					true,
				)}
		</>
	);
}

/** The dialog an action asked for. */
export function EntryDialog({
	item,
	ask,
	onClose,
}: {
	item: Item;
	ask: EntryAsk;
	onClose: () => void;
}) {
	return ask === "place" ? (
		<PlaceDialog item={item} onClose={onClose} />
	) : (
		<DeleteDialog item={item} leave={isOpenItem(item.id)} onClose={onClose} />
	);
}

interface At {
	id: string;
	/** Its workspace, where it is not the page's (Home). */
	space?: string;
	point: { x: number; y: number };
}
let show: ((at: At) => void) | undefined;
/** What was selected before the press: Safari selects the word under a right click. */
let selected = "";

/** Here the browser's own menu is of more use: it pastes, copies what is selected, saves an image. */
const OWN_MENU = "input, textarea, img, a[target=_blank]";

const onSelection = (target: Node) => {
	const s = getSelection();
	return !!selected && s?.toString() === selected && s.containsNode(target, true);
};

/** For the area with the lists, whose rows carry the entry's id as `data-id`. */
export function onEntryContextMenu(e: MouseEvent) {
	const target = e.target as HTMLElement;
	const row = target.closest<HTMLElement>("[data-id]");
	if (!row || !show || target.closest(OWN_MENU) || onSelection(target)) return;
	e.preventDefault();
	show({
		id: row.dataset.id!,
		space: row.closest<HTMLElement>("[data-space]")?.dataset.space,
		point: { x: e.clientX, y: e.clientY },
	});
}

/** One menu for all rows: hundreds of closed ones would slow a long list down. */
export function EntryMenuHost() {
	const space = useSpaceId();
	const [at, setAt] = useState<At>();
	const [open, setOpen] = useState(false);
	useEffect(() => {
		show = (at) => {
			setAt(at);
			setOpen(true);
		};
		const press = () => {
			selected = getSelection()?.toString() ?? "";
		};
		addEventListener("pointerdown", press, true);
		return () => {
			show = undefined;
			removeEventListener("pointerdown", press, true);
		};
	}, []);
	if (!at) return null;
	return (
		<SpaceScope id={at.space ?? space ?? ""}>
			<EntryMenu at={at} key={at.id} onOpenChange={setOpen} open={open} />
		</SpaceScope>
	);
}

function EntryMenu({
	at,
	open,
	onOpenChange,
}: {
	at: At;
	open: boolean;
	onOpenChange: (open: boolean) => void;
}) {
	const { t } = useT();
	const item = useScopedRepo().get(at.id);
	const [ask, setAsk] = useState<EntryAsk>();
	if (!item || item.type === META_TYPE) return null;
	return (
		<>
			<Popover onOpenChange={onOpenChange} open={open} point={at.point} trigger={() => null}>
				{(close) => (
					<div className="max-w-72">
						<p className="truncate px-2.5 pb-1 pt-1.5 text-xs text-muted-foreground">
							{titleOf(item, t)}
						</p>
						<EntryActions close={close} item={item} listed onAsk={setAsk} />
					</div>
				)}
			</Popover>
			{ask && <EntryDialog ask={ask} item={item} onClose={() => setAsk(undefined)} />}
		</>
	);
}
