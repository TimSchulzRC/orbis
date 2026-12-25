// Below a place the sidebar tree shows the notes without a type first, then each type, in the
// order of "Types", each under a faint heading that folds it, and a faint line from an open row's
// icon down past its last entry and that entry's own, with a short curved branch to each heading.
// A type's (or the files') menu in "Types" hides its entries. Dragged onto an entry of another
// type, a row goes into it: there is no place between types to reorder into. The lines can be
// turned off in the settings ("Appearance").

import { SYS } from "@orbis/core/setup";
import { afterEach, expect, test } from "vitest";
import { page, userEvent } from "vitest/browser";
import { cleanup, render } from "vitest-browser-react";
import type { Space } from "../../packages/ui/src/accounts";
import { ScopeContext } from "../../packages/ui/src/scope";
import { SpaceTree } from "../../packages/ui/src/ui/SpaceTree";
import { setTreeLines } from "../../packages/ui/src/ui/tree-lines";
import { noFiles, workspace } from "./workspace";

afterEach(() => {
	cleanup();
	setTreeLines(true);
});

async function setup() {
	const repo = await workspace(false);
	const work = repo.create({ title: "Work", pinned: "a" });
	// filed in a muddle
	repo.create({ kind: "file", title: "Offer.pdf", parent: work });
	repo.create({ title: "Status", parent: work });
	const ask = repo.create({ title: "Ask the customer", type: SYS.task, parent: work });
	repo.create({ kind: "file", title: "Report.pdf", parent: work });
	repo.create({ title: "Rollout", type: SYS.project, parent: work });
	await render(
		<ScopeContext.Provider value={{ id: "w1", repo, files: noFiles }}>
			<div style={{ width: 256 }}>
				<SpaceTree space={{ id: "w1", name: "Test" } as Space} />
			</div>
		</ScopeContext.Provider>,
	);
	const tree = page.getByRole("region", { name: "Test" });
	// the rows of the tree in order, without the type rows
	const titles = () =>
		[...tree.element().querySelectorAll("a")]
			.filter((a) => !a.closest("nav"))
			.map((a) => a.textContent);
	const typeRow = (name: string) =>
		page.elementLocator(
			page
				.getByRole("navigation", { name: "Typen", exact: true })
				.getByRole("link", { name, exact: true })
				.element().parentElement!,
		);
	// "Types" stays as it was left in the test before
	const openTypes = async () => {
		if (!page.getByRole("navigation", { name: "Typen", exact: true }).query())
			await page.getByRole("button", { name: "Typen", exact: true }).click();
	};
	/** Clicks an entry of a menu opened by `opener`, and waits for the menu to go. */
	const choose = async (opener: ReturnType<typeof page.getByRole>, entry: string) => {
		await opener.click({ force: true });
		const item = page.getByRole("button", { name: entry, exact: true });
		await item.click();
		// gone before the next: a click on "…" while the menu still fades out closes it again
		await expect.element(item).not.toBeInTheDocument();
	};
	const hide = (name: string) =>
		choose(typeRow(name).getByRole("button", { name: "Mehr" }), "Im Baum ausblenden");
	return { repo, work, ask, tree, titles, typeRow, hide, openTypes };
}

test("notes without a type come first, then the types in the order of Types", async () => {
	const { titles } = await setup();
	await expect
		.poll(titles)
		.toEqual(["Work", "Status", "Rollout", "Ask the customer", "Offer.pdf", "Report.pdf"]);
});

test("the notes and each type below a place have a heading, and a line runs along an open row", async () => {
	const { repo, tree, titles } = await setup();
	const index = repo.index();
	const headings = () =>
		[...tree.element().querySelectorAll("[data-tree-heading]")].map((h) => h.textContent);
	// where a line ends: one per open row
	const guides = () => tree.element().querySelectorAll('[data-tree-guide="end"]').length;
	await expect
		.poll(headings)
		.toEqual(["Notizen", index.typePlural(SYS.project), index.typePlural(SYS.task), "Dateien"]);
	expect(guides()).toBe(1);
	// a short branch from the line to each heading, curving into the height of its name
	for (const h of tree.element().querySelectorAll("[data-tree-heading]")) {
		const line = h.querySelector("[data-tree-guide]")!.getBoundingClientRect();
		const branch = h.querySelector("[data-tree-branch]")!.getBoundingClientRect();
		const name = h.querySelector(".truncate")!.getBoundingClientRect();
		expect(branch.left).toBeCloseTo(line.left, 0);
		expect(branch.right).toBeLessThan(name.left);
		expect(branch.bottom).toBeCloseTo(name.top + name.height / 2, 0);
	}
	// a place with tasks only: a heading there too, and one more line
	const solo = repo.create({ title: "Solo", pinned: "b" });
	repo.create({ title: "Call back", type: SYS.task, parent: solo });
	await expect.poll(() => titles().at(-1)).toBe("Call back");
	expect(headings()).toHaveLength(5);
	expect(guides()).toBe(2);
	// closed: no line
	await tree.getByRole("button", { name: "Zuklappen" }).first().click();
	await expect.poll(guides).toBe(1);
});

test("turned off in the settings, no line runs along an open row, and the headings stay where they were", async () => {
	const { tree } = await setup();
	const lines = () =>
		tree.element().querySelectorAll("[data-tree-guide]").length +
		[...tree.element().querySelectorAll("[data-tree-branch]")].filter(
			(b) => getComputedStyle(b).visibility !== "hidden",
		).length;
	const name = () =>
		tree.element().querySelector("[data-tree-heading] .truncate")!.getBoundingClientRect().left;
	await expect.poll(lines).toBeGreaterThan(0);
	const before = name();
	setTreeLines(false);
	await expect.poll(lines).toBe(0);
	expect(name()).toBe(before);
	setTreeLines(true);
	await expect.poll(lines).toBeGreaterThan(0);
});

test("every row of a level starts with its icon, and the line runs to the end of the block", async () => {
	const { repo, tree, titles } = await setup();
	const plan = repo.create({ title: "Plan", pinned: "b" });
	repo.create({ title: "Draft", parent: plan });
	const last = repo.create({ title: "Later", parent: plan });
	repo.create({ title: "Someday", parent: last });
	await expect.poll(() => titles().at(-1)).toBe("Later");
	const row = (name: string) =>
		tree.getByRole("link", { name, exact: true }).element().parentElement!;
	await page.elementLocator(row("Later")).getByRole("button", { name: "Aufklappen" }).click();
	await expect.poll(() => titles().at(-1)).toBe("Someday");
	// a row with entries below and one without: their icons stand one above the other
	const left = (name: string) => row(name).querySelector("svg")!.getBoundingClientRect().left;
	expect(left("Later")).toBeCloseTo(left("Draft"), 0);
	// some room after the open "Plan", but none doubled after "Later", the last of its level
	const gaps = () => tree.element().querySelectorAll("[data-tree-gap]").length;
	expect(gaps()).toBe(2);
	// Plan's line runs past "Later" down to the end of "Someday" below it
	const end = row("Later").parentElement!.querySelector(':scope > [data-tree-guide="end"]')!;
	expect(end.getBoundingClientRect().bottom).toBeCloseTo(
		row("Someday").getBoundingClientRect().bottom,
		0,
	);
});

test("a type's heading folds its entries", async () => {
	const { repo, tree, titles } = await setup();
	const tasks = tree.getByRole("button", { name: repo.index().typePlural(SYS.task) });
	await tasks.click();
	await expect.poll(titles).toEqual(["Work", "Status", "Rollout", "Offer.pdf", "Report.pdf"]);
	await expect.element(tasks).toHaveAttribute("aria-expanded", "false");
	// the files fold too: the line ends at their heading
	const files = tree.getByRole("button", { name: "Dateien" });
	await files.click();
	await expect.poll(titles).toEqual(["Work", "Status", "Rollout"]);
	expect(files.element().querySelector('[data-tree-guide="end"]')).not.toBeNull();
	await tasks.click();
	await files.click();
	await expect
		.poll(titles)
		.toEqual(["Work", "Status", "Rollout", "Ask the customer", "Offer.pdf", "Report.pdf"]);
});

test("the plus in a type's heading adds an entry of that type below the same place", async () => {
	const { repo, work, tree, titles } = await setup();
	const index = repo.index();
	const before = new Set(repo.live().map((i) => i.id));
	const made = () => repo.live().filter((i) => !before.has(i.id));
	// also with its entries folded: they unfold, so the new one shows
	const tasks = tree.getByRole("button", { name: index.typePlural(SYS.task) });
	await tasks.click();
	await tree.getByRole("button", { name: `Neu: ${index.typeName(SYS.task)}`, exact: true }).click();
	await expect.element(tasks).toHaveAttribute("aria-expanded", "true");
	expect(made()).toMatchObject([{ type: SYS.task, place: { parent: work } }]);
	await expect.poll(titles).toContain("Ohne Titel");
	await tree.getByRole("button", { name: "Neu: Notiz", exact: true }).click();
	expect(made()).toHaveLength(2);
	const note = made().find((i) => i.type !== SYS.task)!;
	expect(index.typeOf(note)).toBeNull();
	expect(note.place?.parent).toBe(work);
});

test("the plus at a row asks for the type, and adds the entry below that row", async () => {
	const { repo, tree, titles } = await setup();
	const status = repo.live().find((i) => i.title === "Status")!;
	const row = tree.getByRole("link", { name: "Status" }).element().parentElement!;
	const before = new Set(repo.live().map((i) => i.id));
	const made = () => repo.live().filter((i) => !before.has(i.id));
	await page.elementLocator(row).getByRole("button", { name: "Neue Seite darunter" }).click();
	const task = page.getByRole("button", { name: repo.index().typeName(SYS.task)!, exact: true });
	await expect.element(page.getByRole("button", { name: "Notiz", exact: true })).toBeVisible();
	expect(made()).toHaveLength(0);
	await task.click();
	expect(made()).toMatchObject([{ type: SYS.task, place: { parent: status.id } }]);
	await expect.poll(titles).toContain("Ohne Titel");
});

test("hidden tasks leave the tree, and the row of Types says so", async () => {
	const { repo, titles, typeRow, hide, openTypes } = await setup();
	await openTypes();
	const tasks = repo.index().typePlural(SYS.task);
	await hide(tasks);
	await expect.poll(titles).toEqual(["Work", "Status", "Rollout", "Offer.pdf", "Report.pdf"]);
	await expect.element(typeRow(tasks).getByLabelText("Im Baum ausgeblendet")).toBeVisible();
	expect(repo.get(SYS.task)!.schema!.tree).toBe("hide");
});

test("a task dropped on the edge of a note goes into it, it is not put among the notes", async () => {
	const { repo, ask, tree } = await setup();
	const row = (title: string) =>
		page.elementLocator(tree.getByRole("link", { name: title }).element().parentElement!);
	const box = row("Status").element().getBoundingClientRect();
	await userEvent.dragAndDrop(row("Ask the customer"), row("Status"), {
		targetPosition: { x: 120, y: box.height * 0.1 },
	});
	const status = repo.live().find((i) => i.title === "Status")!;
	await expect.poll(() => repo.get(ask)!.place?.parent).toBe(status.id);
});

test("a note dropped on a file of another group changes nothing", async () => {
	const { repo, work, tree } = await setup();
	const row = (title: string) =>
		page.elementLocator(tree.getByRole("link", { name: title }).element().parentElement!);
	const status = repo.live().find((i) => i.title === "Status")!;
	const before = repo.get(status.id)!.place;
	const box = row("Offer.pdf").element().getBoundingClientRect();
	await userEvent.dragAndDrop(row("Status"), row("Offer.pdf"), {
		targetPosition: { x: 120, y: box.height * 0.9 },
	});
	await new Promise((r) => setTimeout(r, 200));
	expect(repo.get(status.id)!.place).toEqual(before);
	expect(before?.parent).toBe(work);
});
