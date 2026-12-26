// Sorting actions shared by the sort list and the review, each with one undo.

import type { T } from "@orbis/core/i18n";
import { inboxMark, tomorrow } from "@orbis/core/inbox";
import { type InboxMark, type Item, type Place, titleKey } from "@orbis/core/model";
import { Check, Plus } from "lucide-react";
import { useRef, useState } from "react";
import { replica } from "../accounts";
import { createType, rememberPlace } from "../actions";
import { Input } from "../components/ui/input";
import { useRepo } from "../hooks";
import { titleOf, useT } from "../i18n";
import { cn } from "../lib/utils";
import { moveOnArrow } from "./arrow-keys";
import { chooseAction, notify } from "./feedback";
import { TypeGlyph } from "./item-look";
import { PlacePicker } from "./Picker";
import { Button, Dialog, Kbd } from "./primitives";
import { SpaceScope } from "./Spaces";

/** Longest title a notice quotes before it is cut off with "…". */
const TITLE_MAX = 40;

export interface Undo {
	steps: {
		space: string;
		id: string;
		type?: string | null;
		place?: Place | null; // where it lay before (null: nowhere)
		deleted?: boolean;
		pinned?: boolean;
		mark?: InboxMark | null; // what it was to one's inbox (null: there by the rule)
	}[];
}

export function revert(u: Undo) {
	for (const step of u.steps) {
		const repo = replica(step.space).repo;
		if (step.deleted) repo.restore(step.id);
		if (step.type !== undefined) repo.setType(step.id, step.type);
		if (step.place !== undefined) repo.place(step.id, step.place?.parent ?? null, step.place?.sort);
		if (step.pinned) repo.pin(step.id, false);
		if (step.mark !== undefined) repo.setInboxMark(step.id, step.mark);
	}
}

/** The mark to put back. */
function markOf(space: string, item: Item): InboxMark | null {
	const { me } = replica(space).repo.index();
	return (me ? item.inboxes?.[me] : inboxMark(item, me)) ?? null;
}

/** Out of the inbox: done with it; it stays where it was sorted to. */
export function checkOff(space: string, item: Item): Undo {
	replica(space).repo.setInbox(item.id, false);
	return { steps: [{ space, id: item.id, mark: markOf(space, item) }] };
}

/** A place of its own at the top of the sidebar, out of the inbox. */
export function pin(space: string, item: Item): Undo | undefined {
	if (item.pinned) return;
	replica(space).repo.pin(item.id, true);
	return { steps: [{ space, id: item.id, pinned: true, mark: markOf(space, item) }] };
}

/** Out of the inbox until tomorrow. */
export function putOff(space: string, item: Item): Undo {
	replica(space).repo.setLater(item.id, tomorrow());
	return { steps: [{ space, id: item.id, mark: markOf(space, item) }] };
}

/**
 * Into the trash; of entries with others below it asks first what becomes of those (`below`: how
 * many, without the ones in `list`). Null: cancelled.
 */
export async function trash(space: string, list: Item[], t: T) {
	const repo = replica(space).repo;
	const all = new Set(list.flatMap((i) => [i.id, ...repo.index().descendants(i.id)]));
	const below = all.size - list.length;
	let children: "trash" | "inbox" | null = "trash";
	if (below)
		children = await chooseAction({
			title:
				list.length > 1
					? t("triage.deleteMany", { count: list.length })
					: t("delete.title", { title: titleOf(list[0]!, t) }),
			body: t("delete.children", { count: below }),
			choices: [
				{ key: "inbox", label: t("delete.backToInbox") },
				{
					key: "trash",
					label: t("delete.all", { count: all.size }),
					primary: true,
					danger: true,
				},
			],
		});
	if (!children) return null;
	for (const i of list) repo.remove(i.id, children);
	const undo: Undo = { steps: list.map((i) => ({ space, id: i.id, deleted: true })) };
	return { undo, below, kept: children === "inbox" };
}

/** Sorting entries of the workspace `space`, each time with a notice that takes it back. */
export function useTriageActions(space: string) {
	const { t } = useT();
	const last = useRef<Undo | null>(null);
	const repoHere = () => replica(space).repo;
	const done = (label: string, u: Undo) => {
		last.current = u;
		notify.undo(label, () => {
			revert(u);
			last.current = null;
		});
	};
	const short = (i: Item) => {
		const name = titleOf(i, t);
		return name.length > TITLE_MAX ? `${name.slice(0, TITLE_MAX - 1)}…` : name;
	};
	return {
		giveType(notes: Item[], type: string) {
			const repo = repoHere();
			const name = repo.index().typeName(type);
			for (const i of notes) repo.setType(i.id, type);
			done(
				notes.length > 1
					? t("triage.typedMany", { count: notes.length, name })
					: t("triage.typedOne", { title: short(notes[0]!), name }),
				{ steps: notes.map((i) => ({ space, id: i.id, type: i.type })) },
			);
		},
		place(list: Item[], parent: string) {
			const repo = repoHere();
			const placed = list.filter((i) => repo.place(i.id, parent));
			if (!placed.length) return;
			rememberPlace(parent);
			const where = repo.index().get(parent)?.title ?? "";
			done(
				placed.length > 1
					? t("triage.placedMany", { count: placed.length, title: where })
					: t("triage.placedOne", { title: short(placed[0]!), place: where }),
				{ steps: placed.map((i) => ({ space, id: i.id, place: i.place ?? null })) },
			);
		},
		/** Whether it happened: false when cancelled. */
		async trash(list: Item[]) {
			const trashed = await trash(space, list, t);
			if (!trashed) return false;
			const { below, kept } = trashed;
			const key = kept ? "triage.trashedKeep" : "triage.trashed";
			done(
				list.length > 1
					? t(`${key}Many`, { count: kept ? list.length : list.length + below })
					: t(key, { count: below, title: short(list[0]!) }),
				trashed.undo,
			);
			return true;
		},
		/** Takes back the last one, as its notice offers. */
		undo() {
			if (!last.current) return;
			revert(last.current);
			last.current = null;
		},
	};
}

/** The dialogs that ask for a place and a type for entries of the workspace `space`. `after`: one was given. */
export function usePickers(
	space: string,
	{ place, giveType }: Pick<ReturnType<typeof useTriageActions>, "place" | "giveType">,
	after?: () => void,
) {
	const [placing, setPlacing] = useState<Item[] | null>(null);
	const [typing, setTyping] = useState<Item[] | null>(null);
	// nothing to ask for (a file has no type): no dialog, which would keep the keys from the list
	const some = (list: Item[] | null) => (list?.length ? list : null);
	const node = space && (placing || typing) && (
		<SpaceScope id={space}>
			{placing && (
				<PlacePicker
					list={placing}
					onClose={() => setPlacing(null)}
					onPick={(p) => {
						place(placing, p);
						setPlacing(null);
						after?.();
					}}
				/>
			)}
			{typing && (
				<TypePicker
					current={typing.length === 1 ? typing[0]!.type : null}
					onClose={() => setTyping(null)}
					onPick={(type) => {
						giveType(typing, type);
						setTyping(null);
						after?.();
					}}
				/>
			)}
		</SpaceScope>
	);
	return {
		node,
		placing,
		typing,
		setPlacing: (list: Item[] | null) => setPlacing(some(list)),
		setTyping: (list: Item[] | null) => setTyping(some(list)),
	};
}

/** Choose a type by keyboard: type to filter, arrows, Enter, 1–9; "New type …" at the end. */
function TypePicker({
	current,
	onPick,
	onClose,
}: {
	current: string | null;
	onPick: (id: string) => void;
	onClose: () => void;
}) {
	const { t } = useT();
	const repo = useRepo();
	const ix = repo.index();
	const [q, setQ] = useState("");
	const [sel, setSel] = useState(0);
	// "New type …" without a name: the field asks for one
	const [naming, setNaming] = useState(false);
	const field = useRef<HTMLInputElement>(null);
	const types = ix
		.typesByName()
		.filter((type) => !q.trim() || type.schema.name.toLowerCase().includes(titleKey(q)));
	const exact = types.some((type) => type.schema.name.toLowerCase() === titleKey(q));
	const rows: { id?: string; create?: string }[] = [
		...types.map((type) => ({ id: type.id })),
		{ create: q.trim() && !exact ? q.trim() : "" },
	];
	const pick = (row?: (typeof rows)[number]) => {
		if (!row) return;
		if (row.id) return onPick(row.id);
		const name = row.create?.trim();
		if (name) onPick(createType(name, repo));
		else {
			setNaming(true);
			field.current?.focus();
		}
	};
	return (
		<Dialog onClose={onClose} title={t("triage.chooseType")}>
			<Input
				autoFocus
				className="mb-2"
				onChange={(e) => {
					setQ(e.target.value);
					setSel(0);
				}}
				onKeyDown={(e) => {
					if (moveOnArrow(e, rows.length, setSel)) return;
					if (e.key === "Enter") {
						e.preventDefault();
						pick(naming && q.trim() ? { create: q } : rows[sel]);
					} else if (!q && /^[1-9]$/.test(e.key) && rows[Number(e.key) - 1]?.id) {
						e.preventDefault();
						pick(rows[Number(e.key) - 1]);
					}
				}}
				placeholder={naming ? t("types.new") : t("triage.typeFilter")}
				ref={field}
				value={q}
			/>
			<div className="flex flex-col" role="listbox">
				{rows.map((row, n) => {
					const type = row.id ? ix.types.get(row.id) : undefined;
					return (
						<Button
							aria-selected={n === sel}
							className={cn(
								"flex items-center gap-2 rounded-lg px-2 py-1.5 text-left text-sm",
								n === sel && "bg-selected",
								!row.id && "mt-1 border-t border-line pt-2",
							)}
							key={row.id ?? "new"}
							onClick={() => pick(row)}
							onMouseEnter={() => setSel(n)}
							role="option"
							variant="plain"
						>
							{type ? (
								<TypeGlyph schema={type.schema} size={15} />
							) : (
								<Plus className="text-muted-foreground" size={15} />
							)}
							<span className="min-w-0 flex-1 truncate">
								{type
									? type.schema.name
									: row.create
										? t("triage.newTypeNamed", { name: row.create })
										: t("triage.newType")}
							</span>
							{type && row.id === current && <Check className="text-ok" size={14} />}
							{type && n < 9 && !q && <Kbd>{n + 1}</Kbd>}
						</Button>
					);
				})}
			</div>
		</Dialog>
	);
}
