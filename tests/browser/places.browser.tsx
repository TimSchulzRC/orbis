// Places of an entry. With more than one, "+N" in the path opens them right there, the home first
// with its path; each one can become the home or be removed, and another place added. The link
// button in the head lists them under "Teil von", and the page menu takes the entry out of each one,
// both with a notice that puts it back.
import { toast } from "sonner";
import { afterEach, expect, test } from "vitest";
import { page } from "vitest/browser";
import { cleanup, render } from "vitest-browser-react";
import { AppToaster } from "../../packages/ui/src/ui/toasts";
import { ItemPage } from "../../packages/ui/src/views/ItemPage";
import { workspace } from "./workspace";

// no notice left for the next test: closing one only hides it from the toaster on screen, the next
// test's toaster would show it again, over the page's "…"
afterEach(() => {
	cleanup();
	toast.dismiss();
});

/** The page with the notices that removing a place shows. */
const show = (id: string) =>
	render(
		<>
			<ItemPage id={id} isNew={false} />
			<AppToaster />
		</>,
	);

/** "Undo" in the notice with this text, not the one in the page head. */
const undo = (text: string) =>
	page.getByRole("listitem").filter({ hasText: text }).getByRole("button", { name: "Rückgängig" });

test("+N in the path lists the places; make home and remove work from there", async () => {
	const repo = await workspace(false);
	const customers = repo.create({ title: "Customers", pinned: "a" });
	const nord = repo.create({ title: "Customer North", parents: [customers] });
	const internal = repo.create({ title: "Internal", pinned: "b" });
	const sales = repo.create({ title: "Sales", parents: [internal] });
	const page1 = repo.create({ title: "Marketing", parents: [nord, sales] });
	await show(page1);

	// the places are no longer a section at the end of the page
	await expect.element(page.getByText("Marketing").first()).toBeVisible();
	expect(page.getByText("Bezüge").query()).toBeNull();

	await page.getByRole("button", { name: "+1" }).click();
	const places = page.getByRole("dialog").first();
	const links = places.getByRole("link");
	await expect
		.poll(() => links.elements().map((a) => a.textContent))
		.toEqual(["Customer NorthCustomers", "SalesInternal"]);
	await expect.element(places.getByText("Hauptort")).toBeVisible();

	// the second place becomes the home; the menu stays open and lists it first
	await places.getByRole("button", { name: "Mehr" }).nth(1).click();
	await page.getByRole("button", { name: "Als Hauptort" }).click();
	await expect.poll(() => repo.get(page1)!.home).toBe(sales);
	await expect
		.poll(() => links.elements().map((a) => a.textContent))
		.toEqual(["SalesInternal", "Customer NorthCustomers"]);

	// removed from one place, the page has one left and "+N" is gone
	await places.getByRole("button", { name: "Mehr" }).nth(1).click();
	await page.getByRole("button", { name: "Hier entfernen" }).click();
	await expect.poll(() => Object.keys(repo.get(page1)!.parents)).toEqual([sales]);
	expect(page.getByRole("button", { name: "+1" }).query()).toBeNull();
});

test("adding another place opens the place picker", async () => {
	const repo = await workspace(false);
	const a = repo.create({ title: "Work", pinned: "a" });
	const b = repo.create({ title: "Private", pinned: "b" });
	const id = repo.create({ title: "Note", parents: [a, b] });
	await show(id);
	await page.getByRole("button", { name: "+1" }).click();
	await page.getByRole("button", { name: "Weiteren Ort hinzufügen" }).click();
	await expect.element(page.getByRole("dialog")).toBeVisible();
});

test("the link button lists the one place; removed there, the page goes to the inbox and Undo brings it back", async () => {
	const repo = await workspace(false);
	const work = repo.create({ title: "Work", pinned: "a" });
	const id = repo.create({ title: "Draft", parents: [work] });
	await show(id);

	await page.getByRole("button", { name: "Links: 1" }).click();
	const menu = page.getByRole("dialog");
	await expect.element(menu.getByText(/^Teil von/)).toBeVisible();
	await expect
		.element(menu.getByRole("link", { name: "Work" }))
		.toHaveAttribute("href", expect.stringContaining(work));
	// one place: nothing to call the home
	expect(menu.getByText("Hauptort").query()).toBeNull();

	await menu.getByRole("button", { name: "Aus „Work“ entfernen" }).click();
	await expect.poll(() => Object.keys(repo.get(id)!.parents)).toEqual([]);
	await expect.element(page.getByRole("link", { name: "Im Eingang" })).toBeVisible();
	expect(page.getByRole("button", { name: /^Links:/ }).query()).toBeNull();

	await undo("„Draft“ aus „Work“ entfernt").click();
	await expect.poll(() => Object.keys(repo.get(id)!.parents)).toEqual([work]);
	await expect.element(page.getByRole("button", { name: "Links: 1" })).toBeVisible();
});

test("the page menu takes the page out of each place; the next one becomes the home, Undo restores it", async () => {
	const repo = await workspace(false);
	const work = repo.create({ title: "Work", pinned: "a" });
	const sales = repo.create({ title: "Sales", pinned: "b" });
	const id = repo.create({ title: "Pitch", parents: [work, sales] });
	repo.setSort(id, work, "zz");
	await show(id);

	await expect.poll(() => repo.get(id)?.home).toBe(work);
	await page.getByRole("button", { name: "Mehr" }).first().click();
	const pageMenu = page.getByRole("dialog");
	await expect
		.element(pageMenu.getByRole("button", { name: "Aus „Work“ entfernen" }))
		.toBeVisible();
	await expect
		.element(pageMenu.getByRole("button", { name: "Aus „Sales“ entfernen" }))
		.toBeVisible();

	// out of the home: the other place takes over
	await pageMenu.getByRole("button", { name: "Aus „Work“ entfernen" }).click();
	await expect.poll(() => Object.keys(repo.get(id)!.parents)).toEqual([sales]);
	expect(repo.get(id)!.home).toBe(sales);

	// back in, and the home again
	await undo("„Pitch“ aus „Work“ entfernt").click();
	await expect.poll(() => Object.keys(repo.get(id)!.parents).sort()).toEqual([work, sales].sort());
	expect(repo.get(id)!.home).toBe(work);
	// at its old position under "Work"
	expect(repo.get(id)!.parents[work]?.sort).toBe("zz");
});

test("in the link button's list, a second place can become the home", async () => {
	const repo = await workspace(false);
	const work = repo.create({ title: "Work", pinned: "a" });
	const sales = repo.create({ title: "Sales", pinned: "b" });
	const id = repo.create({ title: "Pitch", parents: [work, sales] });
	await show(id);

	await page.getByRole("button", { name: "Links: 2" }).click();
	const menu = page.getByRole("dialog");
	const links = () =>
		menu
			.getByRole("link")
			.elements()
			.map((a) => a.textContent);
	await expect.poll(links).toEqual(["Work", "Sales"]);
	await expect.element(menu.getByText("Hauptort")).toBeVisible();
	// only the place that is not the home offers to become it
	expect(menu.getByRole("button", { name: "Als Hauptort" }).elements()).toHaveLength(1);

	await menu.getByRole("button", { name: "Als Hauptort" }).click();
	await expect.poll(() => repo.get(id)!.home).toBe(sales);
	await expect.poll(links).toEqual(["Sales", "Work"]);
});
