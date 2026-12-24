// A row of the sidebar tree opens its page wherever it is clicked (icon, empty space), except on
// its buttons: fold (the icon of a row with entries below), "+" and "…".

import { sidebarChildren } from "@orbis/core/placement";
import { SYS } from "@orbis/core/presets";
import { afterEach, expect, test, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { cleanup } from "vitest-browser-react";
import type { Space } from "../../packages/ui/src/accounts";
import { SpaceTree } from "../../packages/ui/src/ui/SpaceTree";
import { closeSettings, settingsOpen } from "../../packages/ui/src/ui/settings-open";
import { rowClass } from "../../packages/ui/src/ui/sidebar-row";
import {
	closeNewType,
	closeTypeEditor,
	newTypeOpen,
	typeEditing,
} from "../../packages/ui/src/ui/type-edit";
import { openTypes, renderTree, typeRow } from "./sidebar";
import { renderIn, workspace } from "./workspace";

vi.mock("../../packages/ui/src/ui/sidebar-row", { spy: true });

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
	await renderTree(repo);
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
	const { row, href } = await setup();
	// a short title leaves room between it and the buttons; the room left of the buttons
	const more = page
		.elementLocator(row)
		.getByRole("button", { name: "Mehr" })
		.element()
		.getBoundingClientRect();
	const r = row.getBoundingClientRect();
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

test("the workspace's … menu opens its settings in the settings dialog, and leads to the graph", async () => {
	await setup();
	await openSpaceMenu();
	await page.getByRole("button", { name: "Workspace-Einstellungen", exact: true }).click();
	expect(settingsOpen()).toMatchObject({ space: "w1" });
	closeSettings();
	await openSpaceMenu();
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
	const row = await typeRow(repo.index().typePlural(SYS.task));
	await row.getByRole("button", { name: "Typ bearbeiten", exact: true }).click({ force: true });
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
	const list = await openTypes();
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

test("another page or a change draws only the rows it concerns", async () => {
	const repo = await workspace(false);
	const loose = repo.create({ title: "Loose" });
	const top = repo.create({ title: "Top", pinned: "a" });
	const below = Array.from({ length: 30 }, (_, i) => repo.create({ title: `n${i}`, parent: top }));
	// the open workspace, so its tree marks the open page
	await renderIn(repo, <SpaceTree space={{ id: "ws", name: "Test" } as Space} />, "ws");
	await openTypes();
	const row = (title: string) => page.getByRole("link", { name: title, exact: true });
	location.hash = `#/i/${below[4]}`;
	await expect.element(row("n4")).toHaveAttribute("aria-current", "page");
	/** How many rows `change` drew. */
	const drawn = async (change: () => void) => {
		vi.mocked(rowClass).mockClear();
		change();
		await new Promise((r) => setTimeout(r, 100));
		return vi.mocked(rowClass).mock.calls.length;
	};
	expect(await drawn(() => repo.setBody(loose, "Text"))).toBe(0);
	expect(await drawn(() => repo.setTitle(below[3]!, "Renamed"))).toBeLessThan(5);
	await expect.element(row("Renamed")).toBeVisible();
	expect(await drawn(() => (location.hash = `#/i/${below[5]}`))).toBeLessThan(5);
	await expect.element(row("n5")).toHaveAttribute("aria-current", "page");
});
