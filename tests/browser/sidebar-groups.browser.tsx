// Below a place the sidebar tree shows the entries by type, in the order of "Types". "Group by
// type" in the menu of the workspace collects each group in one row; a type's (or the files') own menu
// hides its entries. Dragged onto an entry of another group, a row goes into it: there is no place
// between groups to reorder into.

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
	const groupByType = () =>
		choose(page.getByRole("button", { name: "Aktionen für Test" }), "Nach Typ gruppieren");
	return { repo, work, ask, tree, titles, typeRow, hide, groupByType, openTypes };
}

test("entries stand by type in the order of Types, notes without a type last", async () => {
	const { titles } = await setup();
	await expect
		.poll(titles)
		.toEqual(["Work", "Rollout", "Ask the customer", "Offer.pdf", "Report.pdf", "Status"]);
});

test("grouped by type, every group is one closed row with its number that opens into it", async () => {
	const { repo, tree, titles, groupByType } = await setup();
	const tasks = repo.index().typePlural(SYS.task);
	const projects = repo.index().typePlural(SYS.project);
	await groupByType();
	await expect.poll(titles).toEqual(["Work"]);
	const groups = [...tree.element().querySelectorAll("button[aria-expanded]")]
		.map((b) => b.textContent)
		.filter((name) => /\d$/.test(name ?? ""));
	expect(groups).toEqual([`${projects}1`, `${tasks}1`, "Dateien2", "Notizen1"]);
	const files = tree.getByRole("button", { name: "Dateien 2" });
	await expect.element(files).toHaveAttribute("aria-expanded", "false");
	await files.click();
	await expect.poll(titles).toEqual(["Work", "Offer.pdf", "Report.pdf"]);
	// one by one again
	await groupByType();
	await expect.element(files).not.toBeInTheDocument();
	await expect
		.poll(titles)
		.toEqual(["Work", "Rollout", "Ask the customer", "Offer.pdf", "Report.pdf", "Status"]);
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
