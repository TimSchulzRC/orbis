// A progress from two numbers of the entry itself: a book's page of its pages. The page head shows
// the share and which number it reads; "Typ bearbeiten" switches a progress to it and picks both.

import { type ComputedDef, initType } from "@orbis/core/model";
import { afterEach, expect, test } from "vitest";
import { page, userEvent } from "vitest/browser";
import { cleanup, render } from "vitest-browser-react";
import { useRepo } from "../../packages/ui/src/hooks";
import { ScopeContext } from "../../packages/ui/src/scope";
import { ItemPage } from "../../packages/ui/src/views/ItemPage";
import { TypeEditor } from "../../packages/ui/src/views/TypeEditor";
import { noFiles, noop, workspace } from "./workspace";

afterEach(() => cleanup());

async function books(computed: ComputedDef) {
	const repo = await workspace(false);
	repo.writer.change("t_book", (doc) =>
		initType(doc, {
			name: "Buch",
			properties: [
				{
					id: "p_state",
					name: "Lesestand",
					kind: "status",
					options: [
						{ id: "s_later", name: "Will lesen", group: "todo" },
						{ id: "s_now", name: "Lese gerade", group: "active" },
						{ id: "s_read", name: "Gelesen", group: "done" },
					],
				},
				{ id: "p_pages", name: "Seiten", kind: "number" },
				{ id: "p_at", name: "Aktuelle Seite", kind: "number" },
				{ id: "p_pr", name: "Gelesen", kind: "computed", computed },
			],
		}),
	);
	const book = repo.create({
		title: "Middlemarch",
		type: "t_book",
		props: { p_state: "s_now", p_pages: 300, p_at: 120 },
	});
	return { repo, book };
}

test("the page head shows the share of the two numbers and names the one it reads", async () => {
	const { book } = await books({ fn: "progress", value: "p_at", total: "p_pages" });
	await render(<ItemPage id={book} isNew={false} />);
	const bar = page.getByRole("progressbar", { name: "Aktuelle Seite: 120 von 300" });
	await expect.element(bar).toHaveAttribute("aria-valuenow", "40");
});

test("with the numbers next to the bar they have no rows and are edited there", async () => {
	const { repo, book } = await books({
		fn: "progress",
		value: "p_at",
		total: "p_pages",
		hideNumbers: true,
	});
	await render(<ItemPage id={book} isNew={false} />);
	const bar = page.getByRole("progressbar");
	await expect.element(bar).toHaveAttribute("aria-valuenow", "40");
	// once each: next to the bar, no row below
	const at = page.getByRole("textbox", { name: "Aktuelle Seite" });
	const pages = page.getByRole("textbox", { name: "Seiten", exact: true });
	expect(at.elements()).toHaveLength(1);
	expect(pages.elements()).toHaveLength(1);
	expect(bar.element().parentElement!.contains(at.element())).toBe(true);
	expect(bar.element().parentElement!.textContent).toMatch(/Aktuelle Seite\s+von\s+Seiten$/);
	await at.fill("150");
	await userEvent.keyboard("{Enter}");
	await expect.element(bar).toHaveAttribute("aria-valuenow", "50");
	expect(repo.get(book)!.props.p_at).toBe(150);
	// without the pages there is no bar: both are rows again, so they can be filled in
	repo.setProp(book, "p_pages", null);
	await expect.element(bar).not.toBeInTheDocument();
	await expect.element(at).toHaveValue("150");
	await page.getByRole("button", { name: "Mehr", exact: true }).last().click();
	await expect.element(pages).toHaveValue("");
});

function Host() {
	return <TypeEditor item={useRepo().get("t_book")!} onClose={noop} />;
}

test("Typ bearbeiten turns a progress into one from two numbers", async () => {
	const { repo } = await books({ fn: "progress" });
	await render(
		<ScopeContext.Provider value={{ id: "w1", repo, files: noFiles }}>
			<Host />
		</ScopeContext.Provider>,
	);
	const dialog = page.getByRole("dialog");
	await dialog
		.getByRole("navigation")
		.getByRole("button", { name: /^Eigenschaften/ })
		.click();
	await dialog
		.getByRole("button", { name: /^Gelesen/ })
		.first()
		.click();
	await dialog.getByRole("radio", { name: "Zwei Zahlen" }).click();
	const computed = () =>
		repo.get("t_book")!.schema!.properties.find((p) => p.id === "p_pr")!.computed;
	await expect.poll(computed).toEqual({ fn: "progress", value: "", total: "" });
	await dialog.getByRole("combobox", { name: "Stand" }).selectOptions("Aktuelle Seite");
	await dialog.getByRole("combobox", { name: "Von" }).selectOptions("Seiten");
	await expect.poll(computed).toEqual({ fn: "progress", value: "p_at", total: "p_pages" });
	await dialog.getByRole("switch", { name: "Zahlen nur neben dem Balken" }).click();
	await expect
		.poll(computed)
		.toEqual({ fn: "progress", value: "p_at", total: "p_pages", hideNumbers: true });
	// "Nur Typ" belongs to counting the entries below
	expect(dialog.getByRole("combobox", { name: "Nur Typ" }).query()).toBeNull();
});
