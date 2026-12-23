// A row of the sidebar tree opens its page wherever it is clicked (icon, empty space), except on
// its buttons: fold (the icon of a row with entries below), "+" and "…".

import { setMeta } from "@orbis/core/model";
import { sidebarChildren } from "@orbis/core/placement";
import { SYS } from "@orbis/core/setup";
import { afterEach, expect, test } from "vitest";
import { page, userEvent } from "vitest/browser";
import { cleanup, render } from "vitest-browser-react";
import type { Space } from "../../packages/ui/src/accounts";
import { ScopeContext } from "../../packages/ui/src/scope";
import { SpaceTree } from "../../packages/ui/src/ui/Sidebar";
import { closeSettings, settingsOpen } from "../../packages/ui/src/ui/settings-open";
import {
	closeNewType,
	closeTypeEditor,
	newTypeOpen,
	typeEditing,
} from "../../packages/ui/src/ui/type-edit";
import { noFiles, workspace } from "./workspace";

afterEach(() => {
	cleanup();
	location.hash = "";
});

async function setup() {
	const repo = await workspace();
	const ix = repo.index();
	// a pinned item with children: its fold button is visible
	const item = repo
		.live()
		.find((i) => i.pinned && i.title && sidebarChildren(i.id, ix, []).length)!;
	await render(
		<ScopeContext.Provider value={{ id: "w1", repo, files: noFiles }}>
			<div style={{ width: 256 }}>
				<SpaceTree space={{ id: "w1", name: "Test" } as Space} />
			</div>
		</ScopeContext.Provider>,
	);
	const link = page.getByRole("link", { name: item.title });
	const row = link.element().parentElement!;
	return { repo, item, link, row, href: `#/w/w1/i/${item.id}` };
}

/** The workspace's "…" takes room on hover only: over its name first, then a click on it. */
const openSpaceMenu = async () => {
	await page.getByRole("button", { name: "Test", exact: true }).hover();
	await page.getByRole("button", { name: "Aktionen für Test" }).click();
};

/** Negative `x` counts from the row's right edge. */
const clickAt = (row: HTMLElement, x: number) => {
	const r = row.getBoundingClientRect();
	return page
		.elementLocator(row)
		.click({ position: { x: x < 0 ? r.width + x : x, y: r.height / 2 } });
};

/** A click on the middle of the row's first icon. */
const clickIcon = (row: HTMLElement) => {
	const icon = row.querySelector("svg")!.getBoundingClientRect();
	return clickAt(row, icon.left - row.getBoundingClientRect().left + icon.width / 2);
};

test("a click on the icon opens the page, or folds a row with entries below", async () => {
	const { repo, row } = await setup();
	// the icon of a row with entries below turns into its fold button
	const folded = !!row.querySelector('button[aria-label="Aufklappen"]');
	await clickIcon(row);
	expect(location.hash).toBe("");
	expect(!!row.querySelector('button[aria-label="Aufklappen"]')).toBe(!folded);
	// as it was: the fold state stays for the next test
	await clickIcon(row);
	const loose = repo.create({ title: "Loose", pinned: "zz" });
	const leaf = page.getByRole("link", { name: "Loose", exact: true });
	await expect.element(leaf).toBeVisible();
	await clickIcon(leaf.element().parentElement!);
	expect(location.hash).toBe(`#/w/w1/i/${loose}`);
});

test("a click on the empty space at the end opens the page", async () => {
	const { item, row, href } = await setup();
	// a short title leaves room between it and the buttons; the room left of the buttons
	const more = page
		.elementLocator(row)
		.getByRole("button", { name: "Mehr" })
		.element()
		.getBoundingClientRect();
	const r = row.getBoundingClientRect();
	expect(item.title.length).toBeGreaterThan(0);
	await clickAt(row, -(r.right - more.left) - 4);
	expect(location.hash).toBe(href);
});

test("the fold and … buttons do not open the page", async () => {
	const { row } = await setup();
	for (const name of ["Zuklappen", "Mehr"]) {
		location.hash = "";
		const button = row.querySelector(`button[aria-label="${name}"]`)!;
		await page.elementLocator(button).click({ force: true });
		expect(location.hash).toBe("");
	}
	// the fold button did its own job: the row is folded
	expect(row.querySelector('button[aria-label="Aufklappen"]')).not.toBeNull();
});

test("the workspace's … menu opens its settings in the settings dialog", async () => {
	await setup();
	await openSpaceMenu();
	await page.getByRole("button", { name: "Workspace-Einstellungen", exact: true }).click();
	expect(settingsOpen()).toMatchObject({ space: "w1" });
	closeSettings();
});

test("the workspace's … menu leads to the graph and no longer to a types page", async () => {
	await setup();
	await openSpaceMenu();
	await expect.element(page.getByRole("button", { name: "Graph", exact: true })).toBeVisible();
	// only the label that folds the types
	expect(page.getByRole("button", { name: "Weitere Typen", exact: true }).elements()).toHaveLength(
		1,
	);
	await page.getByRole("button", { name: "Graph", exact: true }).click();
	expect(location.hash).toBe("#/w/w1/graph");
});

test("the … next to Typen opens a new type for this workspace", async () => {
	await setup();
	await page.getByRole("button", { name: "Aktionen für Typen" }).click({ force: true });
	await page.getByRole("button", { name: "Neuer Typ", exact: true }).click();
	expect(newTypeOpen()).toBe("w1");
	closeNewType();
});

test("the … next to Typen brings back a deleted default type", async () => {
	const { repo } = await setup();
	repo.change(SYS.task, (d) => setMeta(d, { deleted: true }));
	await expect.poll(() => repo.get(SYS.task)?.deleted).toBe(true);
	await page.getByRole("button", { name: "Aktionen für Typen" }).click({ force: true });
	await page.getByRole("button", { name: "Standardtypen wiederherstellen", exact: true }).click();
	await expect.poll(() => repo.get(SYS.task)?.deleted).toBe(false);
});

test('a type\'s pencil in the sidebar opens "Typ bearbeiten" in one click, over the page that is open', async () => {
	const { repo, href } = await setup();
	location.hash = href;
	const plural = repo.index().typePlural(SYS.task);
	const row = page.getByRole("link", { name: plural, exact: true }).element().parentElement!;
	await page
		.elementLocator(row)
		.getByRole("button", { name: "Typ bearbeiten", exact: true })
		.click({ force: true });
	expect(location.hash).toBe(href);
	expect(typeEditing()).toEqual({ id: SYS.task, space: "w1" });
	closeTypeEditor();
});

test("the workspace's + and … go again after a click on its name, once the mouse leaves", async () => {
	await setup();
	const name = page.getByRole("button", { name: "Test", exact: true });
	const more = page.getByRole("button", { name: "Aktionen für Test" });
	// the room they take: none while hidden
	const room = () => more.element().parentElement!.parentElement!.getBoundingClientRect().width;
	expect(room()).toBe(0);
	await name.click();
	await name.click();
	expect(room()).toBeGreaterThan(0);
	// elsewhere: over "Types" further down
	await userEvent.hover(page.getByRole("button", { name: "Weitere Typen", exact: true }));
	await expect.poll(room).toBe(0);
	// by keys they come: from the name on to "+"
	await userEvent.keyboard("{Tab}");
	await expect.poll(room).toBeGreaterThan(0);
});

test("the … of a type, a right click on it and the … on its page are one menu, which pins it", async () => {
	const { repo } = await setup();
	const plural = repo.index().typePlural(SYS.card);
	const heading = page.getByRole("button", { name: "Weitere Typen", exact: true });
	if (heading.element().getAttribute("aria-expanded") === "false") await heading.click();
	const nav = page.getByRole("navigation", { name: "Typen" });
	const row = (name: string) =>
		page.elementLocator(page.getByRole("link", { name, exact: true }).element().parentElement!);
	const entries = async () => {
		const pin = page.getByRole("button", { name: /^(Anheften|Lösen)$/ });
		await expect.element(pin).toBeVisible();
		return [...pin.element().parentElement!.querySelectorAll("button")].map((b) => b.textContent);
	};
	const closed = () =>
		expect
			.element(page.getByRole("button", { name: /^(Anheften|Lösen)$/ }))
			.not.toBeInTheDocument();
	await row(plural).getByRole("button", { name: "Mehr" }).click({ force: true });
	const all = ["Anheften", "Typ bearbeiten", "Im Baum ausblenden"];
	expect(await entries()).toEqual(all);
	await userEvent.keyboard("{Escape}");
	await closed();
	await row(plural).click({ button: "right" });
	expect(await entries()).toEqual(all);
	await page.getByRole("button", { name: "Anheften", exact: true }).click();
	await closed();
	expect(repo.get(SYS.card)!.pinned).toBeTruthy();
	expect(nav.getByRole("link", { name: plural, exact: true }).query()).toBeNull();
	// pinned the same menu, now to unpin
	await row(plural).click({ button: "right" });
	expect(await entries()).toEqual(["Lösen", ...all.slice(1)]);
	await page.getByRole("button", { name: "Lösen", exact: true }).click();
	await closed();
	await expect.element(nav.getByRole("link", { name: plural, exact: true })).toBeVisible();
	// the files too, without a type to edit
	await row("Dateien").click({ button: "right" });
	expect(await entries()).toEqual(["Anheften", "Im Baum ausblenden"]);
	await page.getByRole("button", { name: "Anheften", exact: true }).click();
	await closed();
	expect(nav.getByRole("link", { name: "Dateien", exact: true }).query()).toBeNull();
	await expect.element(page.getByRole("link", { name: "Dateien", exact: true })).toBeVisible();
});

test("the types and their heading start where the pinned notes start", async () => {
	const { repo, row } = await setup();
	const heading = page.getByRole("button", { name: "Weitere Typen", exact: true });
	if (heading.element().getAttribute("aria-expanded") === "false") await heading.click();
	const left = (el: Element) => el.querySelector("svg")!.getBoundingClientRect().left;
	const link = (id: string) =>
		page.getByRole("link", { name: repo.index().typePlural(id), exact: true }).element()
			.parentElement!;
	expect(left(heading.element())).toBeCloseTo(left(row), 0);
	expect(left(link(SYS.task))).toBeCloseTo(left(row), 0);
	expect(left(link(SYS.card))).toBeCloseTo(left(row), 0);
});
