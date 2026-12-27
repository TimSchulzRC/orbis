// The sidebar's right edge sets its width (dragged or with the arrow keys), remembered per device;
// its list scrolls without a visible scrollbar, below search and home, which stay at the top, and
// fades out at an edge where more of it lies beyond.
import { afterEach, expect, test } from "vitest";
import { commands, page } from "vitest/browser";
import { cleanup } from "vitest-browser-react";
import { SIDEBAR_WIDTH, Sidebar } from "../../packages/ui/src/ui/Sidebar";
import { KEYS } from "../../packages/ui/src/ui/storage";
import { dragEdge } from "./sidebar";
import { noop, renderIn, workspace } from "./workspace";

afterEach(() => {
	cleanup();
	localStorage.removeItem(KEYS.sidebarWidth);
});

async function setup() {
	const repo = await workspace();
	await renderIn(
		repo,
		<div style={{ display: "flex", height: 400 }}>
			<Sidebar onSearch={noop} toggle={null} />
		</div>,
	);
	const handle = page.getByRole("separator", { name: "Breite der Seitenleiste ändern" });
	await expect.element(handle).toBeInTheDocument();
	const aside = handle.element().closest("aside")!;
	const nav = aside.querySelector("nav")!; // search and home
	return { handle, aside, nav, list: nav.nextElementSibling as HTMLElement };
}

test("dragging the edge sets the width and keeps it", async () => {
	const { handle, aside } = await setup();
	expect(aside.getBoundingClientRect().width).toBe(SIDEBAR_WIDTH.initial);
	await dragEdge(handle.element(), 100);
	await expect.poll(() => aside.getBoundingClientRect().width).toBe(SIDEBAR_WIDTH.initial + 100);
	expect(JSON.parse(localStorage.getItem(KEYS.sidebarWidth)!)).toBe(SIDEBAR_WIDTH.initial + 100);
	// as wide as dragged, no widest width
	await dragEdge(handle.element(), 600);
	await expect.poll(() => aside.getBoundingClientRect().width).toBe(SIDEBAR_WIDTH.initial + 700);
});

test("the edge shows a thin line while dragged", async () => {
	const { handle } = await setup();
	const el = handle.element();
	const line = () => getComputedStyle(el, "::after");
	expect(line().backgroundColor).toBe("rgba(0, 0, 0, 0)");
	const r = el.getBoundingClientRect();
	const y = r.top + r.height / 2;
	await commands.mouse("move", r.left + r.width / 2, y);
	await commands.mouse("down");
	// past the narrowest width, so the pointer leaves the edge: the line shows the drag, not a hover
	await commands.mouse("move", r.left - 200, y, { steps: 3 });
	await expect.poll(() => line().backgroundColor).not.toBe("rgba(0, 0, 0, 0)");
	expect(line().width).toBe("2px");
	await commands.mouse("up");
	await commands.mouse("move", 0, 0);
	await expect.poll(() => line().backgroundColor).toBe("rgba(0, 0, 0, 0)");
});

test("arrow keys change the width, a double click resets it", async () => {
	const { handle, aside } = await setup();
	(handle.element() as HTMLElement).focus();
	await commands.keys("press", "ArrowLeft");
	await expect.poll(() => aside.getBoundingClientRect().width).toBe(SIDEBAR_WIDTH.initial - 16);
	await handle.dblClick();
	await expect.poll(() => aside.getBoundingClientRect().width).toBe(SIDEBAR_WIDTH.initial);
});

test("a stored width is used on the next start", async () => {
	localStorage.setItem(KEYS.sidebarWidth, "320");
	const { aside } = await setup();
	expect(aside.getBoundingClientRect().width).toBe(320);
});

test("the list scrolls without a scrollbar, below search and home", async () => {
	const { nav, list } = await setup();
	expect(list.scrollHeight).toBeGreaterThan(list.clientHeight);
	expect(getComputedStyle(list).scrollbarWidth).toBe("none");
	// no room taken by a scrollbar
	expect(list.offsetWidth - list.clientWidth).toBe(0);
	const top = nav.getBoundingClientRect().top;
	list.scrollTop = 200;
	await expect.poll(() => list.scrollTop).toBeGreaterThan(0);
	expect(nav.getBoundingClientRect().top).toBe(top);
});

test("the list fades out at the top and bottom only where more of it lies beyond", async () => {
	const { list } = await setup();
	const fade = () => {
		const style = getComputedStyle(list);
		return [style.getPropertyValue("--fade-top"), style.getPropertyValue("--fade-bottom")];
	};
	// at the top: more below only
	await expect.poll(fade).toEqual(["0px", "24px"]);
	list.scrollTop = list.scrollHeight;
	await expect.poll(fade).toEqual(["24px", "0px"]);
	list.scrollTop = 100;
	await expect.poll(fade).toEqual(["24px", "24px"]);
});
