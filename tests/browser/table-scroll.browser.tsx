// A table wider than its place scrolls sideways with a bar of its own: it shows while the pointer
// is over the table and while it scrolls sideways, and it sticks to the bottom of the scrolling
// page (below the room kept for the inbox) while the table reaches below it. The column names stay
// at the top of the page.

import type { ViewTab } from "@orbis/core/model";
import { SYS } from "@orbis/core/presets";
import { tabDef } from "@orbis/core/query";
import type { ReactNode } from "react";
import { afterEach, expect, test } from "vitest";
import { commands } from "vitest/browser";
import { cleanup } from "vitest-browser-react";
import { Results } from "../../packages/ui/src/ui/Results";
import { renderIn, workspace } from "./workspace";

afterEach(() => cleanup());

async function setup(rows: number, top?: ReactNode) {
	const repo = await workspace(false);
	for (let n = 0; n < rows; n++)
		repo.create({
			title: `Project ${n + 1}`,
			type: SYS.project,
			props: { p_status: "st_planning" },
		});
	const tab: ViewTab = { id: "t", pos: "a", kind: "table" };
	await renderIn(
		repo,
		// the app's page: it scrolls up and down and keeps 80px free for the inbox
		<div data-testid="page" style={{ height: 300, overflowY: "auto", paddingBottom: 80 }}>
			{top}
			<div style={{ width: 320, margin: "0 40px" }}>
				<Results def={tabDef({ type: SYS.project }, tab)} look={{ key: "scroll-test", tab }} />
			</div>
		</div>,
	);
	await expect.poll(() => document.querySelectorAll("tr[data-id]").length).toBe(rows);
	const page = document.querySelector<HTMLElement>("[data-testid=page]")!;
	const box = document.querySelector<HTMLElement>("[data-slot=scroll-x]")!;
	const bar = () => document.querySelector<HTMLElement>("[data-slot=scroll-x-bar]");
	return { page, box, bar };
}

const opacity = (el: HTMLElement) => Number(getComputedStyle(el).opacity);

test("the bar shows only over the table or while it scrolls sideways", async () => {
	const { box, bar } = await setup(2);
	await expect.poll(bar).toBeTruthy();
	await commands.mouse("move", 1, 1);
	await expect.poll(() => opacity(bar()!)).toBe(0);
	// the pointer over the table shows it, leaving hides it again
	const r = box.getBoundingClientRect();
	await commands.mouse("move", r.left + 20, r.top + 20);
	await expect.poll(() => opacity(bar()!)).toBe(1);
	await commands.mouse("move", 1, 1);
	await expect.poll(() => opacity(bar()!)).toBe(0);
	// scrolling sideways shows it without the pointer, then it fades out
	box.scrollLeft = 40;
	await expect.poll(() => opacity(bar()!)).toBe(1);
	await expect.poll(() => opacity(bar()!), { timeout: 3000 }).toBe(0);
});

test("the bar moves the table when dragged", async () => {
	const { box, bar } = await setup(2);
	expect(box.scrollWidth).toBeGreaterThan(box.clientWidth);
	await expect.poll(bar).toBeTruthy();
	const thumb = bar()!.firstElementChild!.getBoundingClientRect();
	expect(thumb.width).toBeGreaterThan(0);
	expect(thumb.width).toBeLessThan(box.clientWidth);
	const y = thumb.top + thumb.height / 2;
	await commands.mouse("move", thumb.left + 5, y);
	await commands.mouse("down");
	await commands.mouse("move", thumb.left + 5 + box.clientWidth, y, { steps: 5 });
	await commands.mouse("up");
	await expect.poll(() => box.scrollLeft).toBe(box.scrollWidth - box.clientWidth);
	// the thumb follows the table when it is scrolled some other way
	box.scrollLeft = 0;
	await expect
		.poll(() => bar()!.firstElementChild!.getBoundingClientRect().left)
		.toBe(bar()!.getBoundingClientRect().left);
});

test("a long table keeps its bar at the bottom of the page, below the inbox's room", async () => {
	const { page, bar } = await setup(20);
	await expect.poll(bar).toBeTruthy();
	const bottom = page.getBoundingClientRect().bottom;
	expect(bar()!.getBoundingClientRect().bottom).toBeCloseTo(bottom, 0);
	// at the end of the table it rests right below the last row
	page.scrollTop = page.scrollHeight;
	await expect
		.poll(() => bar()!.getBoundingClientRect().top)
		.toBeCloseTo(document.querySelector("[data-slot=table]")!.getBoundingClientRect().bottom, 0);
});

test("the column names stay at the top of the page and move sideways with the table", async () => {
	const { page, box } = await setup(20);
	const head = () => document.querySelector<HTMLElement>("[data-slot=scroll-x-head]");
	page.scrollTop = 200;
	await expect
		.poll(() => head()?.getBoundingClientRect().top)
		.toBe(page.getBoundingClientRect().top);
	expect(head()!.textContent).toBe(box.querySelector("thead")!.textContent);
	box.scrollLeft = 40;
	await expect.poll(() => head()!.scrollLeft).toBe(40);
	head()!.scrollLeft = 10;
	await expect.poll(() => box.scrollLeft).toBe(10);
	// past the last row they go with the table
	page.scrollTop = page.scrollHeight;
	await expect
		.poll(() => head()?.getBoundingClientRect().bottom ?? 0)
		.toBeLessThanOrEqual(Math.ceil(box.getBoundingClientRect().bottom));
});

test("scrolling sideways goes on smoothly while the column names stay at the top", async () => {
	const { page, box } = await setup(20);
	page.scrollTop = 200;
	await expect.poll(() => document.querySelector("[data-slot=scroll-x-head]")).toBeTruthy();
	// a little further with every frame, as a wheel or a trackpad does
	for (let n = 0; n < 10; n++) {
		box.scrollLeft += 10;
		await new Promise(requestAnimationFrame);
	}
	expect(box.scrollLeft).toBe(100);
});

test("on a phone the column names stop below the path of the page", async () => {
	const { page } = await setup(20, <div className="page-bar">Path</div>);
	page.scrollTop = 200;
	const rect = (what: string) => document.querySelector(what)?.getBoundingClientRect();
	await expect.poll(() => rect("[data-slot=scroll-x-head]")?.top).toBe(rect(".page-bar")!.bottom);
});

test("a table that fits has no bar", async () => {
	const repo = await workspace(false);
	repo.create({ title: "Only", type: SYS.project });
	const tab: ViewTab = { id: "t", pos: "a", kind: "table" };
	await renderIn(
		repo,
		<div style={{ width: 4000 }}>
			<Results def={tabDef({ type: SYS.project }, tab)} look={{ key: "scroll-fit", tab }} />
		</div>,
	);
	await expect.poll(() => document.querySelectorAll("tr[data-id]").length).toBe(1);
	expect(document.querySelector("[data-slot=scroll-x-bar]")).toBeNull();
});
