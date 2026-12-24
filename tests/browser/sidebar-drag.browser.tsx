// Dragging into the sidebar tree, with real drags: a link to an item from the page moves
// it below the row it is dropped on, and the room between two rows is wide enough to reorder without nesting.
// Below a place a row lands where it is dropped, also among entries filed there without an order.
// While a row is dragged the tree already shows it where it would land.

import { sidebarChildren, sidebarRoots, typeRows } from "@orbis/core/placement";
import { SYS } from "@orbis/core/presets";
import { toast } from "sonner";
import { afterEach, expect, test } from "vitest";
import { commands, page, userEvent } from "vitest/browser";
import { cleanup } from "vitest-browser-react";
import { AppToaster } from "../../packages/ui/src/ui/toasts";
import { dropOn, renderTree, treeRow } from "./sidebar";
import { workspace } from "./workspace";

afterEach(async () => {
	// a failed test leaves no drag behind for the next one
	await commands.mouse("up");
	await cleanup();
	toast.dismiss();
});

async function setup() {
	const repo = await workspace(false);
	// no tiles above the notes: from the page the pointer comes to them straight from the side
	for (const type of [SYS.project, SYS.task]) repo.pin(type, false);
	const a = repo.create({ title: "Alpha", pinned: "a" });
	const b = repo.create({ title: "Beta", pinned: "b" });
	const c = repo.create({ title: "Gamma", pinned: "c" });
	const home = repo.create({ title: "Elsewhere" });
	const loose = repo.create({ title: "Loose page", parent: home });
	await renderTree(
		repo,
		<>
			<main>
				{/* as lists and paths on a page link to an item */}
				<a href={`#/w/w1/i/${loose}`}>Loose page</a>
				{/* as a board card: dragged itself, with its item's link and a URL property in it */}
				<div data-testid="card" draggable>
					<a draggable={false} href={`#/w/w1/i/${loose}`}>
						Card
					</a>
					<a draggable={false} href="https://example.com/">
						example.com
					</a>
				</div>
			</main>
			<AppToaster />
		</>,
	);
	const pinned = () => sidebarRoots(repo.index()).map((i) => i.title);
	return { repo, a, b, c, home, loose, pinned };
}

test("a link from the page dropped on a row moves the item below it, Undo puts it back", async () => {
	const { repo, a, home, loose } = await setup();
	let carried: readonly string[] = [];
	const seen = (e: DragEvent) => (carried = [...(e.dataTransfer?.types ?? [])]);
	window.addEventListener("dragstart", seen);
	await dropOn(page.getByRole("main").getByRole("link", { name: "Loose page" }), "Alpha", 0.5);
	window.removeEventListener("dragstart", seen);
	await expect.poll(() => repo.get(loose)!.place?.parent).toBe(a);
	expect(repo.get(loose)!.pinned).toBeFalsy();
	await page.getByRole("button", { name: "Rückgängig" }).click();
	await expect.poll(() => repo.get(loose)!.place?.parent).toBe(home);
	// only its text: no URL the browser would open in a new tab or split view
	expect(carried).toEqual(["text/plain"]);
});

test("a link from the page dropped between two rows is pinned there", async () => {
	const { repo, loose, home, pinned } = await setup();
	await dropOn(page.getByRole("main").getByRole("link", { name: "Loose page" }), "Beta", 0.1);
	await expect.poll(pinned).toEqual(["Alpha", "Loose page", "Beta", "Gamma"]);
	expect(repo.get(loose)!.place?.parent).toBe(home);
});

test("a row dropped a third down another row lands before it, not in it", async () => {
	const { repo, c, pinned } = await setup();
	await dropOn(treeRow("Gamma"), "Alpha", 0.3);
	await expect.poll(pinned).toEqual(["Gamma", "Alpha", "Beta"]);
	expect(repo.get(c)!.place).toBeUndefined();
});

test("a row dropped on the middle of another row goes into it", async () => {
	const { repo, a, c, pinned } = await setup();
	await dropOn(treeRow("Gamma"), "Alpha", 0.5);
	await expect.poll(() => repo.get(c)!.place?.parent).toBe(a);
	expect(pinned()).toEqual(["Alpha", "Beta"]);
});

test("a card with its item's link and a link elsewhere in it is dropped as that item", async () => {
	const { repo, a, loose } = await setup();
	await dropOn(page.getByTestId("card"), "Alpha", 0.5);
	await expect.poll(() => repo.get(loose)!.place?.parent).toBe(a);
});

test("below a place a row lands between the two it is dropped between, though none had an order", async () => {
	const { repo, a } = await setup();
	// filed below Alpha one after the other: each with the same key
	for (const title of ["One", "Two", "Three"]) repo.create({ title, parent: a });
	const below = () => sidebarChildren(a, repo.index()).map((i) => i.title);
	await expect.element(page.getByRole("link", { name: "Three" })).toBeVisible();
	// in the order of their titles, as long as no key tells them apart
	expect(below()).toEqual(["One", "Three", "Two"]);
	await dropOn(treeRow("Two"), "Three", 0.1);
	await expect.poll(below).toEqual(["One", "Two", "Three"]);
	await dropOn(treeRow("One"), "Two", 0.9);
	await expect.poll(below).toEqual(["Two", "One", "Three"]);
});

/** The titles in the tree from top to bottom, as seen (the row a drag hides is left out). */
const seen = () =>
	[...document.querySelectorAll<HTMLElement>("[data-tree-row]")]
		.filter((el) => el.offsetHeight)
		.map((el) => el.querySelector("a")!.textContent);
/** Takes a row by its middle; the returned function moves on to `at` of another one's height. */
async function pick(el: Element) {
	const middle = el.getBoundingClientRect();
	await commands.mouse("move", middle.x + 120, middle.y + middle.height / 2);
	await commands.mouse("down");
	return async (to: Element, at: number) => {
		// where it lies, not where it is drawn on its way there
		await Promise.all(document.getAnimations().map((a) => a.finished.catch(() => null)));
		const box = to.getBoundingClientRect();
		await commands.mouse("move", box.x + 120, box.y + box.height * at, { steps: 4 });
	};
}

test("while a row is dragged the others make room, and nothing is written before the drop", async () => {
	const { pinned } = await setup();
	const to = await pick(treeRow("Gamma").element());
	await to(treeRow("Alpha").element(), 0.2);
	await expect.poll(seen).toEqual(["Gamma", "Alpha", "Beta"]);
	expect(pinned()).toEqual(["Alpha", "Beta", "Gamma"]);
	// let go outside: back to where it was
	await to(page.getByTestId("card").element(), 0.5);
	await expect.poll(seen).toEqual(["Alpha", "Beta", "Gamma"]);
	await to(treeRow("Beta").element(), 0.2);
	await expect.poll(seen).toEqual(["Alpha", "Gamma", "Beta"]);
	await commands.mouse("up");
	await expect.poll(pinned).toEqual(["Alpha", "Gamma", "Beta"]);
	expect(seen()).toEqual(["Alpha", "Gamma", "Beta"]);
});

test("a row dragged to another place is shown there and gone from the one it leaves", async () => {
	const { repo, a, c, pinned } = await setup();
	for (const title of ["One", "Two"]) repo.create({ title, parent: a });
	await expect.poll(seen).toEqual(["Alpha", "One", "Two", "Beta", "Gamma"]);
	const to = await pick(treeRow("Gamma").element());
	await to(treeRow("Two").element(), 0.2);
	await expect.poll(seen).toEqual(["Alpha", "One", "Gamma", "Two", "Beta"]);
	await commands.mouse("up");
	await expect.poll(() => repo.get(c)!.place?.parent).toBe(a);
	expect(pinned()).toEqual(["Alpha", "Beta"]);
	expect(seen()).toEqual(["Alpha", "One", "Gamma", "Two", "Beta"]);
});

test("the rows keep still under a resting pointer, whatever place it is over", async () => {
	const { repo, a, b } = await setup();
	for (const title of ["One", "Two"]) repo.create({ title, parent: a });
	repo.create({ title: "Below Beta", parent: b });
	await expect.poll(() => seen().length).toBe(6);
	const tree = document.querySelector("[data-tree-row]")!.parentElement!.getBoundingClientRect();
	await pick(treeRow("Gamma").element());
	for (let y = tree.bottom - 4; y > tree.top; y -= 5) {
		await commands.mouse("move", tree.x + 120, y);
		await new Promise((r) => setTimeout(r, 30));
		const there = seen();
		await commands.mouse("move", tree.x + 121, y);
		await new Promise((r) => setTimeout(r, 30));
		expect(seen(), `at ${y}`).toEqual(there);
	}
	expect(seen()[0]).toBe("Gamma");
	await commands.mouse("up");
});

test("a type dragged in Types changes places at once", async () => {
	const { repo } = await setup();
	await page.getByRole("button", { name: "Typen", exact: true }).click();
	const nav = () => [...document.querySelectorAll<HTMLElement>("[data-type-row]")];
	const shown = () => nav().map((el) => el.dataset.typeRow!);
	await expect.poll(() => shown().length).toBe(4);
	const [first, second, third] = shown();
	const to = await pick(nav()[0]!);
	await to(nav()[2]!, 0.6);
	await expect.poll(() => shown().slice(0, 3)).toEqual([second, third, first]);
	expect(typeRows(repo.index())[0]).toBe(first);
	await commands.mouse("up");
	await expect.poll(() => typeRows(repo.index()).slice(0, 3)).toEqual([second, third, first]);
});

test("a row can go to the end of a list whose last entry is open", async () => {
	const { repo, a } = await setup();
	const one = repo.create({ title: "One", parent: a });
	const two = repo.create({ title: "Two", parent: a });
	repo.create({ title: "Deep", parent: two });
	const row = (title: string) => treeRow(title).element();
	await expect.poll(() => seen().length).toBe(5);
	await userEvent.hover(treeRow("Two"));
	row("Two").querySelector<HTMLElement>("[aria-expanded]")!.click();
	await expect.poll(seen).toEqual(["Alpha", "One", "Two", "Deep", "Beta", "Gamma"]);
	const to = await pick(row("One"));
	await to(row("Two"), 0.9);
	await expect.poll(seen).toEqual(["Alpha", "Two", "Deep", "One", "Beta", "Gamma"]);
	await commands.mouse("up");
	await expect.poll(() => sidebarChildren(a, repo.index()).map((i) => i.id)).toEqual([two, one]);
});

test("a pinned row goes next to an entry of its own that is pinned too", async () => {
	const { repo, a, b, pinned } = await setup();
	repo.place(b, a);
	await expect.poll(() => seen().length).toBe(4);
	const to = await pick(treeRow("Alpha").element());
	await to(treeRow("Alpha").element(), 0.9);
	// Beta at the top, not the one below Alpha
	const beta = [...document.querySelectorAll("[data-tree-row]")].find(
		(el) => el.getAttribute("data-tree-row") === `>${b}`,
	)!;
	await expect.poll(() => seen().length).toBe(3); // Alpha is folded
	await to(beta, 0.9);
	await commands.mouse("up");
	await expect.poll(pinned).toEqual(["Beta", "Alpha", "Gamma"]);
});
