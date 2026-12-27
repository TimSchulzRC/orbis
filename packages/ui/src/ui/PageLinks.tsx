// A page's links: all of them, both ways, behind a button in its head, and the pinned ones as chips.

import type { Index } from "@orbis/core/graph";
import type { T } from "@orbis/core/i18n";
import { type Item, META_TYPE } from "@orbis/core/model";
import { hasPlace, isInInbox } from "@orbis/core/placement";
import { Link2, type LucideIcon, Pin, PinOff, Plus, X } from "lucide-react";
import { useState } from "react";
import { Tip } from "../components/ui/tooltip";
import { itemHref, useIndex } from "../hooks";
import { titleOf, useT } from "../i18n";
import { cn } from "../lib/utils";
import { repo } from "../repo";
import { ItemIcon, ItemLink } from "./item-look";
import { placeWithUndo } from "./PageParts";
import { ItemPicker } from "./Picker";
import { Button, IconButton, Popover, REVEAL } from "./primitives";

interface LinkGroup {
	key: string;
	label: string;
	items: { item: Item; note?: React.ReactNode; tools?: React.ReactNode }[];
}

/** Everything linked with the page, both ways: what points here, and where it points. */
function linkGroups(
	item: Item,
	ix: Index,
	t: T,
	usedIn: { item: Item; note?: string }[],
): LinkGroup[] {
	const placeOf = (x: Item) => ix.get(ix.parentOf(x.id));
	// a file has its own "Change place" and "Used in"
	const parent = item.kind === "note" ? placeOf(item) : undefined;
	const linking = ix.backlinks(item.id).filter((b) => b.kind !== "rel");
	const from = ix
		.items(new Set(linking.map((b) => b.from)))
		.filter(
			(x) => x.kind === "note" && x.type !== META_TYPE && !usedIn.some((u) => u.item.id === x.id),
		);
	const textLinks = ix.textLinks(item);
	const inText = new Set(textLinks.filter((l) => !l.embed).map((l) => l.to));
	const embedded = new Set(textLinks.filter((l) => l.embed).map((l) => l.to));
	const to = ix
		.items(new Set([...inText, ...embedded, ...item.refs]))
		.filter((x) => x.id !== item.id);
	const removeRef = (x: Item) => repo.setMember(item.id, "refs", x.id, false);
	const groups: LinkGroup[] = [
		{
			key: "parent",
			label: t("links.partOf"),
			items: parent
				? [
						{
							item: parent,
							tools: !item.deleted && (
								<RowTool
									icon={X}
									label={t("place.removeFrom", { place: titleOf(parent, t) })}
									onClick={() => placeWithUndo(repo, item, null)}
								/>
							),
						},
					]
				: [],
		},
		{ key: "used", label: t("file.usedIn"), items: usedIn },
		{
			key: "linked",
			label: t("item.linkedFrom"),
			items: from.map((x) => {
				const place = isInInbox(x, ix) ? undefined : placeOf(x);
				return {
					item: x,
					note: place && <span className="truncate">{place.title}</span>,
					tools: <PlaceHere page={item} target={x} />,
				};
			}),
		},
		{
			key: "to",
			label: t("links.to"),
			items: to.map((x) => ({
				item: x,
				note: inText.has(x.id)
					? t("item.inText")
					: embedded.has(x.id)
						? t("refs.embedded")
						: undefined,
				tools: (
					<>
						<PlaceHere page={item} target={x} />
						{!inText.has(x.id) && !embedded.has(x.id) ? (
							<RowTool icon={X} label={t("item.removeRef")} onClick={() => removeRef(x)} />
						) : // a link in the text shows in the head too once pinned
						item.refs.includes(x.id) ? (
							<RowTool icon={PinOff} label={t("links.unpin")} onClick={() => removeRef(x)} />
						) : (
							<RowTool
								icon={Pin}
								label={t("links.pin")}
								onClick={() => repo.pinRef(item.id, x.id)}
							/>
						)}
					</>
				),
			})),
		},
	];
	return groups.filter((g) => g.items.length);
}

/**
 * Shown on hover, or focused by keyboard. Not on plain focus: opening the popover focuses its first
 * button, which would show the tools of the first row.
 */
function RowTool(props: { icon: LucideIcon; label: string; onClick: () => void }) {
	return (
		<IconButton
			className="text-faint opacity-0 group-hover:opacity-100 focus-visible:opacity-100 aria-expanded:opacity-100 pointer-coarse:opacity-100"
			iconSize={12}
			size="xs"
			{...props}
		/>
	);
}

/**
 * The link button in the page head: the number of all links, both ways, and of the place the page
 * lies in; a click lists them, the place first. None, no button.
 */
export function LinksMenu({
	item,
	usedIn = [],
}: {
	item: Item;
	usedIn?: { item: Item; note?: string }[];
}) {
	const ix = useIndex();
	const { t } = useT();
	const groups = linkGroups(item, ix, t, usedIn);
	const count = groups.reduce((n, g) => n + g.items.length, 0);
	if (!count) return null;
	return (
		<Popover
			align="right"
			trigger={(p) => (
				<Tip label={t("links.title")}>
					<Button
						variant="plain"
						{...p}
						aria-label={t("links.count", { count })}
						className="tap inline-flex items-center gap-1 rounded-lg px-1.5 py-1 text-[13px] tabular-nums text-muted-foreground transition-colors hover:bg-hover hover:text-fg aria-expanded:bg-hover aria-expanded:text-fg"
					>
						<Link2 size={16} /> {count}
					</Button>
				</Tip>
			)}
		>
			{(close) => (
				<div className="w-80 max-w-[calc(100vw-2rem)]">
					{groups.map((g, i) => (
						<div className={cn(i > 0 && "mt-1 border-t border-line pt-1")} key={g.key}>
							<p className="px-2.5 pb-1 pt-1.5 text-xs font-semibold text-muted-foreground">
								{g.label} <span className="font-normal tabular-nums">{g.items.length}</span>
							</p>
							{g.items.map(({ item: x, note, tools }) => (
								<div
									className="group flex min-h-9 items-center gap-2 rounded-lg px-2.5 hover:bg-hover has-[[data-menu-item]:focus-visible]:bg-hover"
									key={x.id}
								>
									<ItemIcon className="shrink-0" item={x} size={14} />
									<a
										className="min-w-0 flex-1 truncate py-1 text-sm text-fg outline-none"
										data-menu-item
										href={itemHref(x.id)}
										onClick={close}
									>
										{titleOf(x, t)}
									</a>
									<span className="flex shrink-0 items-center gap-1.5 text-xs text-muted-foreground">
										{note}
										{tools}
									</span>
								</div>
							))}
						</div>
					))}
				</div>
			)}
		</Popover>
	);
}

function PlaceHere({ target, page }: { target: Item; page: Item }) {
	const ix = useIndex();
	const { t } = useT();
	if (
		!isInInbox(target, ix) ||
		hasPlace(target, ix) ||
		target.type === META_TYPE ||
		ix.wouldCycle(target.id, page.id)
	)
		return null;
	return (
		<Button
			className="tap-y rounded-md px-1.5 py-0.5 text-xs text-link hover:bg-hover"
			onClick={(e) => {
				e.preventDefault();
				repo.place(target.id, page.id);
			}}
			variant="plain"
		>
			{t("links.placeHere")}
		</Button>
	);
}

/** The refs shown in the head: set by hand, or links from the text that were pinned. */
export function pinnedRefs(item: Item, ix: Index): Item[] {
	return ix.items(item.refs).filter((x) => x.id !== item.id);
}

/** "+" for another ref, with the item picker. `text` names it ("+ Ref"), for where no chip says what it adds. */
export function AddRef({ item, text }: { item: Item; text?: boolean }) {
	const { t } = useT();
	const [picking, setPicking] = useState(false);
	if (item.deleted) return null;
	return (
		<>
			<Tip label={t("item.addRef")}>
				<Button
					aria-label={t("item.addRef")}
					className={cn(
						"tap inline-flex items-center rounded-md text-muted-foreground transition-colors hover:bg-hover hover:text-fg",
						text ? "h-6 gap-0.5 px-1 text-xs" : "justify-center p-1",
					)}
					onClick={() => setPicking(true)}
					variant="plain"
				>
					<Plus className="shrink-0" size={text ? 12 : 14} />
					{text && <span className="px-1">{t("links.ref")}</span>}
				</Button>
			</Tip>
			{picking && (
				<ItemPicker
					filter={(x) => x.id !== item.id && !item.refs.includes(x.id)}
					onClose={() => setPicking(false)}
					onPick={(x) => {
						repo.setMember(item.id, "refs", x, true);
						setPicking(false);
					}}
					title={t("item.addRef")}
				/>
			)}
		</>
	);
}

/**
 * The pinned refs as chips in a row of their own under type and tags, then "+" for another one.
 * Without pinned refs there is no row; "+ Ref" sits after the tags then (see AddRef).
 */
export function LinksRow({ item }: { item: Item }) {
	const ix = useIndex();
	const { t } = useT();
	const [drag, setDrag] = useState<string | null>(null);
	// where the dragged chip would land: in front of this ref, or `null` for the end
	const [at, setAt] = useState<string | null | undefined>(undefined);
	const refs = pinnedRefs(item, ix);
	if (!refs.length) return null;
	const inText = new Set(ix.textLinks(item).map((l) => l.to));
	const ids = refs.map((x) => x.id);
	const end = () => {
		setDrag(null);
		setAt(undefined);
	};
	const after = (id: string) => ids[ids.indexOf(id) + 1] ?? null;
	// the left half of a chip means in front of it, the right half after it
	const aim = (e: React.DragEvent<HTMLElement>, id: string) => {
		if (!drag) return;
		e.preventDefault();
		const box = e.currentTarget.getBoundingClientRect();
		const before = e.clientX < box.left + box.width / 2 ? id : after(id);
		// in front of itself or of the next one leaves it where it is: no line
		setAt(before === drag || before === after(drag) ? undefined : before);
	};
	// Alt+← / Alt+→ on a chip moves it by one
	const step = (id: string, direction: -1 | 1) => {
		const n = ids.indexOf(id);
		if (direction < 0 && n > 0) repo.moveRef(item.id, id, ids[n - 1]!);
		if (direction > 0 && n < ids.length - 1) repo.moveRef(item.id, id, ids[n + 2] ?? null);
		// moving the chip in the page takes the focus with it
		requestAnimationFrame(() =>
			document.querySelector<HTMLElement>(`[data-ref="${id}"] a`)?.focus(),
		);
	};
	const line = "pointer-events-none absolute -top-0.5 -bottom-0.5 w-0.5 rounded-full bg-link";
	return (
		<ul
			className="mt-2 flex flex-wrap items-center gap-1.5"
			onDragLeave={(e) =>
				!e.currentTarget.contains(e.relatedTarget as Node | null) && setAt(undefined)
			}
			onDragOver={(e) => drag && e.preventDefault()}
			onDrop={(e) => {
				e.preventDefault();
				if (drag && at !== undefined) repo.moveRef(item.id, drag, at);
				end();
			}}
		>
			{refs.map((x, n) => (
				<li
					className={cn(
						"group relative inline-flex max-w-full cursor-grab select-none items-center gap-1 rounded-md bg-surface-2 py-0.5 pl-1.5 pr-0.5 text-[13px] active:cursor-grabbing",
						drag === x.id && "opacity-50",
					)}
					data-ref={x.id}
					draggable
					key={x.id}
					onDragEnd={end}
					onDragOver={(e) => aim(e, x.id)}
					onDragStart={(e) => {
						// the chip is dragged, not its link: no URL to drop elsewhere, the chip itself under the pointer
						e.dataTransfer.clearData();
						e.dataTransfer.setData("orbis/ref", x.id);
						e.dataTransfer.effectAllowed = "move";
						const box = e.currentTarget.getBoundingClientRect();
						e.dataTransfer.setDragImage(e.currentTarget, e.clientX - box.left, e.clientY - box.top);
						setDrag(x.id);
					}}
					onKeyDown={(e) => {
						if (!e.altKey || (e.key !== "ArrowLeft" && e.key !== "ArrowRight")) return;
						e.preventDefault();
						step(x.id, e.key === "ArrowLeft" ? -1 : 1);
					}}
				>
					{/* the line where the chip would land, in the middle of the gap */}
					{at === x.id && <span aria-hidden className={cn(line, "-left-1")} data-drop-line />}
					{at === null && n === ids.length - 1 && (
						<span aria-hidden className={cn(line, "-right-1")} data-drop-line />
					)}
					<ItemLink className="min-w-0" draggable={false} item={x} />
					{inText.has(x.id) ? (
						// pinned from the text: the pin says why it is here, hovered it turns into the ×
						<Button
							aria-label={t("links.unpin")}
							className="tap inline-flex items-center justify-center rounded p-0.5 text-muted-foreground transition-colors hover:bg-hover hover:text-fg"
							onClick={() => repo.setMember(item.id, "refs", x.id, false)}
							title={t("links.unpin")}
							variant="plain"
						>
							<Pin
								aria-hidden
								className="group-hover:hidden group-focus-within:hidden pointer-coarse:hidden"
								size={11}
							/>
							<X
								aria-hidden
								className="hidden group-hover:block group-focus-within:block pointer-coarse:block"
								size={11}
							/>
						</Button>
					) : (
						<IconButton
							className={cn("text-muted-foreground", REVEAL.any)}
							icon={X}
							iconSize={11}
							label={t("item.removeRef")}
							onClick={() => repo.setMember(item.id, "refs", x.id, false)}
							size="xs"
						/>
					)}
				</li>
			))}
			<li className="inline-flex">
				<AddRef item={item} />
			</li>
		</ul>
	);
}
