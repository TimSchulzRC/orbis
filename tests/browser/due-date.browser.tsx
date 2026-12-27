// A date that has passed stands out in every view, and a list moves it without opening the entry.

import { addDays, todayISO } from "@orbis/core/date";
import { SYS } from "@orbis/core/setup";
import { afterEach, expect, test } from "vitest";
import { page } from "vitest/browser";
import { cleanup, render } from "vitest-browser-react";
import { useIndex } from "../../packages/ui/src/hooks";
import { ItemRow } from "../../packages/ui/src/ui/Row";
import { TypeList } from "../../packages/ui/src/views/Lists";
import { renderIn, workspace } from "./workspace";

afterEach(() => cleanup());

const yesterday = addDays(todayISO(), -1);
const Tasks = () => <TypeList type={useIndex().get(SYS.task)!} />;

test("a table marks what is overdue, but not once it is done", async () => {
	const repo = await workspace(false);
	const late = { type: SYS.task, props: { p_due: yesterday } };
	repo.create({ ...late, title: "Late" });
	repo.create({ ...late, title: "Finished", props: { ...late.props, p_status: "st_done" } });
	await renderIn(repo, <Tasks />, "ws");
	await page.getByRole("tab", { name: "Alle" }).click();
	const color = (title: string) => {
		const row = page.getByText(title, { exact: true }).element().closest("tr")!;
		return row.querySelector("[aria-label='Fällig']")!.classList.contains("text-danger");
	};
	await expect.poll(() => color("Late")).toBe(true);
	expect(color("Finished")).toBe(false);
});

test("a click on the date in a list moves it and keeps the time of day", async () => {
	const repo = await workspace(false);
	const id = repo.create({
		title: "Late",
		type: SYS.task,
		props: { p_due: `${yesterday}T14:30` },
	});
	await expect.poll(() => repo.get(id)).toBeTruthy();
	await render(<ItemRow item={repo.get(id)!} />);
	await page.getByRole("button", { name: /^Fällig .*: ändern$/ }).click();
	await page.getByRole("button", { name: /^Morgen/ }).click();
	await expect.poll(() => repo.get(id)?.props.p_due).toBe(`${addDays(todayISO(), 1)}T14:30`);
});
