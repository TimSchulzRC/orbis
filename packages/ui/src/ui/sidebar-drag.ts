// What is dragged in the sidebar. Kept outside React: it goes from one workspace's block to another.

import { META_TYPE } from "@orbis/core/model";
import { useEffect, useEffectEvent } from "react";
import { parseHash, useScopedRepo } from "../hooks";

/** An item, or a row of "Types", which only changes its place there. */
export interface DraggedEntry {
	id: string;
	/** What an item lies below (null: pinned), "types" for a row of "Types". */
	from: string | null;
	space: string;
	/** An item dragged in from the page, wherever it lies. */
	link?: boolean;
}

/** `block`: the workspace whose block is dragged to another place among the blocks. */
export const dragged: { entry: DraggedEntry | null; block: string | null } = {
	entry: null,
	block: null,
};

/** Can it go into another workspace? Items can (a move), rows of "Types" not. */
export const movable = (d: DraggedEntry | null): d is DraggedEntry =>
	!!d && d.from !== "types" && !d.link;

/**
 * The drag carries only this text. The URL the browser adds for a link is dropped, or the drag
 * would be taken as a link to open elsewhere (a new tab, a split view).
 */
export function carryText(data: DataTransfer, text: string) {
	data.clearData();
	data.setData("text/plain", text);
}

/** Nothing is dragged any more once a drag is over, wherever it was let go; then calls `end`. */
export function useDragEnd(end?: () => void) {
	const onEnd = useEffectEvent(() => end?.());
	useEffect(() => {
		const ended = () => {
			dragged.entry = null;
			dragged.block = null;
			onEnd();
		};
		addEventListener("dragend", ended);
		return () => removeEventListener("dragend", ended);
	}, []);
}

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
 * link in it: a card, a chip) can be dropped into the tree of its workspace. `here`: the
 * open workspace, which links without one mean.
 */
export function useLinkDrags(space: string, here: boolean, on: boolean) {
	const repo = useScopedRepo();
	useDragEnd();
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
			dragged.entry = { id: to.id, from: null, space, link: true };
			if (link && e.dataTransfer) carryText(e.dataTransfer, link.textContent?.trim() || item.title);
		};
		document.addEventListener("dragstart", start);
		return () => document.removeEventListener("dragstart", start);
	}, [repo, space, here, on]);
}
