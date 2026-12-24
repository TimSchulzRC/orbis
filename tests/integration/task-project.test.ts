// "Projekt" through the agent operations: the schema names it, `get` shows it, and setting it places the entry.
import { afterAll, beforeEach, expect, test } from "bun:test";
import type { Ops } from "@orbis/server/ops";
import { storeWriter } from "@orbis/server/setup";
import type { Store } from "@orbis/server/store";
import { addCard, removeTempDirs } from "../support/helpers";
import { setupStore } from "../support/store";

afterAll(removeTempDirs);

let ops: Ops;
let s: Store;
const A = "agent:test";
beforeEach(() => {
	({ ops, s } = setupStore("orbis-task-project-"));
	addCard(storeWriter(s, "system:setup"));
	s.flush();
});

const typeOf = (name: string) => ops.schema().types.find((t) => t.name === name)!;
const propOf = (type: string, name: string) =>
	typeOf(type).properties.find((p: { name: string }) => p.name === name);

const placeOf = (title: string) => {
	const ix = s.index();
	const id = ix.resolveTitle(title)!;
	return ix.get(ix.parentOf(id))?.title;
};

test("the schema names it, get shows the project, update and create place the entry", () => {
	expect(propOf("Task", "Projekt")).toMatchObject({
		kind: "relation",
		above: "Projekt",
		other_side: "Projekt › Tasks",
	});
	expect(propOf("Projekt", "Tasks")).toMatchObject({
		kind: "relation",
		multiple: true,
		other_side: "Task › Projekt (its other side)",
	});
	ops.create({ title: "Relaunch", type: "Projekt" }, A);
	ops.create({ title: "Website", type: "Projekt" }, A);
	ops.create({ title: "Seiten", type: "Task", parent: "Relaunch" }, A);
	ops.create({ title: "Startseite", type: "Task", parent: "Seiten" }, A);
	expect(ops.get("Startseite").properties).toMatchObject({ Projekt: ["Relaunch"] });
	ops.update("Seiten", { properties: { Projekt: "Website" } }, A);
	expect(placeOf("Seiten")).toBe("Website");
	expect(ops.get("Startseite").properties).toMatchObject({ Projekt: ["Website"] });
	ops.create({ title: "Impressum", type: "Task", properties: { Projekt: "[[Website]]" } }, A);
	expect(placeOf("Impressum")).toBe("Website");
	expect(() => ops.update("Startseite", { properties: { Projekt: null } }, A)).toThrow(
		'"Startseite" gets its "Projekt" from "Seiten" above it',
	);
	expect(() => ops.update("Seiten", { properties: { Projekt: "Impressum" } }, A)).toThrow(
		'"Impressum" is not a Projekt.',
	);
	ops.update("Seiten", { properties: { Projekt: "" } }, A);
	expect(placeOf("Seiten")).toBeUndefined();
});

test("Tasks of a project: adding a task places it there, get lists them", () => {
	ops.create({ title: "Relaunch", type: "Projekt" }, A);
	ops.create({ title: "Seiten", type: "Task" }, A);
	ops.create({ title: "Texte", type: "Task" }, A);
	ops.update("Relaunch", { properties: { Tasks: ["Seiten", "Texte"] } }, A);
	expect(placeOf("Seiten")).toBe("Relaunch");
	expect(ops.get("Texte").properties).toMatchObject({ Projekt: ["Relaunch"] });
	expect((ops.get("Relaunch").properties as { Tasks: string[] }).Tasks.sort()).toEqual([
		"Seiten",
		"Texte",
	]);
	ops.create({ title: "Website", type: "Projekt", properties: { Tasks: "Texte" } }, A);
	expect(placeOf("Texte")).toBe("Website");
	expect(() => ops.update("Relaunch", { properties: { Tasks: "Website" } }, A)).toThrow(
		'"Website" is not a Task.',
	);
	// emptying takes the tasks out; a sub-task goes along with its task, also below a note in it
	ops.create({ title: "Entwürfe", parent: "Seiten" }, A);
	ops.create({ title: "Unterseite", type: "Task", parent: "Entwürfe" }, A);
	ops.update("Relaunch", { properties: { Tasks: [] } }, A);
	expect(placeOf("Seiten")).toBeUndefined();
	expect(placeOf("Unterseite")).toBe("Entwürfe");
});

test("for an inbox entry the agent suggests the project as its place", () => {
	ops.create({ title: "Website", type: "Projekt" }, A);
	const idea = ops.create({ title: "Favicon tauschen" }, A);
	ops.suggest(idea.id, { type: "Task", properties: { Projekt: "Website" } }, "test", A);
	const it = s.records.get(idea.id)!;
	expect(it.suggestion?.parent).toBe(s.index().resolveTitle("Website")!);
	expect(it.suggestion?.props).toBeUndefined();
	expect(placeOf("Favicon tauschen")).toBeUndefined();
});

test("define a relation that follows the place, with and without an other side", () => {
	ops.defineType(
		{
			name: "Ticket",
			properties: [
				{ name: "Kunde", kind: "relation", above: "Projekt", other_side: { name: "Tickets" } },
				{ name: "Kontakt", kind: "relation", target: "type:Notiz" },
			],
		},
		A,
	);
	expect(propOf("Ticket", "Kunde")).toMatchObject({
		above: "Projekt",
		other_side: "Projekt › Tickets",
	});
	expect(propOf("Ticket", "Kontakt")?.other_side).toBeUndefined();
	ops.create({ title: "Nordlicht", type: "Projekt" }, A);
	ops.create({ title: "Login klemmt", type: "Ticket", parent: "Nordlicht" }, A);
	expect(ops.get("Login klemmt").properties).toMatchObject({ Kunde: ["Nordlicht"] });
	expect(ops.get("Nordlicht").properties).toMatchObject({ Tickets: ["Login klemmt"] });
	ops.updateType("Ticket", { change_properties: [{ property: "Kunde", other_side: null }] }, A);
	expect(propOf("Projekt", "Tickets")).toBeUndefined();
	ops.updateType("Ticket", { remove_properties: ["Kunde"] }, A);
});

test("a relation that follows another type loses its other side on the old one", () => {
	ops.defineType(
		{
			name: "Ticket",
			properties: [
				{ name: "Kunde", kind: "relation", above: "Projekt", other_side: { name: "Tickets" } },
			],
		},
		A,
	);
	ops.updateType("Ticket", { change_properties: [{ property: "Kunde", above: "Karte" }] }, A);
	expect(propOf("Ticket", "Kunde")).toMatchObject({ above: "Karte" });
	expect(propOf("Projekt", "Tickets")).toBeUndefined();
});
