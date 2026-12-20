// Below a place the sidebar tree shows the entries by type, in the order of "Types". A type's (or
// the files') menu there collects its entries in one row or hides them. Dragged onto an entry of
// another group, a row goes into it: there is no place between groups to reorder into.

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
	/** Sets how a row of "Types" shows in the tree, with its … menu. */
	const setMode = async (name: string, mode: string) => {
		await typeRow(name).getByRole("button", { name: "Mehr" }).click({ force: true });
		await page.getByRole("button", { name: mode, exact: true }).click();
		// gone before the next: a click on "…" while the menu still fades out closes it again
		await expect.element(page.getByText("Im Baum der Seitenleiste")).not.toBeInTheDocument();
	};
	return { repo, work, ask, tree, titles, typeRow, setMode, openTypes };
}

test("entries stand by type in the order of Types, notes without a type last", async () => {
	const { titles } = await setup();
	await expect
		.poll(titles)
		.toEqual(["Work", "Rollout", "Ask the customer", "Offer.pdf", "Report.pdf", "Status"]);
});

test("files collected in one row: closed with their number, it opens into them", async () => {
	const { tree, titles, typeRow, setMode, openTypes } = await setup();
	await openTypes();
	await setMode("Dateien", "In einer Zeile sammeln");
	await expect.poll(titles).toEqual(["Work", "Rollout", "Ask the customer", "Status"]);
	const group = tree.getByRole("button", { name: "Dateien 2" });
	await expect.element(group).toHaveAttribute("aria-expanded", "false");
	// the row of Types says so
	await expect.element(typeRow("Dateien").getByLabelText("Im Baum gesammelt")).toBeVisible();
	await group.click();
	await expect
		.poll(titles)
		.toEqual(["Work", "Rollout", "Ask the customer", "Offer.pdf", "Report.pdf", "Status"]);
	// one by one again
	await setMode("Dateien", "Einzeln zeigen");
	await expect.element(group).not.toBeInTheDocument();
});

test("hidden tasks leave the tree, and the row of Types says so", async () => {
	const { repo, titles, typeRow, setMode, openTypes } = await setup();
	await openTypes();
	const tasks = repo.index().typePlural(SYS.task);
	await setMode(tasks, "Ausblenden");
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
