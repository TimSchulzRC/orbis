// Back opens a page as it was left: at the same row, with the filter that is not saved yet.

import { SYS } from "@orbis/core/setup";
import { useRef } from "react";
import { afterEach, expect, test } from "vitest";
import { page, userEvent } from "vitest/browser";
import { cleanup } from "vitest-browser-react";
import { useIndex, useRoute } from "../../packages/ui/src/hooks";
import { useKeptPlace } from "../../packages/ui/src/page-place";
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
			{path === "/list" ? <TypeList key={path} type={type} /> : <p>An entry</p>}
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
