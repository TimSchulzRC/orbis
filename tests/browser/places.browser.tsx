// The place of an entry: the link button in the head lists it under "Teil von", and there as in the
// page menu it is taken out, with a notice that puts it back where it was.
import { SYS } from "@orbis/core/presets";
import { toast } from "sonner";
import { afterEach, expect, test } from "vitest";
import { page } from "vitest/browser";
import { cleanup, render } from "vitest-browser-react";
import { AppToaster } from "../../packages/ui/src/ui/toasts";
import { ItemPage } from "../../packages/ui/src/views/ItemPage";
import { InboxPanel } from "../../packages/ui/src/views/Review";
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

test("the link button lists the place; removed there, the page goes to the inbox and Undo brings it back", async () => {
	const repo = await workspace(false);
	const work = repo.create({ title: "Work", pinned: "a" });
	const id = repo.create({ title: "Draft", parent: work });
	await show(id);

	await page.getByRole("button", { name: "Links: 1" }).click();
	const menu = page.getByRole("dialog");
	await expect.element(menu.getByText(/^Teil von/)).toBeVisible();
	await expect
		.element(menu.getByRole("link", { name: "Work" }))
		.toHaveAttribute("href", expect.stringContaining(work));

	await menu.getByRole("button", { name: "Aus „Work“ entfernen" }).click();
	await expect.poll(() => repo.get(id)!.place).toBeUndefined();
	await expect.element(page.getByRole("link", { name: "Im Eingang" })).toBeVisible();
	expect(page.getByRole("button", { name: /^Links:/ }).query()).toBeNull();

	await undo("„Draft“ aus „Work“ entfernt").click();
	await expect.poll(() => repo.get(id)!.place?.parent).toBe(work);
	await expect.element(page.getByRole("button", { name: "Links: 1" })).toBeVisible();
});

test("the page menu takes the page out of its place; Undo puts it back at its old position", async () => {
	const repo = await workspace(false);
	const work = repo.create({ title: "Work", pinned: "a" });
	const id = repo.create({ title: "Pitch", parent: work });
	repo.setSort(id, work, "zz");
	await show(id);
	await page.getByRole("button", { name: "Mehr" }).first().click();
	await page.getByRole("dialog").getByRole("button", { name: "Aus „Work“ entfernen" }).click();
	await expect.poll(() => repo.get(id)!.place).toBeUndefined();
	await undo("„Pitch“ aus „Work“ entfernt").click();
	await expect.poll(() => repo.get(id)!.place).toMatchObject({ parent: work, sort: "zz" });
});

test("an inbox entry sorted already is moved by sorting it again, stays there, and Undo puts it back", async () => {
	const repo = await workspace(false);
	const work = repo.create({ title: "Work", type: SYS.project });
	const sales = repo.create({ title: "Sales", type: SYS.project });
	const id = repo.create({ title: "Offer", type: SYS.task, inbox: Date.now() });
	await render(
		<main>
			<InboxPanel desktop />
			<AppToaster />
		</main>,
	);
	const pick = async (button: RegExp, place: string) => {
		await page.getByRole("button", { name: button }).click();
		await page.getByRole("dialog").getByText(place, { exact: true }).click();
	};
	await pick(/^Einsortieren/, "Work");
	await expect.poll(() => repo.get(id)!.place?.parent).toBe(work);
	await pick(/^Ort ändern/, "Sales");
	await expect.poll(() => repo.get(id)!.place?.parent).toBe(sales);
	expect(repo.get(id)!.inbox).toBeGreaterThan(0);
	await undo("einsortiert unter Sales").click();
	await expect.poll(() => repo.get(id)!.place?.parent).toBe(work);
});
