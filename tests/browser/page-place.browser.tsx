// Back opens a page as it was left: at the same row, with the filter that is not saved yet.

import { SYS } from "@orbis/core/presets";
import { useRef } from "react";
import { afterEach, expect, test } from "vitest";
import { page, userEvent } from "vitest/browser";
import { cleanup } from "vitest-browser-react";
import { itemHref, useIndex, useRoute } from "../../packages/ui/src/hooks";
import { useKeptPlace } from "../../packages/ui/src/page-place";
import { closeShelf, openShelf } from "../../packages/ui/src/ui/inbox";
import { TypeList } from "../../packages/ui/src/views/Lists";
import { renderIn, workspace } from "./workspace";

afterEach(() => cleanup());

function Main() {
	const { path } = useRoute();
	const main = useRef<HTMLElement>(null);
	const type = useIndex().get(SYS.task)!;
	useKeptPlace(main, path);
	return (
		<main ref={main} style={{ height: 400, overflowY: "auto" }}>
			{path === "/list" ? (
				<TypeList key={path} type={type} />
			) : (
				<p style={{ height: 3000 }}>An entry</p>
			)}
		</main>
	);
}

test("back opens a list at the row and with the filter it was left with", async () => {
	const repo = await workspace();
	for (let i = 0; i < 40; i++) repo.create({ title: `Task ${i}`, type: SYS.task });
	location.hash = "#/list";
	await renderIn(repo, <Main />);
	const main = page.getByRole("main").element();
	await page.getByRole("tab", { name: "Alle" }).click();
	await page.getByRole("button", { name: "Filter" }).click();
	await page.getByRole("menuitem", { name: /^Status/ }).click();
	await page.getByRole("menuitemcheckbox", { name: "Nicht begonnen" }).click();
	await userEvent.keyboard("{Escape}{Escape}");
	await expect.element(page.getByText("Verwerfen")).toBeVisible();
	const row = () => page.getByText("Task 25", { exact: true }).element();
	main.scrollTop += row().getBoundingClientRect().top - main.getBoundingClientRect().top - 100;
	const before = row().getBoundingClientRect().top;

	location.hash = "#/entry";
	await expect.element(page.getByText("An entry")).toBeVisible();
	expect(main.scrollTop).toBe(0);
	history.back();

	await expect.element(page.getByText("Verwerfen")).toBeInTheDocument();
	await expect.poll(() => Math.round(row().getBoundingClientRect().top - before)).toBe(0);
});

test("back stays at the row when the entry opened there has moved in the list", async () => {
	const repo = await workspace();
	const ids = Array.from({ length: 40 }, (_, i) =>
		repo.create({ title: `Task ${i}`, type: SYS.task }),
	);
	location.hash = "#/list";
	await renderIn(repo, <Main />);
	const main = page.getByRole("main").element();
	await page.getByRole("tab", { name: "Alle" }).click();
	const rows = () => [...main.querySelectorAll<HTMLElement>("tr[data-id]")];
	const top = (id: string) =>
		rows()
			.find((r) => r.dataset.id === id)!
			.getBoundingClientRect().top - main.getBoundingClientRect().top;
	await expect.poll(() => rows().length).toBeGreaterThan(40);
	const n = rows().findIndex((r) => r.dataset.id === ids[25]);
	const [first, second] = [rows()[n]!.dataset.id!, rows()[n + 1]!.dataset.id!];
	main.scrollTop += top(first);
	const before = top(second);

	location.hash = itemHref(first);
	await expect.element(page.getByText("An entry")).toBeVisible();
	repo.setProp(first, "p_due", "2020-01-01"); // sorted by date: up to the top
	history.back();

	await expect.poll(() => rows().length).toBeGreaterThan(40);
	await expect.poll(() => Math.round(top(second) - before)).toBe(0);
	expect(top(first)).toBeLessThan(0);
});

test("more rows shown in a view picked meanwhile are there after back", async () => {
	const repo = await workspace(false);
	for (let i = 0; i < 130; i++) repo.create({ title: `Task ${i}`, type: SYS.task });
	localStorage.clear();
	location.hash = "#/list";
	await renderIn(repo, <Main />);
	const rows = () => document.querySelectorAll("tr[data-id]").length;
	await page.getByRole("tab", { name: "Alle" }).click();
	await expect.poll(rows).toBe(100);
	await page.getByRole("button", { name: "30 weitere" }).click();
	await expect.poll(rows).toBe(130);
	openShelf(); // a step of the history of its own
	closeShelf();

	location.hash = "#/entry";
	await expect.element(page.getByText("An entry")).toBeVisible();
	history.back();

	await expect.poll(rows).toBe(130);
	closeShelf();
});
