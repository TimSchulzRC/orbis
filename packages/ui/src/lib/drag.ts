import { useState } from "react";
import { isCoarse } from "./platform";

/**
 * Where a row takes what is dropped on it: its upper part before it, its lower part after it, the
 * narrow middle into it. So between two rows there is more room than on one.
 */
export type DropZone = "before" | "inside" | "after";
export function dropZone(y: number, height: number): DropZone {
	if (y < height * 0.36) return "before";
	if (y > height * 0.64) return "after";
	return "inside";
}

/** Did the drag really leave the element, not only go from one element in it to another? */
export function left(e: React.DragEvent): boolean {
	if (e.relatedTarget) return !e.currentTarget.contains(e.relatedTarget as Node);
	// Safari names no element it goes to
	const box = e.currentTarget.getBoundingClientRect();
	return !(
		e.clientX > box.left &&
		e.clientX < box.right &&
		e.clientY > box.top &&
		e.clientY < box.bottom
	);
}

/** Puts `entry` in the place of `onto`: taken down it goes after it, taken up before it. */
export function moveOnto<V>(list: readonly V[], entry: V, onto: V): V[] {
	const next = list.filter((x) => x !== entry);
	next.splice(list.indexOf(onto), 0, entry);
	return next;
}

/**
 * Entries of a list put in another order by dragging one onto another, whose place it takes (see
 * `moveOnto`). Spread `source` on what an entry is taken by and `target` on what it is dropped on.
 */
export function useReorder(ids: string[], onMove: (id: string, onto: string) => void) {
	const [dragged, setDragged] = useState<string | null>(null);
	const [over, setOver] = useState<string | null>(null);
	const end = () => {
		setDragged(null);
		setOver(null);
	};
	return {
		dragged,
		/** The entry the pointer is over, the dragged one itself too. */
		over,
		/** The side of this entry the dragged one would go to, while the pointer is over it. */
		landing: (id: string): "before" | "after" | undefined => {
			if (dragged === null || over !== id || dragged === id) return;
			return ids.indexOf(dragged) < ids.indexOf(id) ? "after" : "before";
		},
		/** `text`: what the drag leaves in a text it is dropped on. */
		source: (id: string, text?: string) => ({
			draggable: true,
			onDragEnd: end,
			onDragStart: (e: React.DragEvent) => {
				setDragged(id);
				e.dataTransfer.setData("orbis/order", id);
				if (!text) return;
				e.dataTransfer.setData("text/plain", text);
				e.dataTransfer.effectAllowed = "move";
			},
		}),
		target: (id: string) => ({
			onDragLeave: (e: React.DragEvent) => {
				if (left(e)) setOver(null);
			},
			onDragOver: (e: React.DragEvent) => {
				if (dragged === null) return;
				e.preventDefault();
				setOver(id);
			},
			onDrop: (e: React.DragEvent) => {
				if (dragged === null) return;
				e.preventDefault();
				end();
				if (dragged !== id) onMove(dragged, id);
			},
		}),
	};
}

/** Calls `move` for the pressed pointer until it is let go (or the system takes it away), then `up`. */
export function startPointerDrag(
	{ pointerId }: { pointerId: number },
	move: (e: PointerEvent) => void,
	up: (e: PointerEvent) => void,
) {
	// another finger is none of its business
	const go = (e: PointerEvent) => {
		if (e.pointerId === pointerId) move(e);
	};
	const end = (e: PointerEvent) => {
		if (e.pointerId !== pointerId) return;
		removeEventListener("pointermove", go);
		removeEventListener("pointerup", end);
		removeEventListener("pointercancel", end);
		up(e);
	};
	addEventListener("pointermove", go);
	addEventListener("pointerup", end);
	addEventListener("pointercancel", end);
}

/** How long a finger rests on something before it takes it along, and how far it may slip until then. */
const HOLD_MS = 300;
const SLIP_PX = 8;

/** A finger carries something: the page stays still under it. */
let carrying = false;

/** A ref for what `startHoldDrag` begins on: a browser only asks listeners that were there before the touch. */
export function holdStill(el: HTMLElement | null) {
	if (!el) return;
	const still = (e: TouchEvent) => {
		if (carrying) e.preventDefault();
	};
	el.addEventListener("touchmove", still, { passive: false });
	return () => el.removeEventListener("touchmove", still);
}

const swallow = (e: Event) => {
	e.preventDefault();
	e.stopPropagation();
};

/**
 * Dragging by touch, which the browser's own drag does not cover: a finger that rests on the pressed
 * element takes a copy of it along, one that moves at once scrolls as ever. `take` is called when it
 * begins, `move` with the finger's place, then `end`, with false where the system took the finger away.
 */
export function startHoldDrag(
	{ currentTarget: el, clientX, clientY, pointerId, pointerType }: React.PointerEvent<HTMLElement>,
	on: { take: () => void; move: (x: number, y: number) => void; end: (dropped: boolean) => void },
) {
	if (pointerType === "mouse" && !isCoarse()) return;
	let copy: HTMLElement | undefined;
	const hold = setTimeout(() => {
		copy = el.cloneNode(true) as HTMLElement;
		// above the finger, small enough to see where it goes
		copy.style.cssText = `position:fixed;inset:${clientY}px auto auto ${clientX}px;width:${Math.min(el.offsetWidth, 200)}px;transform:translate(-50%,calc(-100% - 12px));background:var(--surface);box-shadow:var(--shadow-pop);z-index:100;pointer-events:none`;
		document.body.append(copy);
		carrying = true;
		on.take();
	}, HOLD_MS);
	// a long press would open the link's menu
	addEventListener("contextmenu", swallow, true);
	startPointerDrag(
		{ pointerId },
		(e) => {
			const [dx, dy] = [e.clientX - clientX, e.clientY - clientY];
			if (!copy) {
				if (Math.hypot(dx, dy) > SLIP_PX) clearTimeout(hold);
				return;
			}
			copy.style.translate = `${dx}px ${dy}px`;
			on.move(e.clientX, e.clientY);
		},
		(e) => {
			clearTimeout(hold);
			removeEventListener("contextmenu", swallow, true);
			if (!copy) return;
			copy.remove();
			carrying = false;
			// letting go is no tap on it
			addEventListener("click", swallow, true);
			setTimeout(() => removeEventListener("click", swallow, true));
			on.end(e.type === "pointerup");
		},
	);
}
