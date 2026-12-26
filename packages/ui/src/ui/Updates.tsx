// The side panel of a page: its updates (for types that have them; the newest also as one line in
// the page's head), the comments, and its history, every change to it. On wide screens the panel sits
// beside the page (the page moves aside, both stay usable); on narrower ones it opens over the page,
// on phones from the bottom.

import { threadsOf } from "@orbis/core/comments";
import { fmtRelative } from "@orbis/core/i18n";
import type { Item } from "@orbis/core/model";
import {
	type FeedEntry,
	markRead,
	NOT_READ,
	type ReadMark,
	unread,
	updateFeed,
} from "@orbis/core/updates";
import {
	ChevronRight,
	History,
	type LucideIcon,
	MessageCircle,
	MessageSquareText,
	Plus,
} from "lucide-react";
import { type Ref, useEffect, useId, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
	setParams,
	useDraft,
	useIndex,
	useMediaQuery,
	useOnChange,
	useRoute,
	useSpaceId,
} from "../hooks";
import { useT } from "../i18n";
import { cn } from "../lib/utils";
import { type Focus, NO_COMMENT } from "./Comments";
import type { Topic } from "./editor/passages";
import { useShelf } from "./inbox";
import { statusColor } from "./item-look";
import { Button, IconButton } from "./primitives";
import { KEYS, readJSON, writeJSON } from "./storage";
import { NO_DRAFT } from "./UpdateComposer";
import { authorLabel, META, Origin, useStatusOption } from "./UpdateList";
import { type Session, shownView, UpdatesSheet, type View } from "./UpdatesSheet";

/** From this width the panel docks beside the page instead of covering it. */
const DOCKED = "(min-width: 1440px)";

/** The panel's view, kept from one opening to the next. */
let lastView: View = "updates";
/** The docked panel stays open from page to page until it is closed. */
let dockedOpen = false;
/** Pages holding the docked panel open; the page keeps its room while one hands over to the next. */
let rooms = 0;

/** What has been read of a page's updates on this device. */
function readMark(pageId: string): ReadMark {
	return readJSON<ReadMark>(KEYS.updatesSeen(pageId), NOT_READ);
}

/**
 * The newest unread update as a card, else the newest one, and it says which of the two it is; with
 * no update yet a button for the first.
 */
function LatestUpdate({
	item,
	feed,
	fresh,
	open,
	onOpen,
	ref,
}: {
	item: Item;
	feed: FeedEntry[];
	/** the unread ones, newest first */
	fresh: FeedEntry[];
	open: boolean;
	onOpen: (mode: "read" | "write") => void;
	ref: Ref<HTMLButtonElement>;
}) {
	const { t, lang } = useT();
	const ix = useIndex();
	const statusOf = useStatusOption();
	const textId = useId();
	const latest = fresh[0] ?? feed[0];
	if (!latest)
		return (
			<Button
				aria-expanded={open}
				aria-haspopup="dialog"
				className="tap-y -ml-1.5 mt-3 flex h-7 items-center gap-1 rounded-md px-1.5 text-[13px] text-muted-foreground hover:bg-hover hover:text-fg"
				onClick={() => onOpen("write")}
				ref={ref}
				variant="plain"
			>
				<Plus aria-hidden size={14} /> {t("updates.first")}
			</Button>
		);
	const status = statusOf(latest);
	const where = [
		latest.from.id !== item.id ? latest.from.title : "",
		status ? t("updates.statusTo", { name: status.name }) : "",
	]
		.filter(Boolean)
		.join(", ");
	return (
		<Button
			aria-describedby={textId}
			aria-expanded={open}
			aria-haspopup="dialog"
			aria-label={[
				`${fresh.length ? t("updates.newOne") : t("updates.latest")}, ${fmtRelative(lang, latest.u.at)}, ${authorLabel(latest.u.by, t, ix)}${where ? `, ${where}` : ""}`,
				fresh.length ? t("updates.newCount", { count: fresh.length }) : "",
				t("updates.openAll", { count: feed.length }),
			]
				.filter(Boolean)
				.join(". ")}
			// a card: what someone reported, apart from the page's own text
			className="group mt-5 flex w-full items-start gap-2.5 rounded-[10px] border border-line bg-surface px-3 py-2.5 text-left transition-colors hover:bg-hover focus-visible:bg-hover"
			onClick={() => onOpen("read")}
			ref={ref}
			variant="plain"
		>
			<span className="min-w-0 flex-1">
				{/* what it is, in the colour of the status it set; a new one says so in green */}
				<span className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-[0.06em] text-muted-foreground">
					<MessageSquareText
						aria-hidden
						size={13}
						style={{ color: status && statusColor(status) }}
					/>
					{fresh.length ? t("updates.newOne") : t("updates.latest")}
					{fresh.length > 0 && (
						<span className="normal-case tracking-normal text-ok">
							· {t("updates.newCount", { count: fresh.length })}
						</span>
					)}
				</span>
				<span className={cn(META, "mt-1")}>
					<time dateTime={new Date(latest.u.at).toISOString()}>
						{fmtRelative(lang, latest.u.at)}
					</time>
					<span>{authorLabel(latest.u.by, t, ix)}</span>
					<Origin className="max-md:hidden" e={latest} item={item} />
				</span>
				{/* on phones the origin gets a row of its own, so no "·" starts a wrapped line */}
				<Origin
					className="mt-0.5 block text-xs text-muted-foreground md:hidden"
					e={latest}
					item={item}
				/>
				<span className="mt-0.5 line-clamp-2 text-sm text-fg [overflow-wrap:anywhere]" id={textId}>
					{latest.u.text}
				</span>
			</span>
			<span className="flex shrink-0 items-center gap-0.5 self-center whitespace-nowrap text-xs text-muted-foreground group-hover:text-fg">
				{feed.length > 1 && <span>{t("updates.all", { count: feed.length })}</span>}
				<ChevronRight aria-hidden size={14} />
			</span>
		</Button>
	);
}

/**
 * The side panel of every page, and zone 1 of a page whose type has updates (`updates`): the newest
 * one. `bar`: the page's top bar, which stays in view; its buttons open the panel. `topic`: what
 * somebody chose in the text to talk about.
 */
export function PagePanel({
	item,
	bar,
	updates,
	topic,
}: {
	item: Item;
	bar?: HTMLElement | null;
	updates: boolean;
	topic?: Topic | null;
}) {
	const { t } = useT();
	const ix = useIndex();
	const space = useSpaceId();
	const docked = useMediaQuery(DOCKED);
	const feed = useMemo(() => updateFeed(ix, item.id), [ix, item.id]);
	// what has been read of each page of the feed (on this device): read once per change
	const [looked, setLooked] = useState(0);
	// biome-ignore lint/correctness/useExhaustiveDependencies: `looked` counts closings; each one reads the marks from storage again
	const marks = useMemo(
		() => new Map([...new Set(feed.map((e) => e.from.id))].map((id) => [id, readMark(id)])),
		[feed, looked],
	);
	const news = unread(feed, (id) => marks.get(id) ?? NOT_READ);

	const [open, setOpen] = useState<false | "read" | "write">(false);
	const [round, setRound] = useState(0);
	// kept per page on this device: closing the panel, leaving the page or reloading loses nothing
	const [draft, setDraft] = useDraft(KEYS.updatesDraft(item.id), NO_DRAFT);
	const [comment, setComment] = useDraft(KEYS.commentDraft(item.id), NO_COMMENT);
	/** The comment whose conversation to show. */
	const [focus, setFocus] = useState<Focus>();
	const session = useRef<Session | null>(null);
	const feedNow = useRef(feed);
	feedNow.current = feed;
	const trigger = useRef<HTMLButtonElement>(null);
	// where the panel was opened from: the focus goes back there
	const from = useRef<HTMLElement | null>(null);

	// the view as last chosen while the app is open (on another page, too); each way in picks its own
	const [chosen, setChosen] = useState<View>(lastView);
	const pick = (v: View) => {
		lastView = v;
		setChosen(v);
	};
	const current = shownView(chosen, updates, space);
	// already open: only the view changes. Without `view` it opens again by itself, on arriving here
	// with the panel docked: in the view it had
	const show = (mode: "read" | "write", view?: View, beside = false) => {
		if (view) pick(view);
		if (session.current) return;
		const quiet = !view;
		from.current = quiet ? null : (document.activeElement as HTMLElement | null);
		session.current = {
			openedAt: Date.now(),
			fresh: new Set(news.map((e) => e.u.id)),
			onScreen: new Set(),
			quiet,
			beside: quiet || beside,
		};
		setRound((n) => n + 1);
		setOpen(mode);
	};
	// what has been on screen counts as read, one by one (core/updates.ts markRead)
	const commit = () => {
		const s = session.current;
		if (!s) return;
		session.current = null;
		const now = Date.now();
		for (const id of new Set(feedNow.current.map((e) => e.from.id)))
			writeJSON(KEYS.updatesSeen(id), markRead(feedNow.current, id, readMark(id), s.onScreen, now));
	};
	const close = () => {
		commit();
		dockedOpen = false;
		setLooked((n) => n + 1);
		setOpen(false);
		setFocus(undefined);
	};
	useOnChange(topic, () => {
		if (!topic) return;
		if ("passage" in topic) {
			setComment({ ...comment, passage: topic.passage });
			return show("write", "comments");
		}
		// a click into the text, maybe to write there
		setFocus({ id: topic.thread, beside: docked });
		show("read", "comments", docked);
	});
	// "?comment=<id>", from the inbox: once, so going back does not open the panel again
	const linked = useRoute().query.get("comment");
	useOnChange(linked, () => {
		if (!linked) return;
		setParams({ comment: null });
		setFocus({ id: linked });
		show("read", "comments");
	});
	// leaving the page with the panel open: what was read counts; docked, the next page opens it again
	// biome-ignore lint/correctness/useExhaustiveDependencies: once per page, on arriving and on leaving; both work from refs
	useEffect(() => {
		if (dockedOpen && matchMedia(DOCKED).matches) show("read");
		return commit;
	}, []);
	useEffect(() => {
		if (open) dockedOpen = docked;
	}, [open, docked]);
	// the inbox opens its panel: this one makes way, as if closed by hand, so they don't overlap; the
	// focus stays in the inbox
	const shelfOpen = useShelf().open;
	const handBack = useRef(true);
	useOnChange(shelfOpen, () => {
		if (!shelfOpen || !open) return;
		handBack.current = false;
		close();
	});

	// docked: the page makes room for the panel
	const room = !!open && docked;
	useEffect(() => {
		if (!room) return;
		rooms++;
		document.documentElement.setAttribute("data-side-panel", "");
		return () => {
			rooms--;
			// moving to another page with the panel docked: the next page takes over without a jump
			setTimeout(() => rooms || document.documentElement.removeAttribute("data-side-panel"));
		};
	}, [room]);

	// while the panel is open, the panel shows what is new
	const fresh = open ? [] : news;
	const newCount = fresh.length ? t("updates.newCount", { count: fresh.length }) : "";
	const talks = threadsOf(item).filter((x) => !x.closed).length;
	const barButton = (view: View, icon: LucideIcon, label: string, mode: "read" | "write") => {
		const here = !!open && current === view;
		return (
			<IconButton
				aria-expanded={!!open}
				aria-haspopup="dialog"
				className={cn(here && "bg-hover text-fg")}
				icon={icon}
				label={label}
				onClick={() => (here ? close() : show(mode, view))}
			/>
		);
	};
	return (
		<>
			{updates && (
				<LatestUpdate
					feed={feed}
					fresh={fresh}
					item={item}
					onOpen={(mode) => show(mode, "updates")}
					open={!!open}
					ref={trigger}
				/>
			)}
			{round > 0 && (
				<UpdatesSheet
					comment={comment}
					docked={docked}
					draft={draft}
					feed={feed}
					focus={focus}
					item={item}
					key={round}
					onClose={close}
					onClosed={() => {
						if (handBack.current)
							(from.current?.isConnected ? from.current : trigger.current)?.focus({
								preventScroll: true,
							});
						handBack.current = true;
					}}
					onComment={setComment}
					onDraft={setDraft}
					onView={pick}
					open={!!open}
					session={session.current}
					updates={updates}
					view={chosen}
					write={open === "write"}
				/>
			)}
			{bar &&
				createPortal(
					<>
						{updates && (
							<span className="relative inline-flex">
								{barButton(
									"updates",
									MessageSquareText,
									[t("updates.title"), newCount].filter(Boolean).join(", "),
									feed.length ? "read" : "write",
								)}
								{newCount && (
									<span
										aria-hidden
										className="pointer-events-none absolute right-1 top-1 size-2 rounded-full border-2 border-surface bg-ok"
									/>
								)}
							</span>
						)}
						<span className="inline-flex items-center">
							{barButton(
								"comments",
								MessageCircle,
								[t("comments.title"), talks && t("comments.open", { count: talks })]
									.filter(Boolean)
									.join(", "),
								talks ? "read" : "write",
							)}
							{talks > 0 && (
								<span aria-hidden className="mr-1 text-xs tabular-nums text-muted-foreground">
									{talks}
								</span>
							)}
						</span>
						{barButton("history", History, t("item.history"), "read")}
					</>,
					bar,
				)}
		</>
	);
}
