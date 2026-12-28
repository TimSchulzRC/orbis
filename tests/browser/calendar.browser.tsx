// The calendar: weeks without end in a box of their own. All entries of a day open from "+ n more",
// a new one is made on its day, and dragging takes an entry to another.

import { addDays, todayISO } from "@orbis/core/date";
import { fmtDate } from "@orbis/core/i18n";
import type { ViewTab } from "@orbis/core/model";
import { SYS } from "@orbis/core/presets";
import { tabDef } from "@orbis/core/query";
import { afterEach, expect, test } from "vitest";
import { page, userEvent } from "vitest/browser";
import { cleanup } from "vitest-browser-react";
import { Results } from "../../packages/ui/src/ui/Results";
import { renderIn, workspace } from "./workspace";

afterEach(() => cleanup());

const today = todayISO();

async function setup(entries: [title: string, due: string][]) {
	const repo = await workspace(false);
	for (const [title, due] of entries) repo.create({ title, type: SYS.task, props: { p_due: due } });
	const tab: ViewTab = { id: "t", pos: "a", kind: "calendar" };
	await renderIn(
		repo,
		<Results
			def={tabDef({ type: SYS.task }, tab)}
			look={{ key: "calendar", tab, add: { type: SYS.task } }}
		/>,
	);
	const number = (day: string) => document.querySelector<HTMLElement>(`[data-day="${day}"]`);
	await expect.poll(() => number(today)).toBeTruthy();
	/** The whole field of a day, its number and what lies below it. */
	const field = (day: string) => number(day)!.closest<HTMLElement>(".group\\/day")!;
	const due = (title: string) => repo.live().find((i) => i.title === title)?.props.p_due;
	return { number, field, due };
}

test("scrolls back past the start of the year, and '+ n more' opens the whole day in its order", async () => {
	const year = +today.slice(0, 4);
	const day = `${year - 1}-12-10`;
	const titles = ["Um neun", "Ganztags", "Um acht", "Mittags", "Abends", "Um zehn", "Nachts"];
	const times = ["09:00", "", "08:00", "12:00", "19:00", "10:00", "23:00"];
	const { number, field } = await setup(
		titles.map((title, n) => [title, day + (times[n] && `T${times[n]}`)]),
	);
	const box = number(today)!.closest<HTMLElement>("[class*='overflow-y']")!;
	const month = () => document.querySelector("h3")!.textContent;
	expect(month()).toBe(fmtDate("de", today, { month: "long", year: "numeric" }));
	// weeks come in above without moving what is in view
	const top = box.getBoundingClientRect().top;
	while (!(number(day) && number(day)!.getBoundingClientRect().top > top)) {
		const to = box.scrollTop - 400;
		box.scrollTop = to;
		await new Promise((r) => setTimeout(r, 30));
		expect(Math.abs(box.scrollTop - to)).toBeLessThan(1);
	}
	await expect.poll(month).toContain(`${year - 1}`);
	await userEvent.click(page.elementLocator(field(day)).getByText("+2 weitere"));
	await expect
		.poll(() => [...document.querySelectorAll("[data-popover] li a")].map((a) => a.textContent))
		.toEqual(["Ganztags", "Um acht", "Um neun", "Um zehn", "Mittags", "Abends", "Nachts"]);
});

test("an entry is made on a day, and dragged to another it keeps its time", async () => {
	const [from, to] = [addDays(today, 7), addDays(today, -7)];
	const { field, due } = await setup([["Aufnahme", `${from}T14:30`]]);
	await userEvent.hover(page.elementLocator(field(to)));
	await userEvent.click(
		page.elementLocator(field(to).querySelector("button[aria-label^='Neu am']")!),
	);
	await userEvent.keyboard("Schnitt{Enter}{Escape}");
	await expect.poll(() => due("Schnitt")).toBe(to);
	await expect.poll(() => document.querySelector("[data-popover]")).toBeNull();

	const bar = [...document.querySelectorAll<HTMLElement>("[data-id]")].find((x) =>
		x.textContent?.includes("14:30"),
	)!;
	await userEvent.dragAndDrop(page.elementLocator(bar), page.elementLocator(field(to)));
	await expect.poll(() => due("Aufnahme")).toBe(`${to}T14:30`);
});

test("a drag ends also when its entry leaves the calendar at the drop", async () => {
	const from = addDays(today, 7);
	const { field, due } = await setup([
		["Aufnahme", from],
		["Schnitt", from],
	]);
	const bar = (title: string) =>
		[...document.querySelectorAll<HTMLElement>("[data-id]")].find((x) => x.textContent === title);
	const { repo } = await import("../../packages/ui/src/repo");
	const away = document.createElement("div");
	away.style.cssText = "position:fixed;inset:0 0 auto auto;width:80px;height:80px;z-index:200";
	document.body.append(away);
	away.addEventListener("dragover", (e) => e.preventDefault());
	away.addEventListener("drop", () => {
		const { id } = repo.live().find((i) => i.title === "Aufnahme")!;
		repo.setProp(id, "p_due", null);
	});
	await userEvent.dragAndDrop(page.elementLocator(bar("Aufnahme")!), page.elementLocator(away));
	await expect.poll(() => bar("Aufnahme")).toBeUndefined();
	away.remove();
	// what comes from elsewhere is not taken for it
	const drop = { bubbles: true, cancelable: true, dataTransfer: new DataTransfer() };
	const to = field(addDays(today, -7));
	const { x, y } = to.getBoundingClientRect();
	for (const type of ["dragenter", "dragover", "drop"])
		to.dispatchEvent(new DragEvent(type, { ...drop, clientX: x + 20, clientY: y + 40 }));
	await new Promise((r) => setTimeout(r, 100));
	expect(due("Aufnahme")).toBeUndefined();
});
