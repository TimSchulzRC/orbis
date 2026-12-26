// Dragging an entry of the calendar to another day: by mouse as the browser drags, so it can go into
// the sidebar too, by touch after holding it for a moment. At the upper and lower edge the weeks
// scroll on.

import { diffDays } from "@orbis/core/date";
import type { Item } from "@orbis/core/model";
import type { EvalCtx } from "@orbis/core/query";
import { type RefObject, useEffect, useMemo, useRef, useState } from "react";
import { useStable } from "../hooks";
import { holdStill, left, startHoldDrag } from "../lib/drag";
import { isCoarse } from "../lib/platform";
import { repo } from "../repo";
import { dateProp, draggedSpan, type Span, spanOf, writeSpan } from "./spans";

/** Where the weeks scroll on under a drag, and after how long. */
const EDGE_PX = 44;
const EDGE_MS = 250;
/** A drag that comes this far back out of there (of 1) is only passing through. */
const PASSING = 0.25;
/** Pixels a second, at the inner and at the outer end of that strip. */
const SLOW = 150;
const FAST = 1100;

export interface DayDrag {
	item: Item;
	/** The day it was taken by; an entry without a date has none. */
	from?: string;
	/** The days it would lie on, let go here. */
	to?: Span;
}

/** `dayAt`: the day under a point of the window, if one is. `moved`: an entry went to another day. */
export function useDayDrag(
	box: RefObject<HTMLDivElement | null>,
	key: string,
	ctx: EvalCtx,
	dayAt: (x: number, y: number) => string | undefined,
	moved: () => void,
) {
	const [drag, setDrag] = useState<DayDrag | null>(null);
	// what counts at the drop: the state can lag a render behind
	const now = useRef<(DayDrag & { x: number; y: number }) | null>(null);
	const show = () => setDrag(now.current && { ...now.current });

	const aim = useStable((x: number, y: number) => {
		const d = now.current;
		if (!d) return;
		d.x = x;
		d.y = y;
		const day = dayAt(x, y);
		const span = spanOf(d.item, key, ctx);
		let to: Span | undefined;
		if (day && span && d.from) to = draggedSpan(span, "move", diffDays(d.from, day));
		else if (day) to = { start: day, end: day };
		if (to?.start === d.to?.start) return;
		d.to = to;
		show();
	});
	const take = (item: Item, from: string | undefined) => {
		const d = { item, from, x: -1, y: -1 };
		now.current = d;
		// not at once: the browser breaks its drag off when the page changes in that moment
		setTimeout(() => now.current === d && show());
	};
	const end = useStable(() => {
		now.current = null;
		show();
	});
	const drop = useStable(() => {
		const d = now.current;
		end();
		if (!d?.to) return;
		const was = spanOf(d.item, key, ctx);
		if (was?.start === d.to.start) return;
		writeSpan(repo, d.item, key, d.to, ctx);
		moved();
	});

	const dragging = !!drag;
	useEffect(() => {
		if (!dragging) return;
		let frame = 0;
		let last = performance.now();
		let since = 0;
		let deepest = 0;
		const step = (at: number) => {
			frame = requestAnimationFrame(step);
			// a frame that came late does not fling them on
			const passed = Math.min(at - last, 50);
			last = at;
			const el = box.current;
			const d = now.current;
			if (!el || !d) return;
			const { top, bottom, left: x0, right } = el.getBoundingClientRect();
			const inside = d.x > x0 && d.x < right && d.y > top && d.y < bottom;
			const into = Math.max(top + EDGE_PX - d.y, d.y - (bottom - EDGE_PX)) / EDGE_PX;
			const depth = inside ? into : 0;
			if (depth <= 0 || (since < EDGE_MS && depth < deepest - PASSING)) {
				since = 0;
				deepest = 0;
			} else {
				since += passed;
				deepest = Math.max(deepest, depth);
			}
			if (since < EDGE_MS) return;
			const by = ((SLOW + (FAST - SLOW) * depth) * passed) / 1000;
			el.scrollTop += d.y < top + EDGE_PX ? -by : by;
			aim(d.x, d.y);
		};
		frame = requestAnimationFrame(step);
		return () => cancelAnimationFrame(frame);
	}, [dragging, box, aim]);

	/**
	 * Spread on an entry. `day`: the one it is listed under; without it the day under the pointer
	 * (a bar over several days moves by where it was taken), null for one without a date.
	 */
	const source = useStable((item: Item, day?: string | null) => {
		if (!dateProp(ctx.ix.schemaOf(item), key)) return { draggable: false };
		const from = (x: number, y: number) => (day === null ? undefined : (day ?? dayAt(x, y)));
		return {
			draggable: !isCoarse(),
			ref: holdStill,
			onDragStart: (e: React.DragEvent) => {
				e.dataTransfer.setData("orbis/item", item.id);
				take(item, from(e.clientX, e.clientY));
				// not onDragEnd: dropped, the entry may be gone from here, and React no longer hears it
				e.currentTarget.addEventListener("dragend", end, { once: true });
			},
			onPointerDown: (e: React.PointerEvent<HTMLElement>) => {
				const { clientX, clientY } = e;
				// a finger on a screen with a mouse: one of the two ways, not both
				if (!isCoarse()) e.currentTarget.draggable = e.pointerType === "mouse";
				startHoldDrag(e, {
					take: () => take(item, from(clientX, clientY)),
					move: aim,
					end: (dropped) => (dropped ? drop() : end()),
				});
			},
		};
	});
	/** Spread on the weeks. */
	const target = useMemo(() => {
		const over = (e: React.DragEvent) => {
			if (!now.current) return;
			e.preventDefault();
			aim(e.clientX, e.clientY);
		};
		return {
			// both: let go right after another day came under the pointer, only the first was there
			onDragEnter: over,
			onDragOver: over,
			onDragLeave: (e: React.DragEvent) => {
				if (left(e)) aim(-1, -1);
			},
			onDrop: (e: React.DragEvent) => {
				if (!now.current) return;
				e.preventDefault();
				drop();
			},
		};
	}, [aim, drop]);
	return { drag, source, target };
}
