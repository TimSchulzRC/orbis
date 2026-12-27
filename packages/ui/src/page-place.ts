// Where one was on a page: back and forward open it at the same place. Kept for each entry of the
// browser's history until the app reloads; without the Navigation API a page opens at its top.

import { type RefObject, useEffect, useEffectEvent, useLayoutEffect, useState } from "react";
import { itemPath } from "./hooks";

interface Place {
	top: number;
	/** The first row in view and how far below the top it stood: the rows above it may have changed. */
	row?: { id: string; nth: number; y: number };
	/** What had been scrolled sideways, by its position among such parts of the page. */
	sideways: { nth: number; left: number }[];
}

const places = new Map<string, Place>();
/** The place a page is still on its way to, while its content comes in. */
let heading: Place | undefined;

const entry = () => window.navigation?.currentEntry?.key;
/** Parts of a page that scroll sideways (a wide table, a board) carry `data-sideways`. */
const sidewaysIn = (main: HTMLElement) => main.querySelectorAll("[data-sideways]");
const rowsOf = (main: HTMLElement, id: string) =>
	main.querySelectorAll(`[data-id="${CSS.escape(id)}"]`);

/**
 * `to`: the address it is left for. The entry opened there may move in the list meanwhile (renamed, done).
 * Rows in a part that scrolls by itself (`data-scrolls`, the calendar) say nothing about the page.
 */
function placeIn(main: HTMLElement, to: string): Place {
	const edge = main.getBoundingClientRect().top;
	const row =
		main.scrollTop > 0
			? [...main.querySelectorAll<HTMLElement>("[data-id]")].find(
					(r) =>
						r.getBoundingClientRect().top >= edge &&
						!r.closest("[data-scrolls]") &&
						!to.includes(itemPath(r.dataset.id ?? "")),
				)
			: undefined;
	const id = row?.dataset.id;
	return {
		top: main.scrollTop,
		row:
			row && id
				? {
						id,
						nth: [...rowsOf(main, id)].indexOf(row),
						y: row.getBoundingClientRect().top - edge,
					}
				: undefined,
		sideways: [...sidewaysIn(main)].flatMap(({ scrollLeft: left }, nth) =>
			left ? [{ nth, left }] : [],
		),
	};
}

/** One step towards the place; tells whether the page is there. */
function moveTo(main: HTMLElement, { top, row, sideways }: Place): boolean {
	const parts = sidewaysIn(main);
	for (const { nth, left } of sideways) if (parts[nth]) parts[nth].scrollLeft = left;
	const at = row && rowsOf(main, row.id)[row.nth];
	const off = at
		? at.getBoundingClientRect().top - main.getBoundingClientRect().top - row.y
		: top - main.scrollTop;
	if (Math.abs(off) < 1) return true;
	main.scrollTop += off;
	return false;
}

/** Frames in a row at the place before it counts as reached: what is above may still grow. */
const STEADY = 5;
/** The longest a page is moved while its content comes in, in ms. */
const PATIENCE = 2000;

/** Moves the page there, also while its content comes in, unless the user scrolls or does something else. */
function bringTo(main: HTMLElement, place: Place): () => void {
	const until = performance.now() + PATIENCE;
	const listening = new AbortController();
	let frame = 0;
	let steady = 0;
	const stop = () => {
		cancelAnimationFrame(frame);
		listening.abort();
		heading = undefined;
	};
	const step = () => {
		steady = moveTo(main, place) ? steady + 1 : 0;
		if (steady >= STEADY || performance.now() > until) stop();
		else frame = requestAnimationFrame(step);
	};
	for (const act of ["wheel", "touchstart", "pointerdown", "keydown"])
		addEventListener(act, stop, { capture: true, passive: true, signal: listening.signal });
	heading = place;
	step();
	return stop;
}

/** `page`: changes when another page shows in `main`. */
export function useKeptPlace(main: RefObject<HTMLElement | null>, page: string) {
	useEffect(() => {
		const leave = (e: NavigateEvent) => {
			const key = entry();
			// replaced: the title in the address changed, the page stays
			if (key && main.current && e.navigationType !== "replace")
				places.set(key, heading ?? placeIn(main.current, e.destination.url));
		};
		window.navigation?.addEventListener("navigate", leave);
		return () => window.navigation?.removeEventListener("navigate", leave);
	}, [main]);
	// biome-ignore lint/correctness/useExhaustiveDependencies: `page` says that another one shows
	useLayoutEffect(() => {
		if (!main.current) return;
		const place = places.get(entry() ?? "");
		if (place) return bringTo(main.current, place);
		main.current.scrollTop = 0; // else a tall page starts where the one before stood
	}, [main, page]);
}

const states = new Map<string, unknown>();

/** State that comes back with the page on back and forward, and starts over on a new visit. */
export function usePageState<T>(name: string, init: T): [T, (value: T) => void] {
	const key = () => `${entry()} ${name}`;
	const [value, setValue] = useState(() => (states.has(key()) ? (states.get(key()) as T) : init));
	// on leaving: the step of the history may be another one than when the page opened
	const keep = useEffectEvent(() => void states.set(key(), value));
	useEffect(() => {
		const leave = () => keep();
		window.navigation?.addEventListener("navigate", leave);
		return () => window.navigation?.removeEventListener("navigate", leave);
	}, []);
	return [value, setValue];
}
