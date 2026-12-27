import { useState } from "react";
import { startPointerDrag } from "../lib/drag";
import { cn } from "../lib/utils";

/** How far an arrow key moves the edge, in px. */
const STEP = 16;

/**
 * The inner edge of a side column (its parent element): dragged, it sets the column's width. Arrow
 * keys change it in steps, a double click goes back to the default. There is no widest width; the
 * layout keeps the column inside the window, so a drag starts from the width on screen.
 */
export function ResizeHandle({
	label,
	side,
	width,
	min,
	onWidth,
	onDone,
	onReset,
	className,
}: {
	label: string;
	/** where the column is: its edge is on the other side */
	side: "left" | "right";
	width: number;
	min: number;
	/** while dragging */
	onWidth: (w: number) => void;
	onDone: (w: number) => void;
	onReset: () => void;
	className?: string;
}) {
	const [dragging, setDragging] = useState(false);
	const grow = side === "left" ? 1 : -1;
	const clamp = (w: number) => Math.max(min, Math.round(w));
	const onScreen = (el: HTMLElement) => el.parentElement!.getBoundingClientRect().width;
	return (
		<hr
			aria-label={label}
			aria-orientation="vertical"
			aria-valuemax={Math.max(window.innerWidth, width)}
			aria-valuemin={min}
			aria-valuenow={width}
			// a thin line over the border, shown after a short hover so passing the mouse by doesn't flash it
			className={cn(
				"absolute inset-y-0 z-20 h-auto w-2 cursor-col-resize touch-none border-0 outline-none after:absolute after:inset-y-0 after:left-1/2 after:w-0.5 after:-translate-x-1/2 after:transition-colors after:duration-150 hover:after:bg-muted-foreground/35 hover:after:delay-150 focus-visible:after:bg-focus focus-visible:after:delay-0 data-dragging:after:bg-muted-foreground/60 data-dragging:after:delay-0",
				side === "left" ? "-right-1" : "-left-1",
				className,
			)}
			data-dragging={dragging || undefined}
			onDoubleClick={onReset}
			onKeyDown={(e) => {
				const step = e.key === "ArrowLeft" ? -STEP : e.key === "ArrowRight" ? STEP : 0;
				if (!step) return;
				e.preventDefault();
				onDone(clamp(onScreen(e.currentTarget) + step * grow));
			}}
			onPointerDown={(e) => {
				if (e.button !== 0) return;
				e.preventDefault();
				// also over an embedded page (a PDF), which would keep the moves to itself
				e.currentTarget.setPointerCapture(e.pointerId);
				const x0 = e.clientX;
				const start = onScreen(e.currentTarget);
				let w: number | null = null;
				document.body.style.cursor = "col-resize";
				document.body.dataset.resizing = "";
				setDragging(true);
				startPointerDrag(
					e,
					(ev) => {
						w = clamp(start + (ev.clientX - x0) * grow);
						onWidth(w);
					},
					() => {
						document.body.style.cursor = "";
						delete document.body.dataset.resizing;
						setDragging(false);
						if (w !== null) onDone(w);
					},
				);
			}}
			tabIndex={0}
		/>
	);
}
