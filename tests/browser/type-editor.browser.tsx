// "Typ bearbeiten" is laid out like the app's settings: Eigenschaften lists the properties, each
// opens a page of its own with a way back; a status option moves to another group from its colour.

import { todayISO } from "@orbis/core/date";
import { removeProp, upsertProp } from "@orbis/core/model";
import { BLOCKED_BY, SYS } from "@orbis/core/setup";
import { afterEach, expect, test } from "vitest";
import { page } from "vitest/browser";
import { cleanup, render } from "vitest-browser-react";
import { useRepo } from "../../packages/ui/src/hooks";
import { ScopeContext } from "../../packages/ui/src/scope";
import { setStatus } from "../../packages/ui/src/ui/Row";
import { AppToaster } from "../../packages/ui/src/ui/toasts";
import { TypeEditor } from "../../packages/ui/src/views/TypeEditor";
import { noFiles, noop, workspace } from "./workspace";

afterEach(() => cleanup());

/** As in the app: the editor gets the type anew after each change. */
function Host() {
	return <TypeEditor item={useRepo().get(SYS.project)!} onClose={noop} />;
}

async function setup() {
	const repo = await workspace(false);
	await render(
		<ScopeContext.Provider value={{ id: "w1", repo, files: noFiles }}>
			<Host />
			<AppToaster />
		</ScopeContext.Provider>,
	);
	const dialog = page.getByRole("dialog");
	return { repo, dialog, schema: () => repo.get(SYS.project)!.schema! };
}

/** The editor opens on Allgemein; most tests go on to the properties. */
async function setupProps() {
	const s = await setup();
	await s.dialog
		.getByRole("navigation")
		.getByRole("button", { name: /^Eigenschaften/ })
		.click();
	return {
		...s,
		/** Opens the page of the property called `name` from the list. */
		openProp: (name: string) =>
			s.dialog
				.getByRole("button", { name: new RegExp(`^${name}`) })
				.first()
				.click(),
	};
}

test("the editor opens on Allgemein", async () => {
	const { dialog, schema } = await setup();
	await expect
		.element(dialog.getByRole("navigation").getByRole("button", { name: "Allgemein" }))
		.toHaveAttribute("aria-current", "page");
	await expect.element(dialog.getByRole("textbox").first()).toHaveValue(schema().name);
	// has a border, so it shows focus the way every such field does
	await expect.element(dialog.getByRole("textbox").first()).toHaveClass("framed");
});

test("a renamed type gets its new plural, also after a visit to that field", async () => {
	const { dialog, schema } = await setup();
	const name = dialog.getByRole("textbox", { name: "Name des Typs" });
	const plural = dialog.getByRole("textbox", { name: "Liste heißt" });
	await expect.element(plural).toHaveValue("Projekte");
	await name.fill("Buch");
	await plural.click();
	await expect.element(plural).toHaveValue("Bücher");
	await expect.element(plural).toHaveFocus();
	await name.click();
	expect(schema()).toMatchObject({ name: "Buch", plural: undefined });
});

test("removing a property shows the list again, its values stay", async () => {
	const { dialog, schema, openProp } = await setupProps();
	const prop = schema().properties.find((p) => p.kind === "date")!;
	await openProp(prop.name);
	await dialog.getByRole("button", { name: "Eigenschaft entfernen", exact: true }).click();
	await expect.poll(() => schema().removedProperties.map((p) => p.id)).toContain(prop.id);
	await expect.element(dialog.getByText("Oben als Badges")).toBeVisible();
});

test("one step down moves a property after the next one", async () => {
	const { dialog, schema } = await setupProps();
	const [first, second] = schema().properties;
	await dialog.getByRole("button", { name: "Nach unten" }).first().click({ force: true });
	await expect
		.poll(() =>
			schema()
				.properties.slice(0, 2)
				.map((p) => p.id),
		)
		.toEqual([second!.id, first!.id]);
});

test("a status option moves to another group", async () => {
	const { dialog, schema, openProp } = await setupProps();
	const status = () => schema().properties.find((p) => p.kind === "status")!;
	const option = status().options!.find((o) => (o.group ?? "todo") === "active")!;
	await openProp(status().name);
	const row = dialog
		.getByRole("textbox", { name: "Name der Option" })
		.and(page.elementLocator(document.querySelector(`input[value="${option.name}"]`)!));
	await page
		.elementLocator(row.element().closest("[draggable]")!)
		.getByRole("button", { name: "Farbe und Gruppe" })
		.click();
	await page.getByRole("radio", { name: "Erledigt" }).click();
	await expect.poll(() => status().options!.find((o) => o.id === option.id)?.group).toBe("done");
});

test("the badges and the rows below are two cards, each sorted on its own", async () => {
	const { repo, dialog, schema } = await setupProps();
	const card = (title: string) =>
		[...dialog.element().querySelectorAll("section")].find(
			(s) => s.querySelector("h3")?.textContent === title,
		)!;
	const names = (title: string) =>
		[...card(title).querySelectorAll("[draggable] .font-medium")].map((e) => e.textContent);
	expect(names("Oben als Badges")).toEqual(["Status", "Priorität", "Tasks", "Blockiert durch"]);
	expect(names("Darunter als Zeilen")).toEqual(["Zeitraum", "Zusammenfassung", "Fortschritt"]);
	// the last badge has no step down into the rows
	const down = card("Oben als Badges").querySelectorAll('button[aria-label="Nach unten"]');
	expect((down[3] as HTMLButtonElement).disabled).toBe(true);
	// a selection made multiple leaves the badges
	repo.change(SYS.project, (d) => upsertProp(d, "p_priority", { multiple: true }));
	await expect.poll(() => names("Oben als Badges")).toEqual(["Status", "Tasks", "Blockiert durch"]);
	expect(schema().properties.some((p) => p.id === "p_priority")).toBe(true);
});

test("the add button sits beside the heading; back from the new property, its row has the focus", async () => {
	const { dialog, schema } = await setupProps();
	const heading = dialog.getByRole("heading", { name: "Eigenschaften", level: 2 });
	expect(heading.element().parentElement!.querySelector("button")!.textContent).toContain(
		"Eigenschaft hinzufügen",
	);
	await dialog.getByRole("button", { name: "Eigenschaft hinzufügen" }).click();
	await page.getByPlaceholder("Name").fill("Budget");
	await page.getByRole("button", { name: "Hinzufügen", exact: true }).click();
	await expect
		.element(dialog.getByRole("textbox", { name: "Name", exact: true }))
		.toHaveValue("Budget");
	// on a property's page there is no add button
	expect(dialog.getByRole("button", { name: "Eigenschaft hinzufügen" }).query()).toBeNull();
	await dialog.getByRole("button", { name: "Zurück", exact: true }).click();
	const row = dialog.getByRole("button", { name: /^Budget/ });
	await expect.element(row).toHaveFocus();
	expect(schema().properties.some((p) => p.name === "Budget")).toBe(true);
});

test("a type without properties shows one card with the button in it", async () => {
	const { repo, dialog, schema } = await setupProps();
	repo.change(SYS.project, (d) => {
		for (const p of schema().properties) removeProp(d, p.id);
	});
	await expect.element(dialog.getByText("Noch keine Eigenschaften.")).toBeVisible();
	expect(dialog.getByText("Oben als Badges").query()).toBeNull();
	expect(dialog.getByRole("button", { name: "Eigenschaft hinzufügen" }).elements()).toHaveLength(1);
});

test("a relation gets an other side on request, and a mirror names the relation it shows", async () => {
	const { repo, dialog, openProp } = await setupProps();
	const mirrors = () =>
		repo.get(SYS.task)!.schema!.properties.filter((p) => p.mirror?.prop === BLOCKED_BY);
	await openProp("Blockiert durch");
	const side = dialog.getByRole("combobox", { name: "Gegenseite" });
	await expect.element(side).toHaveValue("");
	await expect
		.element(dialog.getByRole("textbox", { name: "Name der Gegenrichtung" }))
		.toBeVisible();
	await side.selectOptions("Task");
	await expect.poll(() => mirrors().map((p) => p.name)).toEqual(["Projekte"]);
	await expect
		.element(dialog.getByText("Bei Task heißt sie „Projekte“.", { exact: false }))
		.toBeVisible();
	// with an other side the name of the other direction is that property's name
	await expect
		.element(dialog.getByRole("textbox", { name: "Name der Gegenrichtung" }))
		.not.toBeInTheDocument();
	await side.selectOptions("Keine, nur in eine Richtung");
	await expect.poll(mirrors).toEqual([]);
	// the template's Tasks show where they come from
	await dialog.getByRole("button", { name: "Zurück", exact: true }).click();
	await openProp("Tasks");
	await expect.element(dialog.getByText("Task › Projekt")).toBeVisible();
	await expect
		.element(dialog.getByRole("combobox", { name: "Gegenseite" }))
		.not.toBeInTheDocument();
});

test("a status sets a date along with it, and ticking off is taken back with it", async () => {
	const { repo, dialog, openProp } = await setupProps();
	await openProp("Status");
	await dialog.getByRole("button", { name: "„Erledigt“ setzt auch …" }).click();
	const menu = page.elementLocator(document.body);
	await menu.getByRole("button", { name: "Zeitraum" }).click();
	await menu.getByRole("button", { name: "Heute" }).click();
	await expect.element(dialog.getByRole("button", { name: "Zeitraum Heute" })).toBeVisible();

	const id = repo.create({ title: "Relaunch", type: SYS.project });
	await expect.poll(() => repo.get(id)?.props.p_status).toBe("st_backlog");
	const { props } = repo.get(id)!;
	await setStatus(repo.get(id)!, "st_done", repo);
	await expect.poll(() => repo.get(id)!.props.p_period).toBe(todayISO());
	await page.getByRole("button", { name: "Rückgängig" }).click();
	await expect.poll(() => repo.get(id)!.props).toEqual(props);

	await dialog.getByRole("button", { name: "Zeitraum Heute" }).click();
	await menu.getByRole("button", { name: "Nicht mehr setzen" }).click();
	await expect
		.element(dialog.getByRole("button", { name: "Zeitraum Heute" }))
		.not.toBeInTheDocument();
});
