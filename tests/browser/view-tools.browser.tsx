// A type's view is filtered and sorted from its toolbar: the filter's menu has a line per field with
// its choices beside it, the sort's menu lists the fields. A click on a column's head sorts too.

import { setTab, type ViewTab } from "@orbis/core/model";
import { SYS } from "@orbis/core/presets";
import type { Cond } from "@orbis/core/query";
import { useState } from "react";
import { afterEach, beforeEach, expect, test } from "vitest";
import { page, userEvent } from "vitest/browser";
import { cleanup } from "vitest-browser-react";
import { useIndex } from "../../packages/ui/src/hooks";
import { FilterMenu } from "../../packages/ui/src/ui/FilterMenu";
import { Dialog } from "../../packages/ui/src/ui/primitives";
import { QueryEditor } from "../../packages/ui/src/ui/QueryEditor";
import { ViewSettings } from "../../packages/ui/src/ui/ViewSettings";
import { useViewFields } from "../../packages/ui/src/ui/view-fields";
import { TypeList } from "../../packages/ui/src/views/Lists";
import { noop, renderIn, workspace } from "./workspace";

beforeEach(() => localStorage.clear());
afterEach(() => cleanup());

let where: Cond | undefined;
let look: Partial<ViewTab> = {};

function Tools({ start, part }: { start?: Cond; part?: "sort" }) {
	const fields = useViewFields({ type: SYS.task });
	const [cond, setCond] = useState(start);
	const [tab, setTab] = useState<ViewTab>({ id: "t", pos: "a", kind: "table" });
	where = cond;
	look = tab;
	return (
		<>
			<FilterMenu base={{ type: SYS.task }} fields={fields} onChange={setCond} where={cond} />
			<ViewSettings
				fields={fields}
				groups={[]}
				onLook={(p) => setTab({ ...tab, ...p })}
				part={part}
				tab={tab}
			/>
		</>
	);
}

function Editor() {
	const [cond, setCond] = useState<Cond | undefined>({ type: SYS.task });
	where = cond;
	return (
		<Dialog onClose={noop} title="Filter">
			<QueryEditor def={{ where: cond }} onChange={(d) => setCond(d.where)} />
		</Dialog>
	);
}

const Tasks = () => <TypeList type={useIndex().get(SYS.task)!} />;

async function setup(start?: Cond, part?: "sort") {
	const repo = await workspace();
	await renderIn(repo, <Tools part={part} start={start} />);
}
const button = (name: string | RegExp) => page.getByRole("button", { name });
const line = (name: string | RegExp) => page.getByRole("menuitem", { name });
const choice = (name: string) => page.getByRole("menuitemcheckbox", { name, exact: true });

test("a line of the filter's menu opens its choices; several mean one of them, 'all' none", async () => {
	await setup();
	await button("Filter").click();
	await line(/^Priorität/).click();
	await choice("Hoch").click();
	expect(where).toEqual({ prop: "Priorität", op: ":", value: "Hoch" });
	await choice("Mittel").click();
	expect(where).toEqual({
		or: [
			{ prop: "Priorität", op: ":", value: "Hoch" },
			{ prop: "Priorität", op: ":", value: "Mittel" },
		],
	});
	await expect.element(line("Priorität Hoch, Mittel")).toBeVisible();
	await line("Vergleich ändern").click();
	await choice("ist nicht").click();
	expect(where).toHaveProperty("not");
	await line("Vergleich ändern").click();
	await choice("ist leer").click();
	expect(where).toEqual({ prop: "Priorität", op: "empty" });
	await choice("Alle").click();
	expect(where).toBeUndefined();
});

test("what a view is filtered by already stands on its line, whatever it is stored as", async () => {
	await setup({
		and: [{ status: "open" }, { prop: "due", op: ">=", value: "+0d" }, { inbox: true }],
	});
	await button("Filter, 3 aktiv").click();
	await expect.element(line("Status offen")).toBeVisible();
	await expect.element(line("Fällig ab heute")).toBeVisible();
	// one more on the same date: from … until …
	await line("Fällig ab heute").click();
	await line("Weitere Bedingung").click();
	await line("Fällig Alle").click();
	await line("Vergleich ändern").click();
	await choice("bis").click();
	await choice("in 7 Tagen").click();
	await line(/^Bedingung entfernen/).click();
	expect(where).toEqual({
		and: [
			{ status: "open" },
			{ prop: "due", op: ">=", value: "+0d" },
			{ prop: "Fällig", op: "<=", value: "+7d" },
		],
	});
	// a status group is always "is": a comparison chosen before does not come back after it
	await line("Status offen").click();
	await line("Vergleich ändern").click();
	await choice("ist nicht").click();
	await choice("aktiv").click();
	await choice("Pausiert").click();
	await expect.element(line("Status Pausiert")).toBeVisible();
	await line("Alle Filter entfernen").click();
	expect(where).toBeUndefined();
});

test("a new pill of the query editor opens the same choices, also in a dialog", async () => {
	const repo = await workspace();
	await renderIn(repo, <Editor />);
	const set = () => (where as { and: Cond[] }).and[1];
	await button("Bedingung").click();
	await userEvent.type(page.getByRole("textbox", { name: "Filtern nach …" }), "Prio");
	await userEvent.keyboard("{ArrowDown}");
	await expect.element(button("Priorität")).toHaveFocus();
	await userEvent.keyboard("{Enter}");
	// open at once; without a value it filters nothing and stays
	await choice("Hoch").click();
	expect(set()).toEqual({ prop: "Priorität", op: ":", value: "Hoch" });
	await choice("Hoch").click();
	expect(set()).toEqual({ prop: "Priorität", op: ":" });
	await line("Vergleich ändern").click();
	await choice("ist nicht").click();
	await choice("Mittel").click();
	expect(set()).toEqual({ prop: "Priorität", op: "!=", value: "Mittel" });
	await userEvent.keyboard("{Escape}");
	await button("Priorität ist nicht Mittel").click();
	await line("Filter entfernen").click();
	expect(where).toEqual({ type: SYS.task });
});

test("a condition on linked entries, typed as text, reads in words on its pill", async () => {
	const repo = await workspace();
	await renderIn(repo, <Editor />);
	await button("Als Text").click();
	const text = page.getByRole("textbox", { name: "Abfrage" });
	await userEvent.fill(text, "typ:Task Projekt.status:aktiv");
	await userEvent.keyboard("{Enter}");
	await button("Projekt › Status: aktiv").click();
	await button("Umkehren (nicht …)").click();
	expect(where).toMatchObject({
		and: [{ type: SYS.task }, { not: { prop: "Projekt.status", op: ":", value: "active" } }],
	});
	await expect.element(button("Projekt › Status enthält nicht aktiv")).toBeVisible();
});

test("a page chosen beside 'this page' leaves it in", async () => {
	const here: Cond = { prop: "Projekt", op: ":", value: { ref: { this: true } } };
	await setup(here);
	await button("Filter, 1 aktiv").click();
	await line("Projekt diese Seite").click();
	await page.getByRole("menuitemcheckbox").nth(1).click();
	expect(where).toMatchObject({ or: [here, { value: { ref: { id: expect.any(String) } } }] });
});

test("a relation offers the pages the entries name, with a search", async () => {
	await setup();
	await button("Filter").click();
	await line(/^Projekt/).click();
	const first = page.getByRole("menuitemcheckbox").nth(1);
	const name = first.element().querySelector("span.truncate")!.textContent!;
	await userEvent.type(page.getByRole("textbox", { name: "Suchen …" }), name.slice(0, 6));
	await page.getByRole("menuitemcheckbox").filter({ hasText: name }).click();
	expect(where).toMatchObject({ prop: "Projekt", op: ":", value: { ref: {} } });
	await expect.element(line(`Projekt ${name}`)).toBeVisible();
});

test("the view's menu leads to grouping", async () => {
	await setup();
	await button(/Gruppieren/).click();
	await button("Priorität").click();
	expect(look.group).toBe("Priorität");
	await button("Leere Gruppen ausblenden").click();
	expect(look.hideEmpty).toBe(true);
});

test("the sort's menu sorts by a field, turns it round, adds another and clears them", async () => {
	await setup(undefined, "sort");
	await button("Fällig").click();
	expect(look.sort).toEqual([{ key: "Fällig" }]);
	await button("Fällig aufsteigend").click();
	expect(look.sort).toEqual([{ key: "Fällig", desc: true }]);
	await button("Danach nach Titel sortieren").click();
	expect(look.sort).toEqual([{ key: "Fällig", desc: true }, { key: "title" }]);
	await button("Sortierung löschen").click();
	expect(look.sort).toEqual([]);
});

test("the arrow keys lead through the menus of a view, page by page", async () => {
	const repo = await workspace();
	await renderIn(repo, <Tasks />);
	const tab = () => repo.get(SYS.task)!.schema!.views![0]!;
	await button("Sortieren").click();
	await userEvent.keyboard("{ArrowDown}");
	await expect.element(button("Titel").last()).toHaveFocus();
	await userEvent.keyboard("{Enter}");
	expect(tab().sort).toEqual([{ key: "title" }]);
	await userEvent.keyboard("{Escape}");
	await button("Ansicht einrichten").click();
	await userEvent.keyboard("gru{Enter}");
	await expect.element(button("Ohne")).toBeVisible();
	await userEvent.keyboard("{ArrowDown}");
	await expect.element(button("Ohne")).toHaveFocus();
	await userEvent.keyboard("{ArrowDown}{Enter}");
	expect(tab().group).toBe("status");
});

test("a filter set and taken back is no draft: the view follows what is saved elsewhere", async () => {
	const repo = await workspace();
	repo.change(SYS.task, (d) => setTab(d, "v_byproject", { where: null }));
	await renderIn(repo, <Tasks />);
	await button("Filter").click();
	await line(/^Priorität/).click();
	await choice("Hoch").click();
	await expect.element(page.getByText("Verwerfen")).toBeInTheDocument();
	await choice("Hoch").click();
	await expect.element(page.getByText("Verwerfen")).not.toBeInTheDocument();
	await userEvent.keyboard("{Escape}{Escape}");
	repo.change(SYS.task, (d) => setTab(d, "v_byproject", { where: { status: "open" } }));
	await expect.element(button("Filter, 1 aktiv")).toBeVisible();
	await expect.element(page.getByText("Verwerfen")).not.toBeInTheDocument();
});

test("a click on a column's head sorts by it: ascending, descending, not at all", async () => {
	const repo = await workspace();
	await renderIn(repo, <Tasks />);
	const head = (name: string) => page.getByRole("columnheader", { name, exact: true }).first();
	const sort = () => repo.get(SYS.task)!.schema!.views![0]!.sort;
	// the view is sorted by "due", which is this column
	await expect.element(head("Fällig")).toHaveAttribute("aria-sort", "ascending");
	await head("Fällig").getByRole("button").click();
	await expect.element(head("Fällig")).toHaveAttribute("aria-sort", "descending");
	await head("Titel").getByRole("button").click();
	expect(sort()).toEqual([{ key: "title" }]);
	await expect.element(head("Fällig")).not.toHaveAttribute("aria-sort");
	const titles = () =>
		[...document.querySelectorAll("section")]
			.map((s) => [...s.querySelectorAll("tbody a")].map((a) => a.textContent!))
			.find((x) => x.length > 1)!;
	const up = titles();
	await head("Titel").getByRole("button").click();
	expect(sort()).toEqual([{ key: "title", desc: true }]);
	expect(titles()).not.toEqual(up);
	await head("Titel").getByRole("button").click();
	expect(sort() ?? []).toEqual([]);
	// sorting has its own button here, so the view's menu leaves it out
	await button("Ansicht einrichten").click();
	await expect.element(button(/^Gruppieren/)).toBeVisible();
	expect(button(/^Sortieren/).elements()).toHaveLength(1);
});
