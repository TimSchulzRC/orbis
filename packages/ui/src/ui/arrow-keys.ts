import type { Dispatch, KeyboardEvent, SetStateAction } from "react";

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
