// A row of the sidebar tree opens its page wherever it is clicked (icon, empty space), except on
// its buttons: fold (the icon of a row with entries below), "+" and "…".

import { sidebarChildren } from "@orbis/core/placement";
import { SYS } from "@orbis/core/presets";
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
	expect(page.getByRole("button", { name: "Typen", exact: true }).elements()).toHaveLength(1);
	await page.getByRole("button", { name: "Graph", exact: true }).click();
	expect(location.hash).toBe("#/w/w1/graph");
});

test("the + next to Typen opens a new type for this workspace", async () => {
	await setup();
	await page.getByRole("button", { name: "Neuer Typ", exact: true }).click({ force: true });
	expect(newTypeOpen()).toBe("w1");
	closeNewType();
});

test('a type\'s pencil in the sidebar opens "Typ bearbeiten" in one click, over the page that is open', async () => {
	const { repo, href } = await setup();
	location.hash = href;
	const plural = repo.index().typePlural(SYS.task);
	const heading = page.getByRole("button", { name: "Typen", exact: true });
	if (heading.element().getAttribute("aria-expanded") === "false") await heading.click();
	const row = page
		.getByRole("navigation", { name: "Typen", exact: true })
		.getByRole("link", { name: plural, exact: true })
		.element().parentElement!;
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
	await userEvent.hover(page.getByRole("button", { name: "Typen", exact: true }));
	await expect.poll(room).toBe(0);
	// by keys they come: from the name on to "+"
	await userEvent.keyboard("{Tab}");
	await expect.poll(room).toBeGreaterThan(0);
});

test("a pinned type is a tile above the notes and stays in Types; a right click pins and unpins it", async () => {
	const { repo } = await setup();
	const tiles = () =>
		page
			.getByRole("navigation", { name: "Angeheftete Typen" })
			.getByRole("link")
			.elements()
			.map((a) => a.getAttribute("aria-label"));
	const plural = (id: string) => repo.index().typePlural(id);
	const pinned = [SYS.project, SYS.task, SYS.person, SYS.book].map(plural);
	expect(tiles()).toEqual(pinned);
	const heading = page.getByRole("button", { name: "Typen", exact: true });
	if (heading.element().getAttribute("aria-expanded") === "false") await heading.click();
	const list = page.getByRole("navigation", { name: "Typen", exact: true });
	const choose = async (link: ReturnType<typeof page.getByRole>, entry: string) => {
		await link.click({ button: "right" });
		await page.getByRole("button", { name: entry, exact: true }).click();
		await expect
			.element(page.getByRole("button", { name: /^(Anheften|Lösen)$/ }))
			.not.toBeInTheDocument();
	};
	await choose(list.getByRole("link", { name: "Dateien" }), "Anheften");
	await expect.poll(tiles).toEqual([...pinned, "Dateien"]);
	await expect.element(list.getByRole("link", { name: "Dateien" })).toBeVisible();
	await choose(page.getByRole("link", { name: "Dateien" }).first(), "Lösen");
	await expect.poll(tiles).toEqual(pinned);
	// all at once, from the menu of "Types"
	const all = list.getByRole("link").elements().length;
	const menu = page.getByRole("button", { name: "Aktionen für Typen" });
	await menu.click({ force: true });
	await page.getByRole("button", { name: "Alle anheften", exact: true }).click();
	await expect.poll(() => tiles().length).toBe(all);
	await expect.element(page.getByRole("button", { name: /^Alle / })).not.toBeInTheDocument();
	await menu.click({ force: true });
	await page.getByRole("button", { name: "Alle lösen", exact: true }).click();
	await expect.poll(() => tiles().length).toBe(0);
});
