// Dragging in the sidebar shows the result at once: the rows already stand as they will after the
// drop, and those that make room slide there.

import { type RefObject, useLayoutEffect, useRef, useState } from "react";

const SLIDE = "live-order";

/**
 * Whatever matches `selector` in `area` slides to its new place. Call the returned function right
 * before the change that moves it. Only drawn there (a transform): the layout has its end state at
 * once, so what the pointer is over must be told from the layout, not from the event's target.
 */
export function useSlide(area: RefObject<HTMLElement | null>, selector: string) {
	const before = useRef<Map<Element, number> | null>(null);
	useLayoutEffect(() => {
		const from = before.current;
		before.current = null;
		if (!from || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
		const moved: [Element, number][] = [];
		for (const [el, top] of from) {
			for (const a of el.getAnimations()) if (a.id === SLIDE) a.cancel();
			const box = el.getBoundingClientRect();
			if (box.height && Math.abs(top - box.top) >= 1) moved.push([el, top - box.top]);
		}
		for (const [el, by] of moved)
			el.animate([{ transform: `translateY(${by}px)` }, { transform: "none" }], {
				id: SLIDE,
				duration: 160,
				easing: "ease-out",
			});
	});
	return () => {
		before.current = new Map(
			[...(area.current?.querySelectorAll(selector) ?? [])]
				.map((el) => [el, el.getBoundingClientRect()] as const)
				// a hidden row comes from nowhere: it does not slide
				.filter(([, box]) => box.height)
				.map(([el, box]) => [el, box.top]),
		);
	};
}

/**
 * The order of a flat list while one of its rows is dragged (null: none is). Its rows carry their
 * id in `attr`, `grip` is how far below a row's top it is held. The row goes to the place where it
 * would lie nearest to the pointer. That depends on the heights only, not on the order shown, so
 * rows of any height never jump back and forth.
 */
export function useLiveOrder<E extends HTMLElement>(attr: string, grip: number) {
	const area = useRef<E>(null);
	const slide = useSlide(area, `[${attr}]`);
	const now = useRef<string[] | null>(null);
	const [order, setOrder] = useState<string[] | null>(null);
	const show = (next: string[] | null) => {
		if (next?.join() === now.current?.join()) return;
		slide();
		now.current = next;
		setOrder(next);
	};
	/** `ids`: the rows it can change places with, itself among them; returns their new order. */
	const over = (clientY: number, id: string, ids: readonly string[]): string[] => {
		const rows = [...(area.current?.querySelectorAll<HTMLElement>(`[${attr}]`) ?? [])].filter(
			(el) => ids.includes(el.getAttribute(attr)!),
		);
		const [first, second] = rows;
		if (!first) return [...ids];
		// offsets, not boxes: a row on its way is drawn elsewhere than it lies
		const parent = first.offsetParent as HTMLElement;
		const gap = second ? second.offsetTop - first.offsetTop - first.offsetHeight : 0;
		let y = parent.getBoundingClientRect().top - parent.scrollTop + first.offsetTop + grip;
		const others = rows.filter((el) => el.getAttribute(attr) !== id);
		let at = 0;
		let nearest = Math.abs(y - clientY);
		others.forEach((el, i) => {
			y += el.offsetHeight + gap;
			if (Math.abs(y - clientY) >= nearest) return;
			nearest = Math.abs(y - clientY);
			at = i + 1;
		});
		const next = others.map((el) => el.getAttribute(attr)!);
		next.splice(at, 0, id);
		show(next);
		return next;
	};
	return { area, order, over, reset: () => show(null) };
}

/** Did the drag really leave `el`, not only go from one element in it to another? */
export function left(e: React.DragEvent): boolean {
	if (e.currentTarget.contains(e.relatedTarget as Node | null)) return false;
	// Safari names no element it goes to
	const box = e.currentTarget.getBoundingClientRect();
	return !(
		e.clientX > box.left &&
		e.clientX < box.right &&
		e.clientY > box.top &&
		e.clientY < box.bottom
	);
}
