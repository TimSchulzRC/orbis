// The side panel itself: the updates or the comments, with the field to write one, or every change to
// the page.

import type { Item } from "@orbis/core/model";
import type { FeedEntry } from "@orbis/core/updates";
import { X } from "lucide-react";
import { type ReactNode, useEffect, useLayoutEffect, useRef, useState } from "react";
import { Checkbox } from "../components/ui/checkbox";
import { Dialog, DialogTitle, SheetContent } from "../components/ui/dialog";
import { useLocalStorage, useOnChange, useSpaceId } from "../hooks";
import { useT } from "../i18n";
import { repo } from "../repo";
import type { CommentDraft } from "./CommentField";
import { CommentComposer, CommentList, type Focus } from "./Comments";
import { showPassage } from "./editor/passages";
import { confirmAction, notify } from "./feedback";
import { ItemIcon } from "./item-look";
import { PageHistory } from "./PageHistory";
import { Button, IconButton, Seg } from "./primitives";
import { ResizeHandle } from "./ResizeHandle";
import { KEYS } from "./storage";
import { type Draft, UpdateComposer } from "./UpdateComposer";
import { UpdateList } from "./UpdateList";

/** Entries shown at first, and added with "Show older". */
const PAGE = 30;

/** The updates (with those of the pages below or without), the comments, or every change to this page. */
export type View = "updates" | "comments" | "history";

/** Not every page has updates, and without a server there is no history. */
export function shownView(chosen: View, updates: boolean, space: string | undefined): View {
	if (chosen === "comments") return chosen;
	if (!updates) return "history";
	return space ? chosen : "updates";
}

/**
 * One opening of the panel: what was new then, what has been on screen since. `quiet`: opened
 * again by moving to another page with the panel docked, so no slide. `beside`: the focus stays put.
 */
export type Session = {
	openedAt: number;
	fresh: Set<string>;
	onScreen: Set<string>;
	quiet: boolean;
	beside: boolean;
};

const TITLES = {
	updates: "updates.titleOf",
	comments: "comments.titleOf",
	history: "history.title",
};

/** How narrow dragging can make the panel, in px. */
const PANEL_MIN = 280;

/**
 * The panel's left edge: dragged, it sets the panel's width, remembered per device. The width is a
 * variable on the root, as the page beside the docked panel makes room by it (styles.css).
 */
function PanelEdge() {
	const { t } = useT();
	const [stored, setStored] = useLocalStorage<number | null>(KEYS.sidePanelWidth, null);
	// while dragging: only on screen, stored when let go
	const [live, setLive] = useState<number | null>(null);
	const width = live ?? stored;
	useLayoutEffect(() => {
		const { style } = document.documentElement;
		if (width === null) style.removeProperty("--side-panel-width");
		else style.setProperty("--side-panel-width", `${Math.max(PANEL_MIN, width)}px`);
	}, [width]);
	return (
		<ResizeHandle
			// on phones the panel comes from the bottom, as wide as the screen
			className="max-md:hidden"
			label={t("updates.resize")}
			min={PANEL_MIN}
			onDone={(w) => {
				setStored(w);
				setLive(null);
			}}
			onReset={() => setStored(null)}
			onWidth={setLive}
			side="right"
			// the default as in styles.css
			width={width ?? Math.round(Math.min(440, Math.max(360, window.innerWidth * 0.3)))}
		/>
	);
}

/** Notes in `seen` which updates were on screen in `root`; `rows` names those it holds now. */
function useSeen(root: HTMLElement | null, seen: Set<string> | undefined, rows: string) {
	// biome-ignore lint/correctness/useExhaustiveDependencies: rows added later (`rows`) are watched too, so the observer starts again
	useEffect(() => {
		if (!root || !seen) return;
		// seen: half of it in view, or, taller than the list, half the list filled by it
		const watch = new IntersectionObserver(
			(entries) => {
				for (const e of entries) {
					const enough =
						e.intersectionRatio >= 0.5 || e.intersectionRect.height >= root.clientHeight / 2;
					if (e.isIntersecting && enough) seen.add((e.target as HTMLElement).dataset.update!);
				}
			},
			{ root, threshold: [0, 0.25, 0.5, 0.75, 1] },
		);
		for (const el of root.querySelectorAll("[data-update]")) watch.observe(el);
		return () => watch.disconnect();
	}, [root, seen, rows]);
}

/** `session`: the opening it is mounted for. `updates`: the page has updates, not only a history. */
export function UpdatesSheet({
	open,
	docked,
	item,
	updates: hasUpdates,
	view: chosen,
	onView,
	feed,
	session,
	write,
	draft,
	onDraft,
	comment,
	onComment,
	focus,
	onClose,
	onClosed,
}: {
	open: boolean;
	docked: boolean;
	item: Item;
	updates: boolean;
	view: View;
	onView: (v: View) => void;
	feed: FeedEntry[];
	session: Session | null;
	write: boolean;
	draft: Draft;
	onDraft: (d: Draft) => void;
	comment: CommentDraft;
	onComment: (d: CommentDraft) => void;
	/** A comment whose conversation to show. */
	focus?: Focus;
	onClose: () => void;
	onClosed: () => void;
}) {
	const { t } = useT();
	const [withBelow, setWithBelow] = useLocalStorage(KEYS.updatesWithBelow, true);
	const space = useSpaceId();
	const view = shownView(chosen, hasUpdates, space);
	const [shown, setShown] = useState(PAGE);
	/** For screen readers. */
	const [said, setSaid] = useState("");
	const panel = useRef<HTMLDivElement>(null);
	// state, not a ref: the portal mounts it a moment after the panel opens
	const [listBox, setListBox] = useState<HTMLDivElement | null>(null);
	// the marks of this opening, kept while the panel slides out; what arrives while it is open is new too
	const [opening] = useState(session);
	const isNew = (e: FeedEntry) =>
		!!opening && (opening.fresh.has(e.u.id) || (e.news && e.u.at > opening.openedAt));
	const quiet = !!opening?.quiet;
	// "with the pages below" only where there are updates below
	const below = feed.some((e) => e.from.id !== item.id);
	const updates = feed.filter((e) => withBelow || !below || e.from.id === item.id);
	const visible = view === "updates" ? updates.slice(0, shown) : [];
	useSeen(listBox, open ? opening?.onScreen : undefined, visible.map((e) => e.u.id).join());
	// as many as the list holds: without the pages below, without theirs
	const count = updates.length > 0 && (
		<span className="ml-1 font-normal tabular-nums text-muted-foreground">{updates.length}</span>
	);
	const views: { value: View; label: ReactNode }[] = [
		{
			value: "updates",
			label: (
				<>
					{t("updates.title")}
					{count}
				</>
			),
		},
		{ value: "comments", label: t("comments.title") },
		{ value: "history", label: t("item.history") },
	];
	const offered = views.filter((v) => shownView(v.value, hasUpdates, space) === v.value);

	// another view, also chosen from the page's buttons: from its top
	useOnChange(view, () => {
		setShown(PAGE);
		listBox?.scrollTo({ top: 0 });
	});
	// asked first; deleted, it is gone from the list and kept in the page's changes, and "Undo"
	// puts it back where it was
	const remove = async (e: FeedEntry) => {
		const text = e.u.text.length > 120 ? `${e.u.text.slice(0, 120)}…` : e.u.text;
		const sure = await confirmAction({
			title: t("updates.deleteAsk"),
			body: t("updates.deleteBody", { text }),
			yes: t("updates.deleteYes"),
			danger: true,
		});
		const back = sure && repo.removeUpdate(e.from.id, e.u.id);
		if (!back) return;
		panel.current?.focus({ preventScroll: true });
		notify.undo(t("updates.deleted"), back);
	};
	const posted = () => {
		// the new update is the user's: show it, at the top
		listBox?.scrollTo({ top: 0 });
		// a live region only speaks when its text changes
		setSaid("");
		const text = t(view === "comments" ? "comments.posted" : "updates.posted");
		setTimeout(() => setSaid(text), 50);
	};

	return (
		<Dialog modal={!docked} onOpenChange={(o) => !o && onClose()} open={open}>
			<SheetContent
				aria-describedby={undefined}
				className={quiet ? "data-[state=open]:animate-none" : undefined}
				modal={!docked}
				onCloseAutoFocus={(e) => {
					e.preventDefault();
					onClosed();
				}}
				onEscapeKeyDown={(e) =>
					docked && !panel.current?.contains(document.activeElement) && e.preventDefault()
				}
				// docked, the page beside it stays in use: a click there does not close the panel, nor does
				// Escape pressed in the page (an editor menu, a selection)
				onInteractOutside={(e) => docked && e.preventDefault()}
				onOpenAutoFocus={(e) => {
					// reading: focus the panel, not the text box (no keyboard popping up on phones); opened
					// again on another page: the focus stays where the user is
					if (write && !quiet) return;
					e.preventDefault();
					if (!opening?.beside) (e.currentTarget as HTMLElement).focus();
				}}
				ref={panel}
				tabIndex={-1}
			>
				<div className="flex items-center gap-2 border-b border-line px-4 py-3">
					{/* the page it is about: what it holds, the bar below says */}
					<DialogTitle className="sr-only">
						{t(TITLES[view], { title: item.title || t("untitled") })}
					</DialogTitle>
					<p className="flex min-w-0 flex-1 items-center gap-1.5 text-base font-semibold">
						<ItemIcon item={item} size={15} />
						<span className="truncate">{item.title || t("untitled")}</span>
					</p>
					<IconButton icon={X} label={t("close")} onClick={onClose} />
				</div>
				<p aria-live="polite" className="sr-only">
					{said}
				</p>
				{/* outside the list, so it stays in reach however far that is scrolled */}
				<div className="flex min-h-9 flex-wrap items-center gap-x-3 gap-y-2 px-4 pt-3 pb-1">
					<Seg label={t("updates.view.label")} onChange={onView} options={offered} value={view} />
					{view === "updates" && below && (
						<label className="tap-y ml-auto inline-flex cursor-pointer items-center gap-1.5 text-xs text-muted-foreground hover:text-fg">
							<Checkbox
								checked={withBelow}
								className="size-3.5"
								onCheckedChange={(c) => {
									setWithBelow(c === true);
									setShown(PAGE);
								}}
							/>
							{t("updates.withBelow")}
						</label>
					)}
				</div>
				{/* writing belongs to the updates and the comments, not above the history */}
				{view !== "history" && (
					<div className="border-b border-line px-4 pb-4 pt-2">
						{view === "updates" ? (
							<UpdateComposer
								autoFocus={write}
								draft={draft}
								item={item}
								onDraft={onDraft}
								onPosted={posted}
							/>
						) : (
							<CommentComposer
								autoFocus={write}
								draft={comment}
								item={item}
								onDraft={onComment}
								onPosted={posted}
							/>
						)}
					</div>
				)}
				<div className="min-h-0 flex-1 overflow-y-auto px-4 pb-6 pt-2" ref={setListBox}>
					{view === "updates" ? (
						<>
							{!updates.length && (
								<p className="pt-1 text-sm text-muted-foreground">
									{t(feed.length ? "updates.emptyHere" : "updates.empty")}
								</p>
							)}
							<UpdateList
								entries={visible}
								isNew={isNew}
								item={item}
								// docked, following a link keeps the panel open beside the next page
								onLeave={() => docked || onClose()}
								onRemove={remove}
							/>
							{updates.length > shown && (
								<Button
									className="tap-y mt-4 text-[13px] text-muted-foreground hover:text-fg"
									onClick={() => setShown(shown + PAGE)}
									variant="plain"
								>
									{t("updates.older", { count: updates.length - shown })}
								</Button>
							)}
						</>
					) : view === "comments" ? (
						<CommentList
							focus={focus}
							item={item}
							onPassage={(passage) => {
								if (!docked) onClose(); // it covers the text
								showPassage(passage);
							}}
						/>
					) : space ? (
						<PageHistory item={item} space={space} />
					) : (
						<p className="pt-1 text-sm text-muted-foreground">{t("history.offline")}</p>
					)}
				</div>
				<PanelEdge />
			</SheetContent>
		</Dialog>
	);
}
