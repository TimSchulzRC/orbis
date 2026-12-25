import { useState } from "react";

/**
 * Drag and drop within one list: `onDrop(from, to)` with the ids of the row dragged and the row
 * it was dropped on.
 */
export function useDragRows(onDrop: (from: string, to: string) => void) {
	const [drag, setDrag] = useState<string | null>(null);
	const [over, setOver] = useState<string | null>(null);
	const end = () => {
		setDrag(null);
		setOver(null);
	};
	const row = (id: string) => ({
		draggable: true,
		onDragStart: (e: React.DragEvent) => {
			e.dataTransfer.setData("text/plain", id);
			e.dataTransfer.effectAllowed = "move";
			setDrag(id);
		},
		onDragEnd: end,
		onDragOver: (e: React.DragEvent) => {
			if (!drag || drag === id) return;
			e.preventDefault();
			setOver(id);
		},
		onDragLeave: () => setOver((o) => (o === id ? null : o)),
		onDrop: (e: React.DragEvent) => {
			e.preventDefault();
			if (drag && drag !== id) onDrop(drag, id);
			end();
		},
	});
	return { row, over, drag };
}
