import type { Dispatch, KeyboardEvent, SetStateAction } from "react";

/** How long letters typed one after the other count as one word, in ms. */
const WORD_PAUSE = 700;
let typed = { word: "", at: 0 };

/**
 * The keys of a menu made of MenuItems, as in every system menu: the arrows step through its entries
 * and around its ends, Home and End go there, letters go to the next entry that starts with them.
 */
export function onMenuKey(e: KeyboardEvent<HTMLElement>) {
	const now = document.activeElement;
	if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey) return;
	if (now instanceof HTMLElement && now.matches("input, textarea, select, [contenteditable]"))
		return;
	const entries = [...e.currentTarget.querySelectorAll<HTMLElement>("[data-menu-item]")];
	if (!entries.length) return;
	const at = entries.indexOf(now as HTMLElement);
	const go = (entry: HTMLElement | undefined) => {
		e.preventDefault();
		entry?.focus();
	};
	if (e.key === "ArrowDown") go(entries[(at + 1) % entries.length]);
	else if (e.key === "ArrowUp") go(entries.at(at <= 0 ? -1 : at - 1));
	else if (e.key === "Home") go(entries[0]);
	else if (e.key === "End") go(entries.at(-1));
	else if (e.key.length === 1 && e.key !== " ") {
		const going = e.timeStamp - typed.at < WORD_PAUSE;
		typed = { word: (going ? typed.word : "") + e.key.toLowerCase(), at: e.timeStamp };
		// a new word starts at the next entry, a longer one may stay where it is
		const from = at + (going ? 0 : 1);
		const next = [...entries.slice(from), ...entries.slice(0, from)];
		go(next.find((x) => x.textContent.trim().toLowerCase().startsWith(typed.word)));
	}
}

/**
 * For a field above a list of `count` rows: the arrow keys move the highlighted row (`setSel`).
 * Tells whether the key was one of them.
 */
export function moveOnArrow(
	e: KeyboardEvent,
	count: number,
	setSel: Dispatch<SetStateAction<number>>,
): boolean {
	if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return false;
	e.preventDefault();
	const step = e.key === "ArrowDown" ? 1 : -1;
	const last = count - 1;
	setSel((s) => Math.max(0, Math.min(last, Math.min(last, s) + step)));
	return true;
}
