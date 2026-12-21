import {
	type ReactNode,
	type PointerEvent as ReactPointerEvent,
	useLayoutEffect,
	useRef,
	useState,
} from "react";
import { cn } from "../lib/utils";

/**
 * Scrolls its content sideways with a bar of its own instead of the system's: overlay scrollbars
 * (macOS, Chromium with overlay scrollbars) only show while scrolling, so a wide table looked
 * like it had nothing more to the right. The bar shows while the pointer is over the content, while
 * it scrolls sideways and while the bar is dragged, so a page of tables stays calm, and it sticks to
 * the bottom of the scrolling page while the content reaches below it, so a long table needs no
 * scrolling down to find it. Wheel, trackpad and touch still scroll the content itself.
 */
export function ScrollX({ children, className }: { children: ReactNode; className?: string }) {
	const box = useRef<HTMLDivElement>(null);
	const [m, setM] = useState({ client: 0, scroll: 0, left: 0, pad: 0 });
	/** Scrolled sideways a moment ago, or the bar is being dragged: the bar shows without hover. */
	const [scrolling, setScrolling] = useState(false);
	const [dragging, setDragging] = useState(false);
	useLayoutEffect(() => {
		const el = box.current;
		if (!el) return;
		const page = scrollParent(el);
		const measure = () => {
			const next = {
				client: el.clientWidth,
				scroll: el.scrollWidth,
				left: el.scrollLeft,
				// a sticky box stops this far above the page's bottom edge (the room for the inbox)
				pad: page ? Number.parseFloat(getComputedStyle(page).paddingBottom) || 0 : 0,
			};
			setM((m) =>
				m.client === next.client &&
				m.scroll === next.scroll &&
				m.left === next.left &&
				m.pad === next.pad
					? m
					: next,
			);
		};
		measure();
		let left = el.scrollLeft;
		let quiet: ReturnType<typeof setTimeout> | undefined;
		const scrolled = () => {
			measure();
			// only sideways: a vertical scroll of the box itself does not count
			if (el.scrollLeft === left) return;
			left = el.scrollLeft;
			setScrolling(true);
			clearTimeout(quiet);
			quiet = setTimeout(() => setScrolling(false), 1000);
		};
		el.addEventListener("scroll", scrolled, { passive: true });
		// the box's width and its content's (a column resized, rows with wider values)
		const ro = new ResizeObserver(measure);
		ro.observe(el);
		for (const child of el.children) ro.observe(child);
		return () => {
			el.removeEventListener("scroll", scrolled);
			clearTimeout(quiet);
			ro.disconnect();
		};
	}, []);
	const wider = m.scroll > m.client + 1;
	const ratio = wider ? m.client / m.scroll : 1;
	const thumb = Math.max(24, m.client * ratio);
	const max = m.scroll - m.client;
	const at = max > 0 ? (m.left / max) * (m.client - thumb) : 0;
	/** Content pixels per pixel the thumb moves. */
	const per = m.client > thumb ? max / (m.client - thumb) : 0;

	const drag = (e: ReactPointerEvent<HTMLDivElement>) => {
		const el = box.current;
		if (!el || e.button !== 0) return;
		e.preventDefault();
		const bar = e.currentTarget;
		const x = e.clientX - bar.getBoundingClientRect().left;
		// a press beside the thumb moves it there first, then the drag goes on from there
		if (x < at || x > at + thumb) el.scrollLeft = (x - thumb / 2) * per;
		const startX = e.clientX;
		const startLeft = el.scrollLeft;
		bar.setPointerCapture(e.pointerId);
		setDragging(true);
		const move = (ev: PointerEvent) => {
			el.scrollLeft = startLeft + (ev.clientX - startX) * per;
		};
		const up = () => {
			setDragging(false);
			bar.removeEventListener("pointermove", move);
			bar.removeEventListener("pointerup", up);
			bar.removeEventListener("pointercancel", up);
		};
		bar.addEventListener("pointermove", move);
		bar.addEventListener("pointerup", up);
		bar.addEventListener("pointercancel", up);
	};

	return (
		<div className={cn("group/scroll-x relative", className)}>
			<div
				className="overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
				data-slot="scroll-x"
				ref={box}
			>
				{children}
			</div>
			{wider && (
				<div
					aria-hidden
					className={cn(
						"group/bar sticky z-[3] h-2.5 touch-none transition-opacity duration-200",
						scrolling || dragging ? "opacity-100" : "opacity-0 group-hover/scroll-x:opacity-100",
					)}
					data-shown={scrolling || dragging || undefined}
					data-slot="scroll-x-bar"
					onPointerDown={drag}
					style={{ bottom: -m.pad }}
				>
					<div
						className="absolute top-0.5 h-1.5 rounded-full bg-[var(--scrollbar-thumb)] group-hover/bar:bg-[var(--scrollbar-thumb-hover)]"
						style={{ left: at, width: thumb }}
					/>
				</div>
			)}
		</div>
	);
}

/** The nearest ancestor that scrolls vertically: where the bar sticks. */
function scrollParent(el: HTMLElement): HTMLElement | null {
	for (let p = el.parentElement; p; p = p.parentElement) {
		const y = getComputedStyle(p).overflowY;
		if (y === "auto" || y === "scroll") return p;
	}
	return null;
}
