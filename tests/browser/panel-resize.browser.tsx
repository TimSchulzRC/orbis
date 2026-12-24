// The side panel's left edge sets its width, remembered per device, and the page beside it makes
// room. Sidebar and panel have no widest width, but both edges stay on screen.
import { SYS } from "@orbis/core/presets";
import { afterEach, beforeEach, expect, test } from "vitest";
import { commands, page } from "vitest/browser";
import { cleanup, render } from "vitest-browser-react";
import { ScopeContext } from "../../packages/ui/src/scope";
import { SIDEBAR_WIDTH, Sidebar } from "../../packages/ui/src/ui/Sidebar";
import { KEYS } from "../../packages/ui/src/ui/storage";
import { Tray } from "../../packages/ui/src/ui/Tray";
import { ItemPage } from "../../packages/ui/src/views/ItemPage";
import { noFiles, noop, workspace } from "./workspace";

beforeEach(() => page.viewport(1600, 900));
afterEach(async () => {
	// closed by hand: docked, it would open again by itself in the next test
	await page.getByRole("dialog").getByRole("button", { name: "Schließen" }).click();
	cleanup();
	localStorage.clear();
	await page.viewport(1280, 900);
});

/** The page with sidebar and column as in App.tsx, and its panel opened. */
async function setup() {
	const repo = await workspace(false);
	const project = repo.create({ title: "Relaunch", type: SYS.project, pinned: "a" });
	await render(
		<ScopeContext.Provider value={{ id: "w1", repo, files: noFiles }}>
			<div style={{ display: "flex", height: 800 }}>
				<Sidebar onSearch={noop} toggle={null} />
				<div className="relative flex flex-1 flex-col" data-column>
					<main className="@container min-h-0 flex-1 overflow-y-auto">
						<ItemPage id={project} isNew={false} />
					</main>
					<Tray desktop />
				</div>
			</div>
		</ScopeContext.Provider>,
	);
	await page.getByRole("button", { name: "Verlauf" }).click();
	const panel = page.getByRole("dialog");
	await expect.element(panel).toBeVisible();
	const edge = page.getByRole("separator", { name: "Breite der rechten Spalte ändern" });
	await expect.element(edge).toBeInTheDocument();
	// slid in
	await expect.poll(() => right(panel.element())).toBe(1600);
	return { panel, edge };
}
const right = (el: Element) => Math.round(el.getBoundingClientRect().right);
const width = (el: Element) => Math.round(el.getBoundingClientRect().width);
const column = () => document.querySelector("[data-column]")!;
const aside = () => document.querySelector("[data-sidebar]")!;
async function drag(el: Element, by: number) {
	const r = el.getBoundingClientRect();
	const x = r.left + r.width / 2;
	await commands.mouse("move", x, 400);
	await commands.mouse("down");
	await commands.mouse("move", x + by, 400, { steps: 5 });
	await commands.mouse("up");
}

test("dragging the panel's edge sets its width, the page makes room, and it is kept", async () => {
	const { panel, edge } = await setup();
	expect(width(panel.element())).toBe(440);
	await drag(edge.element(), -400);
	await expect.poll(() => width(panel.element())).toBe(840);
	expect(getComputedStyle(column()).paddingRight).toBe("840px");
	expect(localStorage.getItem(KEYS.sidePanelWidth)).toBe("840");

	// the arrow key moves the edge its way: to the right, the panel gets narrower
	(edge.element() as HTMLElement).focus();
	await commands.keys("press", "ArrowRight");
	await expect.poll(() => width(panel.element())).toBe(824);
	await edge.dblClick();
	await expect.poll(() => width(panel.element())).toBe(440);

	// not narrower than usable
	await drag(edge.element(), 300);
	await expect.poll(() => width(panel.element())).toBe(280);
});

test("a stored width is used on the next start", async () => {
	localStorage.setItem(KEYS.sidePanelWidth, "700");
	const { panel } = await setup();
	expect(width(panel.element())).toBe(700);
});

test("the inbox stays centred in the window until a side column would lie over it", async () => {
	const { panel, edge } = await setup();
	const bar = () =>
		page.getByRole("region", { name: "Eingang" }).element().querySelector("[role=group]")!;
	const middle = () => right(bar()) - width(bar()) / 2;
	expect(Math.abs(middle() - 800)).toBeLessThanOrEqual(1);
	await drag(edge.element(), -400);
	await expect.poll(() => right(bar())).toBe(1600 - width(panel.element()) - 12);
	await page.getByRole("button", { name: "Schließen" }).click();
	await expect.poll(() => Math.abs(middle() - 800)).toBeLessThanOrEqual(1);
	await drag(
		page.getByRole("separator", { name: "Breite der Seitenleiste ändern" }).element(),
		600,
	);
	await expect.poll(() => Math.round(bar().getBoundingClientRect().left)).toBe(right(aside()) + 12);
	await page.getByRole("button", { name: "Verlauf" }).click();
});

test("both as wide as they go: nothing leaves the window, both edges stay in reach", async () => {
	localStorage.setItem(KEYS.sidebarWidth, "3000");
	localStorage.setItem(KEYS.sidePanelWidth, "900");
	const { panel, edge } = await setup();
	// the sidebar gives way to the panel, a strip of the page stays
	await expect.poll(() => width(aside())).toBe(1600 - 900 - 48);
	await drag(edge.element(), -690);
	await expect.poll(() => width(aside())).toBe(SIDEBAR_WIDTH.min);
	expect(width(panel.element())).toBe(1600 - SIDEBAR_WIDTH.min - 48);
	expect(right(column())).toBe(1600);
	// the inbox still opens from the strip
	const inbox = page.getByRole("button", { name: /^Eingang/ }).element();
	const box = inbox.getBoundingClientRect();
	const strip = right(aside()) + 24;
	expect(inbox.contains(document.elementFromPoint(strip, box.top + box.height / 2))).toBe(true);
	// from there the edge follows the pointer at once
	await drag(edge.element(), 300);
	await expect.poll(() => width(panel.element())).toBe(1600 - SIDEBAR_WIDTH.min - 48 - 300);
	expect(document.documentElement.scrollWidth).toBe(1600);
});
