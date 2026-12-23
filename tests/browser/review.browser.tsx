// The inbox panel, where the user works: one inbox entry at a time beside the list. Sorting and
// typing keep it there; "Erledigt", "Morgen", "Anheften" and "Löschen" move on and move it in the list down
// under "Erledigt", with its undo back up; the entry is edited right in the card. The inbox's own
// tabs (data in the settings; setup brings "To-dos") list their part as lines across the panel, a
// new one typed in at the top, each ticked off right there or opened in place.

import { addDaysISO, metaMap, SETTINGS_ID, setMeta, setTab, upsertProp } from "@orbis/core/model";
import { queryFence, runQuery } from "@orbis/core/query";
import { NOTES_WHERE } from "@orbis/core/setup";
import { deleteType } from "@orbis/core/typeops";
import type { Repo } from "@orbis/sync";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { commands, page } from "vitest/browser";
import { cleanup, render } from "vitest-browser-react";
import { setQuickFilter } from "../../packages/ui/src/ui/inbox";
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
	localStorage.removeItem("orbis.inbox.view");
	setQuickFilter("to-dos", {});
	repo = await workspace();
	await panel();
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
		await expect.element(card()).toBeVisible();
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
		await expect.element(card()).toBeVisible();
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
		await expect.element(card()).toBeVisible();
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
		await expect.element(card()).toBeVisible();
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

describe("editing in the card", () => {
	test("title and text are edited in place, no mode; typed there, a letter is no key of the panel", async () => {
		await expect.element(card()).toBeVisible();
		const title = titleNow();
		await card().click();
		await commands.keys("press", "Control+End");
		await commands.keys("type", " Xs"); // "s" is a letter here, not "später" (later)
		await page.getByRole("heading", { level: 2, name: "Abarbeiten" }).click();
		await expect.poll(titleNow).toBe(`${title} Xs`);
		expect(page.getByRole("button", { name: "Bearbeiten" }).query()).toBeNull();
		expect(document.querySelector("main section[aria-label=Erledigt]"), "nothing done").toBeNull();
	});

	test("Esc leaves the text and keeps what was typed; the keys are the panel's again", async () => {
		await expect.element(card()).toBeVisible();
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
		await expect.element(card()).toBeVisible();
		const id = repo.index().live.find((i) => i.title === titleNow())!.id;
		repo
			.getDoc(id)
			.getText("body")
			.insert(0, `${queryFence('{"where":{"type":"task"}}')}\n`);
		await expect.poll(() => document.querySelector("main article .cm-queryblock")).not.toBeNull();
	});
});

describe("the list", () => {
	test("a click on a row shows that entry beside", async () => {
		await expect.element(card()).toBeVisible();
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

const lineOf = (title: string) =>
	[...document.querySelectorAll("main li[data-row]")].find((li) => li.textContent?.includes(title));
const tabsNow = () => repo.get(SETTINGS_ID)!.settings!.inboxTabs;

describe("to-dos", () => {
	const newTodo = () => page.getByRole("textbox", { name: "Neu in „To-dos“" });
	const fold = (name: RegExp) => page.getByRole("button", { name });
	const inPart = (title: string, part: string) =>
		lineOf(title)?.closest(`section[aria-label='${part}']`);

	test("a new one is typed in at the top; ticked off it folds under Erledigt, opened again it comes back", async () => {
		await expect.element(card()).toBeVisible();
		await expect.poll(titleNow).not.toBe("");
		const note = titleNow();
		await page.getByRole("tab", { name: /^To-dos/ }).click();
		await expect.element(newTodo()).toBeVisible();
		const before = document.querySelectorAll("main li[data-row]").length;
		// a list across the panel: no card beside it
		expect(document.querySelector("main article")).toBeNull();
		await newTodo().fill("Angebot schicken");
		await commands.keys("press", "Enter");
		await expect.poll(() => lineOf("Angebot schicken")).toBeTruthy();
		await expect.element(newTodo()).toHaveValue("");
		const made = repo.live().find((i) => i.title === "Angebot schicken")!;
		expect(made.type).toBe("sys:task");
		// the view is not the inbox: a new task lies in the list, not there
		expect(made.inbox).toBeUndefined();
		// at the top, and only the tab's entries: the notes waiting stay out of it
		expect(document.querySelector("main li[data-row]")?.textContent).toContain("Angebot schicken");
		expect(document.querySelectorAll("main li[data-row]").length).toBe(before + 1);
		expect(lineOf(note)).toBeFalsy();
		await page.getByRole("button", { name: "„Angebot schicken“ abhaken" }).click();
		await expect.poll(() => repo.get(made.id)?.props.p_status).toBe("st_done");
		await expect.poll(() => lineOf("Angebot schicken")).toBeFalsy();
		await fold(/^Erledigt · /).click();
		await expect.poll(() => inPart("Angebot schicken", "Erledigt")).toBeTruthy();
		expect(lineOf("Angebot schicken")?.querySelector(".line-through")).toBeTruthy();
		await page.getByRole("button", { name: "„Angebot schicken“ wieder öffnen" }).click();
		await expect.poll(() => repo.get(made.id)?.props.p_status).toBe("st_todo");
		await expect.poll(() => inPart("Angebot schicken", "Erledigt")).toBeFalsy();
		await expect.poll(() => lineOf("Angebot schicken")).toBeTruthy();
	});

	test("every task shows, in the inbox or not; a paused one folds under Pausiert", async () => {
		const project = repo.create({ title: "Relaunch", type: "sys:project", parents: [] });
		repo.create({ title: "Texte abnehmen", type: "sys:task", parents: [project] });
		const paused = repo.create({ title: "Auf Angebot warten", type: "sys:task", parents: [] });
		repo.setProp(paused, "p_status", "st_paused");
		await page.getByRole("tab", { name: /^To-dos/ }).click();
		await expect.poll(() => lineOf("Texte abnehmen")?.textContent).toContain("Relaunch");
		expect(lineOf("Auf Angebot warten"), "folded").toBeFalsy();
		await fold(/^Pausiert · 1/).click();
		await expect.poll(() => inPart("Auf Angebot warten", "Pausiert")).toBeTruthy();
	});

	test("the tab's menu chooses which status folds", async () => {
		const id = repo.create({ title: "Zahnarzt anrufen", type: "sys:task", parents: [] });
		repo.setProp(id, "p_status", "st_active");
		await page.getByRole("tab", { name: /^To-dos/ }).click();
		await expect.poll(() => lineOf("Zahnarzt anrufen")).toBeTruthy();
		await page.getByRole("tab", { name: /^To-dos/ }).click();
		await page.getByRole("button", { name: /^Eingeklappt/ }).click();
		await page.getByRole("button", { name: "In Bearbeitung" }).click();
		await expect.poll(() => tabsNow()[0]!.aside).toEqual(["st_paused", "st_active"]);
		await expect.poll(() => lineOf("Zahnarzt anrufen")).toBeFalsy();
		await commands.keys("press", "Escape");
		await expect.element(fold(/^In Bearbeitung, Pausiert · /)).toBeVisible();
	});

	test("done ones fold under Erledigt, the last done first, five until Alle", async () => {
		const minute = 60_000;
		for (let n = 1; n <= 6; n++) {
			const id = repo.create({ title: `Fertig ${n}`, type: "sys:task", parents: [] });
			repo.setProp(id, "p_status", "st_done");
			repo.change(id, (d) => metaMap(d).set("done", Date.now() - n * minute));
		}
		await page.getByRole("tab", { name: /^To-dos/ }).click();
		const rows = () =>
			[...document.querySelectorAll("main section[aria-label=Erledigt] li[data-row]")].map(
				(li) => li.querySelector("button[aria-expanded]")?.textContent,
			);
		await fold(/^Erledigt · /).click();
		await expect.poll(() => rows().length).toBe(5);
		expect(rows()).toEqual(["Fertig 1", "Fertig 2", "Fertig 3", "Fertig 4", "Fertig 5"]);
		await page.getByRole("button", { name: /^Alle anzeigen · / }).click();
		await expect.poll(() => rows()).toContain("Fertig 6");
	});

	test("a column's head sorts by it, again the other way round, a third time no more", async () => {
		const garden = repo.create({ title: "Aaa Garten", type: "sys:project", parents: [] });
		const move = repo.create({ title: "Zzz Umzug", type: "sys:project", parents: [] });
		repo.create({ title: "Hecke schneiden", type: "sys:task", parents: [garden] });
		repo.create({ title: "Kartons packen", type: "sys:task", parents: [move] });
		await page.getByRole("tab", { name: /^To-dos/ }).click();
		const order = () => {
			const rows = [...document.querySelectorAll("main li[data-row]")].map((li) => li.textContent);
			return [
				rows.findIndex((r) => r?.includes("Hecke schneiden")),
				rows.findIndex((r) => r?.includes("Kartons packen")),
			];
		};
		const head = page.getByRole("button", { name: "Nach „Projekt“ sortieren" });
		await head.click();
		await expect.poll(() => tabsNow()[0]!.sort).toEqual([{ key: "Projekt", desc: false }]);
		await expect.poll(() => order()[0]! < order()[1]!).toBe(true);
		await head.click();
		await expect.poll(() => tabsNow()[0]!.sort).toEqual([{ key: "Projekt", desc: true }]);
		await expect.poll(() => order()[0]! > order()[1]!).toBe(true);
		await head.click();
		await expect.poll(() => tabsNow()[0]!.sort).toBeUndefined();
	});

	test("a column's menu filters by its values and is reset", async () => {
		const id = repo.create({ title: "Läuft schon", type: "sys:task", parents: [] });
		repo.setProp(id, "p_status", "st_active");
		repo.create({ title: "Noch nicht", type: "sys:task", parents: [] });
		await page.getByRole("tab", { name: /^To-dos/ }).click();
		await expect.poll(() => lineOf("Noch nicht")).toBeTruthy();
		await page.getByRole("button", { name: "Sortieren und filtern: Status" }).click();
		await page.getByRole("button", { name: "In Bearbeitung" }).click();
		await commands.keys("press", "Escape");
		await expect.poll(() => lineOf("Noch nicht")).toBeFalsy();
		expect(lineOf("Läuft schon")).toBeTruthy();
		await page.getByRole("button", { name: "Filter zurücksetzen" }).first().click();
		await expect.poll(() => lineOf("Noch nicht")).toBeTruthy();
	});

	test("a line opens in place with its properties and what can be done with it", async () => {
		const project = repo.create({ title: "Relaunch", type: "sys:project", parents: [] });
		repo.create({ title: "Texte abnehmen", type: "sys:task", parents: [project] });
		await page.getByRole("tab", { name: /^To-dos/ }).click();
		await page.getByRole("button", { name: "Texte abnehmen", exact: true }).click();
		// its properties, as on its page
		await expect.element(page.getByText("Nicht begonnen").first()).toBeVisible();
		await expect.element(page.getByRole("button", { name: "Einsortieren" })).toBeVisible();
		// nothing of the inbox: it does not lie there
		expect(page.getByRole("button", { name: "Aus dem Eingang" }).query()).toBeNull();
	});

	test("by keys: the arrows choose a line, Enter opens it, Space ticks it off", async () => {
		repo.create({ title: "Zahnarzt anrufen", type: "sys:task", parents: [] });
		await page.getByRole("tab", { name: /^To-dos/ }).click();
		await expect.poll(() => lineOf("Zahnarzt anrufen")).toBeTruthy();
		const id = document
			.querySelector("main li[data-row]")!
			.getAttribute("data-row")!
			.split("/")[1]!;
		document.querySelector<HTMLElement>("[data-shelf-panel]")!.focus();
		await commands.keys("press", "ArrowDown");
		await commands.keys("press", "Enter");
		await expect.element(page.getByRole("button", { name: "Einsortieren" })).toBeVisible();
		document.querySelector<HTMLElement>("[data-shelf-panel]")!.focus();
		await commands.keys("press", "Space");
		await expect.poll(() => repo.get(id)?.props.p_status).toBe("st_done");
	});

	test("a type that starts done: a new one starts open, so it waits in the inbox", async () => {
		repo.change("sys:task", (d) => upsertProp(d, "p_status", { default: "st_done" }));
		await page.getByRole("tab", { name: /^To-dos/ }).click();
		await newTodo().fill("Rechnung prüfen");
		await commands.keys("press", "Enter");
		await expect.poll(() => repo.live().find((i) => i.title === "Rechnung prüfen")).toBeTruthy();
		const made = repo.live().find((i) => i.title === "Rechnung prüfen")!;
		expect(made.props.p_status).toBe("st_todo");
		await expect
			.element(page.getByRole("button", { name: "„Rechnung prüfen“ abhaken" }))
			.toBeVisible();
	});

	test("a line names its project and due date: shown before Enter, the task lies there, due then", async () => {
		const garden = repo.create({ title: "Garten", type: "sys:project", parents: [] });
		await page.getByRole("tab", { name: /^To-dos/ }).click();
		await newTodo().fill("Garten: Hecke schneiden morgen");
		await expect
			.element(page.getByRole("button", { name: /^Nicht in „Garten“ einsortieren/ }))
			.toBeVisible();
		await expect
			.element(page.getByRole("button", { name: /^Fällig .* nicht setzen/ }))
			.toBeVisible();
		await commands.keys("press", "Enter");
		await expect.poll(() => repo.live().find((i) => i.title === "Hecke schneiden")).toBeTruthy();
		const made = repo.live().find((i) => i.title === "Hecke schneiden")!;
		expect(made.type).toBe("sys:task");
		expect(repo.index().home(made.id)).toBe(garden);
		expect(made.props.p_due).toBe(addDaysISO(1));
		await expect.poll(() => lineOf("Hecke schneiden")?.textContent).toContain("Garten");
		await expect.element(newTodo()).toHaveValue("");
		expect(document.querySelector('button[aria-label^="Nicht in"]')).toBeNull();
	});

	test("a chip taken back, by a click or Backspace at the start, leaves its words in the title", async () => {
		repo.create({ title: "Garten", type: "sys:project", parents: [] });
		await page.getByRole("tab", { name: /^To-dos/ }).click();
		await newTodo().fill("Garten: Rasen mähen Fr");
		await page.getByRole("button", { name: /^Fällig .* nicht setzen/ }).click();
		await expect.element(page.getByRole("button", { name: /^Fällig/ })).not.toBeInTheDocument();
		await newTodo().click();
		await commands.keys("press", "Home");
		await commands.keys("press", "Backspace");
		await expect
			.element(page.getByRole("button", { name: /^Nicht in „Garten“/ }))
			.not.toBeInTheDocument();
		await expect.element(newTodo()).toHaveValue("Garten: Rasen mähen Fr");
		await commands.keys("press", "Enter");
		await expect
			.poll(() => repo.live().find((i) => i.title === "Garten: Rasen mähen Fr"))
			.toBeTruthy();
		const made = repo.live().find((i) => i.title === "Garten: Rasen mähen Fr")!;
		expect(made.parents).toEqual({});
		expect(made.props.p_due).toBeUndefined();
		// no such place: the line is a title as typed
		await newTodo().fill("Frage: wie geht das");
		expect(document.querySelector('button[aria-label^="Nicht in"]')).toBeNull();
	});

	test("its type deleted, the tab says so and makes nothing new", async () => {
		deleteType(repo.writer, repo.index(), "sys:task", { mode: "tag", tag: "task" }, "Task");
		await page.getByRole("tab", { name: /^To-dos/ }).click();
		await expect.element(page.getByText("Typ gelöscht: Task")).toBeVisible();
		expect(document.querySelector('input[aria-label^="Neu in"]')).toBeNull();
	});
});

describe("tabs of one's own", () => {
	test('"+" adds one for a type; what is typed in there gets that type', async () => {
		await expect.element(card()).toBeVisible();
		await page.getByRole("button", { name: "Ansicht hinzufügen" }).click();
		await page.getByRole("button", { name: "Projekte", exact: true }).click();
		await expect
			.element(page.getByRole("tab", { name: /^Projekte/ }))
			.toHaveAttribute("aria-selected", "true");
		await page.getByRole("textbox", { name: "Neu in „Projekte“" }).fill("Umzug");
		await commands.keys("press", "Enter");
		await expect.poll(() => repo.live().find((i) => i.title === "Umzug")?.type).toBe("sys:project");
		expect(tabsNow().map((x) => x.name)).toEqual(["To-dos", "Projekte"]);
	});

	test("a new entry gets what the filter asks for: a tag; without a status, no circle", async () => {
		repo.change(SETTINGS_ID, (d) =>
			setTab(d, "v_calls", { kind: "list", name: "Anrufe", pos: "x", where: { tag: "anruf" } }),
		);
		await page.getByRole("tab", { name: /^Anrufe/ }).click();
		await page.getByRole("textbox", { name: "Neu in „Anrufe“" }).fill("Lena");
		await commands.keys("press", "Enter");
		await expect.poll(() => repo.live().find((i) => i.title === "Lena")?.tags).toEqual(["anruf"]);
		await expect.poll(() => lineOf("Lena")).toBeTruthy();
		expect(document.querySelector('button[aria-label="„Lena“ abhaken"]')).toBeNull();
	});

	test("a line shows the place unless the tab chose its own columns", async () => {
		const project = repo.create({ title: "Umbau", type: "sys:project", parents: [] });
		repo.create({ title: "Maler anrufen", tags: ["anruf"], parents: [project], inbox: Date.now() });
		repo.change(SETTINGS_ID, (d) =>
			setTab(d, "v_calls", { kind: "list", name: "Anrufe", pos: "x", where: { tag: "anruf" } }),
		);
		await page.getByRole("tab", { name: /^Anrufe/ }).click();
		await expect.poll(() => lineOf("Maler anrufen")?.textContent).toContain("Umbau");
		repo.change(SETTINGS_ID, (d) => setTab(d, "v_calls", { columns: ["Priorität"] }));
		await expect.poll(() => lineOf("Maler anrufen")?.textContent).not.toContain("Umbau");
	});

	test("renamed and removed from its menu", async () => {
		await page.getByRole("tab", { name: /^To-dos/ }).click();
		// the shown tab once more: its menu
		await page.getByRole("tab", { name: /^To-dos/ }).click();
		await page.getByRole("textbox", { name: "Name der Ansicht" }).fill("Aufgaben");
		await commands.keys("press", "Enter");
		await expect.poll(() => tabsNow()[0]?.name).toBe("Aufgaben");
		await expect
			.element(page.getByRole("tab", { name: /^Aufgaben/ }))
			.toHaveAttribute("aria-selected", "true");
		await page.getByRole("button", { name: "Ansicht löschen" }).click();
		await expect.poll(() => tabsNow().length).toBe(0);
		await expect
			.element(page.getByRole("tab", { name: /^Eingang/ }))
			.toHaveAttribute("aria-selected", "true");
	});
});

describe("the head", () => {
	test("no estimate of how long sorting takes", async () => {
		await expect.element(card()).toBeVisible();
		expect(document.querySelector("main header")?.textContent).not.toMatch(/Min\./);
	});

	test("the close button sits as far from the top as from the right", async () => {
		const close = page.getByRole("button", { name: "Schließen" });
		await expect.element(close).toBeVisible();
		const panel = document.querySelector("[role=dialog]")!.getBoundingClientRect();
		const icon = close.element().querySelector("svg")!.getBoundingClientRect();
		expect(Math.abs(icon.top - panel.top - (panel.right - icon.right))).toBeLessThanOrEqual(1);
	});
});
