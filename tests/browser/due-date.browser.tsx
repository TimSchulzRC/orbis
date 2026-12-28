// A date that has passed stands out in every view, and a list moves it without opening the entry.

import { addDays, todayISO } from "@orbis/core/date";
import { singleTab } from "@orbis/core/model";
import { SYS } from "@orbis/core/presets";
import { tabDef } from "@orbis/core/query";
import { afterEach, expect, test, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { cleanup, render } from "vitest-browser-react";
import { useIndex } from "../../packages/ui/src/hooks";
import { Results } from "../../packages/ui/src/ui/Results";
import { ItemRow } from "../../packages/ui/src/ui/Row";
import { TypeList } from "../../packages/ui/src/views/Lists";
import { Today } from "../../packages/ui/src/views/Today";
import { renderIn, workspace } from "./workspace";

afterEach(async () => {
	await cleanup();
	vi.useRealTimers();
});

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

test("a query that shows the column due marks what is overdue too", async () => {
	const repo = await workspace(false);
	repo.create({ title: "Late", type: SYS.task, props: { p_due: yesterday } });
	const tab = singleTab({ display: "table", columns: ["due"] });
	await renderIn(
		repo,
		<Results def={tabDef({ type: SYS.task }, tab)} look={{ key: "due", tab }} />,
	);
	await expect.poll(() => document.querySelector("tr[data-id] .text-danger")).toBeTruthy();
});

test("a finished entry due today is not marked in a list", async () => {
	const repo = await workspace(false);
	const props = { p_due: todayISO(), p_status: "st_done" };
	const id = repo.create({ title: "Finished", type: SYS.task, props });
	await expect.poll(() => repo.get(id)).toBeTruthy();
	await render(<ItemRow item={repo.get(id)!} />);
	await expect.element(page.getByText("Heute")).not.toHaveClass("text-warn");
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

test("another day is written once picked, not while paging through the months, and keeps the time", async () => {
	const repo = await workspace(false);
	const id = repo.create({ title: "Late", type: SYS.task, props: { p_due: `${yesterday}T14:30` } });
	const due = () => repo.get(id)?.props.p_due;
	await expect.poll(due).toBeTruthy();
	const show = async () => {
		await render(<ItemRow item={repo.get(id)!} />);
		await page.getByRole("button", { name: /^Fällig .*: ändern$/ }).click();
	};
	await show();
	const field = page.getByRole("textbox", { name: "Anderer Tag" });
	const calendar = document.querySelector<HTMLInputElement>("input[type=date]")!;
	// what Chromium sends for "next month" and for a day; past React, which overrides the element's own setter
	const { set } = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!;
	const send = (type: string, day: string) => {
		set!.call(calendar, day);
		calendar.dispatchEvent(new Event(type, { bubbles: true }));
	};
	send("input", "2030-02-05");
	await expect.element(field).toBeVisible();
	expect(due()).toBe(`${yesterday}T14:30`);
	send("change", "2030-02-06");
	await expect.poll(due).toBe("2030-02-06T14:30");

	// typed, too; the same day without its time removes the time
	await cleanup();
	await show();
	await field.fill("7.2.2030");
	await userEvent.keyboard("{Enter}");
	await expect.poll(due).toBe("2030-02-07T14:30");
	await cleanup();
	await show();
	await field.fill("7.2.2030");
	await userEvent.keyboard("{Enter}");
	await expect.poll(due).toBe("2030-02-07");
});

test("Home left open over night shows the new day and what is due then", async () => {
	vi.useFakeTimers({ toFake: ["Date", "setInterval"], now: new Date(2026, 11, 28, 22, 0) });
	const repo = await workspace(false);
	repo.create({ title: "Report", type: SYS.task, props: { p_due: "2026-12-29" } });
	await render(<Today />);
	await expect.element(page.getByText("Montag, 28. Dezember")).toBeVisible();
	expect(page.getByRole("button", { name: /^Fällig/ }).elements()).toHaveLength(0);
	// the computer slept: hours went by, the timers did not
	vi.setSystemTime(new Date(2026, 11, 29, 8, 0));
	vi.advanceTimersByTime(60_000);
	await expect.element(page.getByText("Dienstag, 29. Dezember")).toBeVisible();
	await expect.element(page.getByRole("button", { name: /^Fällig/ })).toBeVisible();
});
