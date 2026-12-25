import { useState } from "react";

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

/** Calls `move` for a pressed pointer until it is let go (or the system takes it away), then `up`. */
export function startPointerDrag(move: (e: PointerEvent) => void, up: () => void) {
	const end = () => {
		removeEventListener("pointermove", move);
		removeEventListener("pointerup", end);
		removeEventListener("pointercancel", end);
		up();
	};
	addEventListener("pointermove", move);
	addEventListener("pointerup", end);
	addEventListener("pointercancel", end);
}
