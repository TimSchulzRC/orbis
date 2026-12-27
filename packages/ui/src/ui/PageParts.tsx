// Parts every page shares, note and file pages alike.

import { dateOf } from "@orbis/core/date";
import { fmtDate, fmtRecent } from "@orbis/core/i18n";
import type { Item } from "@orbis/core/model";
import { isInInbox } from "@orbis/core/placement";
import { ChevronRight, Pin, RotateCcw } from "lucide-react";
import { createContext, use } from "react";
import { createPortal } from "react-dom";
import { rememberPlace } from "../actions";
import { itemHref, useIndex, usePhone, useRepo } from "../hooks";
import { titleOf, tr, useT } from "../i18n";
import { cn } from "../lib/utils";
import type { repo } from "../repo";
import { PagePeople } from "./PagePeople";
import { PlacePicker } from "./Picker";
import { Button } from "./primitives";
import { notify } from "./toasts";

/**
 * Moves the entry below `parent`, or with null out of its place; the notice puts it back where it
 * was. Undo goes to the workspace the entry is in, even after switching to another one.
 */
export function placeWithUndo(store: typeof repo, item: Item, parent: string | null) {
	const before = item.place;
	const place = store.get(parent ?? before?.parent);
	if (!store.place(item.id, parent)) return;
	const values = { title: titleOf(item), place: place ? titleOf(place) : "" };
	notify.undo(tr(parent ? "triage.placedOne" : "place.removed", values), () =>
		store.place(item.id, before?.parent ?? null, before?.sort),
	);
}

/** Picks the place of the page. */
export function PlaceDialog({ item, onClose }: { item: Item; onClose: () => void }) {
	const { t } = useT();
	const repo = useRepo();
	return (
		<PlacePicker
			list={[item]}
			onClose={onClose}
			onPick={(parent) => {
				placeWithUndo(repo, item, parent);
				rememberPlace(parent);
				onClose();
			}}
			title={repo.index().parentOf(item.id) ? t("place.change") : t("place.add")}
		/>
	);
}

/** The row above the page (App.tsx) that takes its path and tools; null on a phone. */
export const PageTop = createContext<HTMLElement | null>(null);

/** The path and tools of a page: in the row above it, on a phone at its top. */
export function Crumbs({
	item,
	tools,
	onPlace,
}: {
	item: Item;
	tools: React.ReactNode;
	onPlace: () => void;
}) {
	const ix = useIndex();
	const { t } = useT();
	const narrow = usePhone();
	const path = ix.ancestors(item.id);
	const top = use(PageTop);
	const link = "max-w-[16rem] truncate hover:text-fg hover:underline";
	let lead: React.ReactNode = null;
	if (path.length) {
		const shown = narrow && path.length > 1 ? path.slice(-1) : path;
		lead = (
			<>
				{narrow && path.length > 1 && (
					<>
						<span aria-hidden>…</span>
						<ChevronRight aria-hidden className="shrink-0 text-faint" size={12} />
					</>
				)}
				{shown.map((id, i) => (
					<span className="flex min-w-0 items-center gap-1" key={id}>
						{i > 0 && <ChevronRight aria-hidden className="shrink-0 text-faint" size={12} />}
						<a className={link} href={itemHref(id)}>
							{ix.get(id)?.title || t("untitled")}
						</a>
					</span>
				))}
			</>
		);
	} else if (isInInbox(item, ix)) {
		lead = (
			<>
				<a className={link} href="#/inbox">
					{t("kind.inbox")}
				</a>
				<Button className="tap-y ml-1 text-link hover:underline" onClick={onPlace} variant="plain">
					{t("triage.place")}
				</Button>
			</>
		);
	} else if (item.pinned) {
		lead = (
			<span className="flex items-center gap-1">
				<Pin aria-hidden className="text-faint" size={12} /> {t("place.pinned")}
			</span>
		);
	} else if (item.type && ix.types.has(item.type)) {
		lead = (
			<a className={link} href={itemHref(item.type)}>
				{ix.typePlural(item.type)}
			</a>
		);
	}
	const bar = (
		<div
			className={cn(
				"flex min-h-7 items-center gap-1 text-[13px] text-muted-foreground max-md:min-h-8",
				top ? "pl-2" : "page-bar",
			)}
			data-crumbs
		>
			<nav aria-label={t("item.path")} className="flex min-w-0 items-center gap-1">
				{lead}
			</nav>
			<div className="ml-auto flex shrink-0 items-center">
				<PagePeople id={item.id} />
				{tools}
			</div>
		</div>
	);
	return top ? createPortal(bar, top) : bar;
}

export function TrashBanner({ onRestore }: { onRestore: () => void }) {
	const { t } = useT();
	return (
		<div className="mb-4 flex items-center gap-3 rounded-lg bg-[color-mix(in_srgb,var(--danger)_10%,transparent)] px-3 py-2 text-sm text-danger">
			{t("item.inTrash")}
			<Button className="ml-auto" onClick={onRestore}>
				<RotateCcw size={14} /> {t("item.restore")}
			</Button>
		</div>
	);
}

const LONG_DATE: Intl.DateTimeFormatOptions = { day: "numeric", month: "long", year: "numeric" };

/** When the page last changed and when it was made. The change reads relative up to yesterday,
 * older ones as a date. */
export function PageDates({ item, className }: { item: Item; className?: string }) {
	const { t, lang } = useT();
	const long = (ts: number) => fmtDate(lang, dateOf(ts), LONG_DATE);
	const recent = fmtRecent(lang, item.updated);
	return (
		<p className={cn("mt-4 text-xs text-muted-foreground", className)}>
			{recent ? (
				<>
					{t("item.edited")} <time dateTime={new Date(item.updated).toISOString()}>{recent}</time>
				</>
			) : (
				t("page.editedOn", { date: long(item.updated) })
			)}{" "}
			· {t("page.createdOn", { date: long(item.created) })}
		</p>
	);
}
