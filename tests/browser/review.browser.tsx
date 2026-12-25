// The inbox panel, where the user works: one inbox entry at a time beside the list. Sorting and
// typing keep it there; "Erledigt", "Morgen", "Anheften" and "Löschen" move on and move it in the list down
// under "Erledigt", with its undo back up; the entry is edited right in the card.

import { setMeta } from "@orbis/core/model";
import { isInInbox } from "@orbis/core/placement";
import { runQuery } from "@orbis/core/query";
import { queryFence } from "@orbis/core/query-blocks";
import { NOTES_WHERE } from "@orbis/core/setup";
import type { Repo } from "@orbis/sync";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { commands, page } from "vitest/browser";
import { cleanup, render } from "vitest-browser-react";
import { InboxPanel } from "../../packages/ui/src/views/Review";
import { workspace } from "./workspace";

const panel = () =>
	render(
		<main>
			<InboxPanel desktop />
		</main>,
	);
let repo: Repo;
beforeEach(async () => {
	localStorage.removeItem("orbis.inbox.sorted");
	repo = await workspace();
	await panel();
	await expect.element(card()).toBeVisible();
});
afterEach(() => cleanup());

const card = () => page.getByRole("article").getByRole("textbox", { name: "Titel" });
const titleNow = () =>
	document.querySelector<HTMLTextAreaElement>("main article textarea")?.value.trim() ?? "";
/** Whether the list shows the entry under "Erledigt" (and no longer among those waiting). */
const sortedBelow = (title: string) => {
	const done = [...document.querySelectorAll("main section[aria-label=Erledigt] li")].some((li) =>
		li.textContent?.trim().startsWith(title),
	);
	const waiting = [...document.querySelectorAll("main li [aria-current]")].some((b) =>
		b.textContent?.includes(title),
	);
	return done && !waiting;
};

const entryNow = () => repo.index().live.find((i) => i.title === titleNow())!;
const doneButton = () => page.getByRole("button", { name: /^Erledigt/ });
/** Gives the entry shown the first type in the picker ("y", then "1"). */
const giveType = async () => {
	await commands.keys("press", "y");
	await expect.element(page.getByRole("dialog", { name: "Typ geben" })).toBeVisible();
	await commands.keys("press", "1");
	await expect.element(page.getByRole("dialog", { name: "Typ geben" })).not.toBeInTheDocument();
};

describe("sorting", () => {
	test("a type keeps the entry in the inbox and on the card; a pin takes it out, the undo brings it back", async () => {
		const title = titleNow();
		await giveType();
		await expect.poll(() => entryNow().type).not.toBeNull();
		expect(titleNow()).toBe(title);
		expect(sortedBelow(title)).toBe(false);
		const since = entryNow().inbox;
		expect(since).toBeGreaterThan(0);
		await page.getByRole("button", { name: /Anheften/ }).click();
		await expect.poll(titleNow).not.toBe(title);
		await expect.poll(() => sortedBelow(title)).toBe(true);
		const pinned = repo.index().live.find((i) => i.title === title)!;
		expect(!!pinned.pinned).toBe(true);
		expect(pinned.inbox).toBeUndefined();
		await page.getByRole("button", { name: `„${title}“ rückgängig machen` }).click();
		await expect.poll(titleNow).toBe(title);
		expect(entryNow().inbox).toBe(since);
		expect(entryNow().pinned).toBeUndefined();
	});

	test('"Erledigt" files a note without a type and a place under Notes, the undo brings it back up', async () => {
		const title = titleNow();
		await expect.element(doneButton()).toBeEnabled();
		await commands.keys("press", "d");
		await expect.poll(titleNow).not.toBe(title);
		await expect.poll(() => sortedBelow(title)).toBe(true);
		expect(
			runQuery({ where: NOTES_WHERE }, { ix: repo.index() }).items.map((i) => i.title),
		).toContain(title);
		await page.getByRole("button", { name: `„${title}“ rückgängig machen` }).click();
		await expect.poll(titleNow).toBe(title);
		await expect.poll(() => sortedBelow(title)).toBe(false);
	});
});

describe('"Erledigt"', () => {
	test("stays after the panel is opened anew (as after a reload), until cleared by hand", async () => {
		const title = titleNow();
		await page.getByRole("button", { name: /Morgen/ }).click();
		await expect.poll(() => sortedBelow(title)).toBe(true);
		await cleanup();
		await panel();
		await expect.poll(() => sortedBelow(title)).toBe(true);
		await page.getByRole("button", { name: "Erledigt leeren" }).click();
		await expect.poll(() => document.querySelector("main section[aria-label=Erledigt]")).toBeNull();
		expect(JSON.parse(localStorage.getItem("orbis.inbox.sorted")!)).toEqual([]);
	});

	test('set aside with "Morgen", it waits again once it is due', async () => {
		const title = titleNow();
		await page.getByRole("button", { name: /Morgen/ }).click();
		await expect.poll(() => sortedBelow(title)).toBe(true);
		const id = repo.index().live.find((i) => i.title === title)!.id;
		repo.change(id, (d) => setMeta(d, { later: Date.now() - 1000 }));
		await expect.poll(() => document.querySelector("main section[aria-label=Erledigt]")).toBeNull();
		await expect
			.poll(() =>
				[...document.querySelectorAll("main li[data-row]")].some((li) =>
					li.textContent?.includes(title),
				),
			)
			.toBe(true);
	});
});

test("the last entry leaves while its place is being chosen: the choice closes, the inbox is empty", async () => {
	await commands.keys("press", "e");
	const choice = page.getByRole("dialog", { name: "Wohin gehört das?" });
	await expect.element(choice).toBeVisible();
	for (const i of repo.index().live) if (isInInbox(i, repo.index())) repo.setInbox(i.id, false);
	await expect.element(page.getByRole("button", { name: "Fertig" })).toBeVisible();
	await expect.element(choice).not.toBeInTheDocument();
});

describe("editing in the card", () => {
	test("title and text are edited in place, no mode; typed there, a letter is no key of the panel", async () => {
		const title = titleNow();
		await card().click();
		await commands.keys("press", "Control+End");
		await commands.keys("type", " Xs"); // "s" is a letter here, not "später" (later)
		await page.getByRole("heading", { level: 2, name: /^Eingang/ }).click();
		await expect.poll(titleNow).toBe(`${title} Xs`);
		expect(page.getByRole("button", { name: "Bearbeiten" }).query()).toBeNull();
		expect(document.querySelector("main section[aria-label=Erledigt]"), "nothing done").toBeNull();
	});

	test("Esc leaves the text and keeps what was typed; the keys are the panel's again", async () => {
		const title = titleNow();
		await page.getByRole("article").getByRole("textbox").nth(1).click();
		await expect
			.poll(() => document.querySelector("main article .cm-editor.cm-focused"))
			.not.toBeNull();
		await commands.keys("press", "Control+End");
		await commands.keys("type", " Ys");
		await new Promise((r) => setTimeout(r, 300)); // the completions looked and found nothing (else Esc closes them first)
		await commands.keys("press", "Escape");
		await expect
			.poll(() => document.querySelector("main article .cm-editor.cm-focused"))
			.toBeNull();
		await expect.element(page.getByRole("article").getByText(/ Ys$/)).toBeVisible();
		await commands.keys("press", "s");
		await expect.poll(() => sortedBelow(title)).toBe(true);
	});
});

describe("the card's text", () => {
	test("a query shows its results, as on the note's page", async () => {
		repo
			.getDoc(entryNow().id)
			.getText("body")
			.insert(0, `${queryFence('{"where":{"type":"task"}}')}\n`);
		await expect.poll(() => document.querySelector("main article .cm-queryblock")).not.toBeNull();
	});
});

describe("the list", () => {
	test("a click on a row shows that entry beside", async () => {
		const rows = [
			...document.querySelectorAll<HTMLButtonElement>("main li > button[aria-current]"),
		];
		const other = rows.find((b) => b.getAttribute("aria-current") === "false")!;
		const title = other.querySelector("span.font-medium")?.textContent ?? "";
		other.click();
		await expect.poll(titleNow).toBe(title);
		await expect.poll(() => other.getAttribute("aria-current")).toBe("true");
	});
});

describe("the head", () => {
	test("the close button sits as far from the top as from the right", async () => {
		const close = page.getByRole("button", { name: "Schließen" });
		await expect.element(close).toBeVisible();
		const panel = document.querySelector("[role=dialog]")!.getBoundingClientRect();
		const icon = close.element().querySelector("svg")!.getBoundingClientRect();
		expect(Math.abs(icon.top - panel.top - (panel.right - icon.right))).toBeLessThanOrEqual(1);
	});
});
