// Ids are unique within a workspace only, so an inbox entry is keyed "<workspace>/<id>".

import type { Index } from "@orbis/core/graph";
import { inboxSince } from "@orbis/core/inbox";
import { type Item, SETTINGS_ID } from "@orbis/core/model";
import { laterItems } from "@orbis/core/placement";
import { replica, type Space, shownSpaces, useAccounts } from "../accounts";
import { isBlank } from "../actions";
import { createStore } from "../lib/store";
import { findEntries } from "./queries";
import { useReplicas } from "./Spaces";
import { narrow } from "./space-choice";
import { KEYS, readJSON, writeJSON } from "./storage";

export interface InboxEntry {
	key: string;
	space: string;
	item: Item;
	/** Since when it lies there. */
	since: number;
}

export const entryKey = (space: string, id: string) => `${space}/${id}`;

/** The panel's own choice among the workspaces shown (null: all of them), remembered on this device. */
const spaceFilter = createStore<string[] | null>(readJSON(KEYS.inboxSpaces, null));
export function setInboxSpaces(ids: string[] | null) {
	spaceFilter.set(ids);
	writeJSON(KEYS.inboxSpaces, ids);
}

/** The workspaces the panel lists, and the choice that made them. */
export function useInboxSpaces() {
	const { shown } = useAccounts();
	return narrow(shown, spaceFilter.use());
}

/** An entry asked for in a workspace the choice leaves out: all are listed again. */
function reveal(at?: string) {
	const { only } = narrow(shownSpaces(), spaceFilter.get());
	if (at && only && !only.some((id) => at.startsWith(`${id}/`))) setInboxSpaces(null);
}

/** What waits in the workspaces shown, or in `spaces`. */
export function useInboxItems(spaces?: Space[]): InboxEntry[] {
	return useEntries((ix) => findEntries({ where: { inbox: true } }, ix).items, spaces);
}

/** Set aside with "Back tomorrow", out of the inbox until tomorrow. */
export function useLaterItems(spaces?: Space[]): InboxEntry[] {
	return useEntries((ix) => laterItems(ix), spaces);
}

/** The workspace a new note goes to: the only one of `spaces` (those shown), else the last chosen of them. */
export function captureSpace(spaces = shownSpaces()): string | undefined {
	if (spaces.length === 1) return spaces[0]!.id;
	const last = readJSON(KEYS.captureSpace, "");
	return (spaces.find((s) => s.id === last) ?? spaces[0])?.id;
}

/** The new note while the panel shows it: left empty, it goes. */
const draft = createStore<{ space: string; id: string } | null>(null);
export const useDraftKey = () => {
	const note = draft.use();
	return note ? entryKey(note.space, note.id) : undefined;
};

/** From the open panel a new note goes to one of the workspaces it lists. */
const noteSpace = () =>
	captureSpace(shelf.get().open ? narrow(shownSpaces(), spaceFilter.get()).spaces : undefined);

/**
 * A new empty note in the inbox, open in the panel (in workspace `space`, else the one notes go to).
 * It stays in the inbox with whatever type and place it gets, until checked off. One still empty is
 * taken again, the caret back in its title, so clicking twice makes no second.
 */
export function newNote(space = noteSpace()) {
	if (!space) return;
	const { repo } = replica(space);
	const open = draft.get();
	if (open?.space === space && isBlank(repo, open.id)) {
		openShelf(entryKey(space, open.id));
		requestAnimationFrame(() =>
			document.querySelector<HTMLElement>("[data-shelf-panel] article textarea")?.focus(),
		);
		return;
	}
	dropDraft();
	const id = repo.create({ title: "", type: null, inbox: Date.now() });
	draft.set({ space, id });
	openShelf(entryKey(space, id));
}

/** The panel leaves the new note: left empty and not pinned, it goes. The item follows its text a moment later. */
export function dropDraft() {
	const note = draft.get();
	if (!note) return;
	draft.set(null);
	setTimeout(() => {
		const { repo } = replica(note.space);
		if (isBlank(repo, note.id) && !repo.get(note.id)!.pinned) repo.remove(note.id);
	});
}

/** `pick`'s items across `spaces` (none given: those shown), newest first. A workspace without its settings item is skipped. */
function useEntries(pick: (ix: Index) => Item[], spaces?: Space[]): InboxEntry[] {
	const { shown } = useAccounts();
	const from = spaces ?? shown;
	const repos = useReplicas(from.map((s) => s.id));
	return from
		.flatMap((s, n) => {
			const spaceRepo = repos[n]!;
			if (!spaceRepo.get(SETTINGS_ID)) return [];
			const ix = spaceRepo.index();
			return pick(ix).map((item) => ({
				key: entryKey(s.id, item.id),
				space: s.id,
				item,
				since: inboxSince(item, ix.me),
			}));
		})
		.sort((a, b) => b.since - a.since || b.item.created - a.item.created);
}

/**
 * The inbox panel, open at `at` (an entry key; none: the first waiting). The open panel is a
 * history step, so Back closes it instead of leaving the app on a phone. On Home that step is
 * "#/inbox", elsewhere the page's own address once more.
 */
const shelf = createStore<{ open: boolean; at?: string }>({ open: false });
const hashPath = () => location.hash.split("?")[0];
const onInbox = () => hashPath() === "#/inbox";
const onToday = () => ["", "#", "#/"].includes(hashPath()!);
const addressAt = () =>
	new URLSearchParams(location.hash.split("?")[1] ?? "").get("at") ?? undefined;

export function openShelf(at?: string) {
	reveal(at);
	const s = shelf.get();
	if (!onInbox() && !s.open) {
		if (onToday()) {
			location.hash = "#/inbox";
			history.replaceState({ ...history.state, shelf: true }, "");
		} else history.pushState({ ...history.state, shelf: true }, "");
	}
	shelf.set({ open: true, at });
}

/** Keeps the history step, so Back reopens the panel. For links that lead away. */
export const closeShelf = () => shelf.get().open && shelf.set({ open: false });

/** Closing by hand behaves like Back. */
export function dismissShelf() {
	if (!shelf.get().open) return;
	if (history.state?.shelf) return history.back();
	shelf.set({ open: false });
	dropDraft();
	if (onInbox()) location.replace("#/");
}

/** Follows the history step; the chosen entry stays. */
export function syncShelf() {
	const open = !!history.state?.shelf || onInbox();
	if (open === shelf.get().open) return;
	const at = open ? addressAt() : undefined;
	reveal(at);
	shelf.set({ open, at });
	if (!open) dropDraft();
}
addEventListener("popstate", syncShelf);

export const useShelf = shelf.use;
