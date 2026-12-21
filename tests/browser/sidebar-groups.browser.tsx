// Below a place the sidebar tree shows the entries by type, in the order of "Types", each type
// under a faint heading with its name. A type's (or the files') menu in "Types" hides its entries.
// Dragged onto an entry of another type, a row goes into it: there is no place between types to
// reorder into.

import { typeRows } from "@orbis/core/placement";
import { SYS } from "@orbis/core/setup";
import { afterEach, expect, test } from "vitest";
import { page, userEvent } from "vitest/browser";
import { cleanup, render } from "vitest-browser-react";
import type { Space } from "../../packages/ui/src/accounts";
import { ScopeContext } from "../../packages/ui/src/scope";
import { SpaceTree } from "../../packages/ui/src/ui/Sidebar";
import { noFiles, workspace } from "./workspace";

afterEach(() => cleanup());

async function setup() {
	const repo = await workspace(false);
	const work = repo.create({ title: "Work", pinned: "a" });
	// filed in a muddle
	repo.create({ kind: "file", title: "Offer.pdf", parents: [work] });
	repo.create({ title: "Status", parents: [work] });
	const ask = repo.create({ title: "Ask the customer", type: SYS.task, parents: [work] });
	repo.create({ kind: "file", title: "Report.pdf", parents: [work] });
	repo.create({ title: "Rollout", type: SYS.project, parents: [work] });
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
				.getByRole("navigation", { name: "Typen" })
				.getByRole("link", { name, exact: true })
				.element().parentElement!,
		);
	// "Types" stays as it was left in the test before
	const openTypes = async () => {
		if (!page.getByRole("navigation", { name: "Typen" }).query())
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
	// the headings over the types below a place
	const headings = () =>
		[...tree.element().querySelectorAll("[data-tree-heading]")].map((h) => h.textContent);
	return { repo, work, ask, tree, titles, typeRow, hide, headings, openTypes };
}

test("entries stand by type in the order of Types, notes without a type last", async () => {
	const { titles } = await setup();
	await expect
		.poll(titles)
		.toEqual(["Work", "Rollout", "Ask the customer", "Offer.pdf", "Report.pdf", "Status"]);
});

test("each type below a place has a heading; a single type has none", async () => {
	const { repo, titles, headings } = await setup();
	const index = repo.index();
	await expect
		.poll(headings)
		.toEqual([index.typePlural(SYS.project), index.typePlural(SYS.task), "Dateien", "Notizen"]);
	// a place with tasks only: no heading there
	const solo = repo.create({ title: "Solo", pinned: "b" });
	repo.create({ title: "Call back", type: SYS.task, parents: [solo] });
	await expect.poll(() => titles().at(-1)).toBe("Call back");
	expect(headings()).toHaveLength(4);
});

test("a heading folds its type; the others stay", async () => {
	const { tree, titles } = await setup();
	const files = tree.getByRole("button", { name: "Dateien", exact: true });
	await expect.element(files).toHaveAttribute("aria-expanded", "true");
	await files.click();
	await expect.poll(titles).toEqual(["Work", "Rollout", "Ask the customer", "Status"]);
	await expect.element(files).toHaveAttribute("aria-expanded", "false");
	await files.click();
	await expect
		.poll(titles)
		.toEqual(["Work", "Rollout", "Ask the customer", "Offer.pdf", "Report.pdf", "Status"]);
});

test("a heading dragged onto another moves its type there, as in Types; the notes stay last", async () => {
	const { repo, tree, titles } = await setup();
	const heading = (name: string) => tree.getByRole("button", { name, exact: true });
	const projects = repo.index().typePlural(SYS.project);
	// files onto the top half of the projects: first
	await userEvent.dragAndDrop(heading("Dateien"), heading(projects), {
		targetPosition: { x: 60, y: 2 },
	});
	await expect
		.poll(titles)
		.toEqual(["Work", "Offer.pdf", "Report.pdf", "Rollout", "Ask the customer", "Status"]);
	expect(typeRows(repo.index())[0]).toBe("files");
	// the projects onto the notes: last of the types, still before the notes
	await userEvent.dragAndDrop(heading(projects), heading("Notizen"), {
		targetPosition: { x: 60, y: 8 },
	});
	await expect
		.poll(titles)
		.toEqual(["Work", "Offer.pdf", "Report.pdf", "Ask the customer", "Rollout", "Status"]);
});

test("an open row with entries below ends with a line before the next row of its level", async () => {
	const { repo, tree } = await setup();
	const rules = () => tree.element().querySelectorAll("[data-tree-rule]").length;
	// "Work" is the last row of the top level, nothing follows it
	await expect.poll(() => tree.getByRole("link", { name: "Status" }).query()).toBeTruthy();
	expect(rules()).toBe(0);
	repo.create({ title: "Later", pinned: "b" });
	await expect.poll(rules).toBe(1);
	// closed: no line
	await tree.getByRole("button", { name: "Zuklappen" }).first().click();
	await expect.poll(rules).toBe(0);
});

test("hidden tasks leave the tree, and the row of Types says so", async () => {
	const { repo, titles, typeRow, hide, openTypes } = await setup();
	await openTypes();
	const tasks = repo.index().typePlural(SYS.task);
	await hide(tasks);
	await expect.poll(titles).toEqual(["Work", "Rollout", "Offer.pdf", "Report.pdf", "Status"]);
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
	await expect.poll(() => Object.keys(repo.get(ask)!.parents)).toEqual([status.id]);
});

test("a note dropped on a file of another group changes nothing", async () => {
	const { repo, work, tree } = await setup();
	const row = (title: string) =>
		page.elementLocator(tree.getByRole("link", { name: title }).element().parentElement!);
	const status = repo.live().find((i) => i.title === "Status")!;
	const before = repo.get(status.id)!.parents;
	const box = row("Offer.pdf").element().getBoundingClientRect();
	await userEvent.dragAndDrop(row("Status"), row("Offer.pdf"), {
		targetPosition: { x: 120, y: box.height * 0.9 },
	});
	await new Promise((r) => setTimeout(r, 200));
	expect(repo.get(status.id)!.parents).toEqual(before);
	expect(Object.keys(before)).toEqual([work]);
});
