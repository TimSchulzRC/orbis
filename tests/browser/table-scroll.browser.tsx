// A table wider than its place scrolls sideways with a bar of its own: it is always there, not
// only while scrolling as overlay scrollbars are, and it sticks to the bottom of the scrolling
// page (below the room kept for the inbox) while the table reaches below it.

import type { ViewTab } from "@orbis/core/model";
import { tabDef } from "@orbis/core/query";
import { SYS } from "@orbis/core/setup";
import { afterEach, expect, test } from "vitest";
import { commands } from "vitest/browser";
import { cleanup, render } from "vitest-browser-react";
import { ScopeContext } from "../../packages/ui/src/scope";
import { Results } from "../../packages/ui/src/ui/Results";
import { noFiles, workspace } from "./workspace";

afterEach(() => cleanup());

async function setup(rows: number) {
	const repo = await workspace(false);
	for (let n = 0; n < rows; n++)
		repo.create({
			title: `Project ${n + 1}`,
			type: SYS.project,
			props: { p_status: "st_planning" },
		});
	const tab: ViewTab = { id: "t", pos: "a", kind: "table" };
	await render(
		<ScopeContext.Provider value={{ id: "w1", repo, files: noFiles }}>
			{/* the app's page: it scrolls up and down and keeps 80px free for the inbox */}
			<div data-testid="page" style={{ height: 300, overflowY: "auto", paddingBottom: 80 }}>
				<div style={{ width: 320, margin: "0 40px" }}>
					<Results def={tabDef({ type: SYS.project }, tab)} look={{ key: "scroll-test", tab }} />
				</div>
			</div>
		</ScopeContext.Provider>,
	);
	await expect.poll(() => document.querySelectorAll("tr[data-id]").length).toBe(rows);
	const page = document.querySelector<HTMLElement>("[data-testid=page]")!;
	const box = document.querySelector<HTMLElement>("[data-slot=scroll-x]")!;
	const bar = () => document.querySelector<HTMLElement>("[data-slot=scroll-x-bar]");
	return { page, box, bar };
}

test("the bar is there without scrolling and moves the table when dragged", async () => {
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
		.toBeCloseTo(document.querySelector("table")!.getBoundingClientRect().bottom, 0);
});

test("a table that fits has no bar", async () => {
	const repo = await workspace(false);
	repo.create({ title: "Only", type: SYS.project });
	const tab: ViewTab = { id: "t", pos: "a", kind: "table" };
	await render(
		<ScopeContext.Provider value={{ id: "w1", repo, files: noFiles }}>
			<div style={{ width: 4000 }}>
				<Results def={tabDef({ type: SYS.project }, tab)} look={{ key: "scroll-fit", tab }} />
			</div>
		</ScopeContext.Provider>,
	);
	await expect.poll(() => document.querySelectorAll("tr[data-id]").length).toBe(1);
	expect(document.querySelector("[data-slot=scroll-x-bar]")).toBeNull();
});
