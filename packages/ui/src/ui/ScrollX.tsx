import {
	createContext,
	type ReactNode,
	type RefObject,
	useContext,
	useEffect,
	useLayoutEffect,
	useRef,
	useState,
} from "react";
import { startPointerDrag } from "../lib/drag";
import { cn } from "../lib/utils";
import { InCard } from "./primitives";

/**
 * Scrolls its content sideways with a bar of its own instead of the system's: overlay scrollbars
 * (macOS, Chromium with overlay scrollbars) only show while scrolling, so a wide table looked
 * like it had nothing more to the right. The bar shows while the pointer is over the content, while
 * it scrolls sideways and while the bar is dragged, so a page of tables stays calm, and it sticks to
 * the bottom of the scrolling page while the content reaches below it, so a long table needs no
 * scrolling down to find it. Wheel, trackpad and touch still scroll the content itself.
 *
 * `head` is a copy of the content's first line, for the top of the scrolling page while the content
 * goes on below it: inside the box a line cannot stick to the page. It shows once the first line
 * scrolls away and moves sideways with the box.
 */
export function ScrollX({
	children,
	className,
	head,
}: {
	children: ReactNode;
	className?: string;
	head?: ReactNode;
}) {
	const box = useRef<HTMLDivElement>(null);
	const below = useContext(StuckBelow);
	const { top, height, path } = useStuck(box, !!head, below);
	const inCard = useContext(InCard);
	const [m, setM] = useState({ client: 0, scroll: 0, left: 0, pad: 0 });
	/** Scrolled sideways a moment ago, or the bar is being dragged: the bar shows without hover. */
	const [scrolling, setScrolling] = useState(false);
	const [dragging, setDragging] = useState(false);
	useEffect(() => {
		const el = box.current;
		if (!el) return;
		const measure = () => {
			const { clientWidth: client, scrollWidth: scroll, scrollLeft: left } = el;
			const page = scroll > client ? scrollParent(el) : null;
			const next = {
				client,
				scroll,
				left,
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
		let left = 0;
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
		// The box's width and its content's (a column resized, rows with wider values). It measures first
		// once the box is laid out: to ask for that here would lay out every table of a page by itself.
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

	const drag = (e: React.PointerEvent<HTMLDivElement>) => {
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
		startPointerDrag(
			e,
			(ev) => {
				el.scrollLeft = startLeft + (ev.clientX - startX) * per;
			},
			() => setDragging(false),
		);
	};

	return (
		<div className={cn("group/scroll-x relative", className)}>
			{height > 0 && (
				<div
					aria-hidden
					className={cn(
						"sticky z-[4] overflow-x-auto overflow-y-hidden shadow-[0_1px_0_0_var(--border)] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden",
						inCard ? "bg-surface" : "bg-bg",
					)}
					data-slot="scroll-x-head"
					ref={top}
					style={{ top: below + path, height, marginBottom: -height }}
				>
					{head}
				</div>
			)}
			<div
				className="overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
				data-sideways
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

/** How far below the top of the page the copy of the first line stops: what else sticks there is that high. */
export const StuckBelow = createContext(0);

/**
 * How high the copy of the first line is, 0 while none is needed: only for what reaches across the
 * top of the page. The copy and the box scroll sideways together.
 */
function useStuck(box: RefObject<HTMLDivElement | null>, on: boolean, below: number) {
	const [height, setHeight] = useState(0);
	/** How high the page's path is, where it sticks at the top of the page too (on a phone). */
	const [path, setPath] = useState(0);
	const top = useRef<HTMLDivElement>(null);
	useEffect(() => {
		const el = box.current;
		if (!el || !on) return;
		let seen: IntersectionObserver | undefined;
		// once the box is laid out, like the first measure above
		const ro = new ResizeObserver(() => {
			ro.disconnect();
			const page = scrollParent(el);
			if (!page) return;
			const path = page.querySelector<HTMLElement>(".page-bar")?.offsetHeight ?? 0;
			setPath(path);
			// only the strip above the copy counts; in percent, so it follows the page's height
			const rest = 100 * Math.max(0, 1 - (below + path) / (page.clientHeight || 1));
			seen = new IntersectionObserver(
				(entries) => {
					const line = entries.at(-1)!.isIntersecting && el.querySelector("thead");
					setHeight(line ? line.offsetHeight : 0);
				},
				{ root: page, rootMargin: `0px 0px ${-rest}% 0px` },
			);
			seen.observe(el);
		});
		ro.observe(el);
		return () => {
			ro.disconnect();
			seen?.disconnect();
		};
	}, [box, on, below]);
	useLayoutEffect(() => {
		const [a, b] = [top.current, box.current];
		if (!a || !b || !height) return;
		a.scrollLeft = b.scrollLeft;
		// Moving one sends its own scroll event a frame later. By then the other has gone on, and
		// following that event would set it back.
		let moved = { el: a, left: a.scrollLeft };
		const follow = (e: Event) => {
			const [from, to] = e.target === a ? [a, b] : [b, a];
			if (moved.el === from && moved.left === from.scrollLeft) return;
			to.scrollLeft = from.scrollLeft;
			moved = { el: to, left: to.scrollLeft };
		};
		a.addEventListener("scroll", follow, { passive: true });
		b.addEventListener("scroll", follow, { passive: true });
		return () => {
			a.removeEventListener("scroll", follow);
			b.removeEventListener("scroll", follow);
		};
	}, [box, height]);
	return { top, height, path };
}

/** The nearest ancestor that scrolls vertically: where the bar sticks. */
function scrollParent(el: HTMLElement): HTMLElement | null {
	for (let p = el.parentElement; p; p = p.parentElement) {
		const y = getComputedStyle(p).overflowY;
		if (y === "auto" || y === "scroll") return p;
	}
	return null;
}
