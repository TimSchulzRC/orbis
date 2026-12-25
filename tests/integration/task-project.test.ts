// "Projekt" through the agent operations: the schema names it, `get` shows it, and setting it places the entry.
import { afterAll, beforeEach, expect, test } from "bun:test";
import type { Ops } from "@orbis/server/ops";
import { create, suggest, update } from "@orbis/server/ops/items";
import { get } from "@orbis/server/ops/read";
import { defineType, schema, updateType } from "@orbis/server/ops/types";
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

const typeOf = (name: string) => schema(ops).types.find((t) => t.name === name)!;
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
	create(ops, { title: "Relaunch", type: "Projekt" }, A);
	create(ops, { title: "Website", type: "Projekt" }, A);
	create(ops, { title: "Seiten", type: "Task", parent: "Relaunch" }, A);
	create(ops, { title: "Startseite", type: "Task", parent: "Seiten" }, A);
	expect(get(ops, "Startseite").properties).toMatchObject({ Projekt: ["Relaunch"] });
	update(ops, "Seiten", { properties: { Projekt: "Website" } }, A);
	expect(placeOf("Seiten")).toBe("Website");
	expect(get(ops, "Startseite").properties).toMatchObject({ Projekt: ["Website"] });
	create(ops, { title: "Impressum", type: "Task", properties: { Projekt: "[[Website]]" } }, A);
	expect(placeOf("Impressum")).toBe("Website");
	expect(() => update(ops, "Startseite", { properties: { Projekt: null } }, A)).toThrow(
		'"Startseite" gets its "Projekt" from "Seiten" above it',
	);
	expect(() => update(ops, "Seiten", { properties: { Projekt: "Impressum" } }, A)).toThrow(
		'"Impressum" is not a Projekt.',
	);
	update(ops, "Seiten", { properties: { Projekt: "" } }, A);
	expect(placeOf("Seiten")).toBeUndefined();
});

test("Tasks of a project: adding a task places it there, get lists them", () => {
	create(ops, { title: "Relaunch", type: "Projekt" }, A);
	create(ops, { title: "Seiten", type: "Task" }, A);
	create(ops, { title: "Texte", type: "Task" }, A);
	update(ops, "Relaunch", { properties: { Tasks: ["Seiten", "Texte"] } }, A);
	expect(placeOf("Seiten")).toBe("Relaunch");
	expect(get(ops, "Texte").properties).toMatchObject({ Projekt: ["Relaunch"] });
	expect((get(ops, "Relaunch").properties as { Tasks: string[] }).Tasks.sort()).toEqual([
		"Seiten",
		"Texte",
	]);
	create(ops, { title: "Website", type: "Projekt", properties: { Tasks: "Texte" } }, A);
	expect(placeOf("Texte")).toBe("Website");
	expect(() => update(ops, "Relaunch", { properties: { Tasks: "Website" } }, A)).toThrow(
		'"Website" is not a Task.',
	);
	// emptying takes the tasks out; a sub-task goes along with its task, also below a note in it
	create(ops, { title: "Entwürfe", parent: "Seiten" }, A);
	create(ops, { title: "Unterseite", type: "Task", parent: "Entwürfe" }, A);
	update(ops, "Relaunch", { properties: { Tasks: [] } }, A);
	expect(placeOf("Seiten")).toBeUndefined();
	expect(placeOf("Unterseite")).toBe("Entwürfe");
});

test("for an inbox entry the agent suggests the project as its place", () => {
	create(ops, { title: "Website", type: "Projekt" }, A);
	const idea = create(ops, { title: "Favicon tauschen" }, A);
	suggest(ops, idea.id, { type: "Task", properties: { Projekt: "Website" } }, "test", A);
	const it = s.records.get(idea.id)!;
	expect(it.suggestion?.parent).toBe(s.index().resolveTitle("Website")!);
	expect(it.suggestion?.props).toBeUndefined();
	expect(placeOf("Favicon tauschen")).toBeUndefined();
});

test("define a relation that follows the place, with and without an other side", () => {
	defineType(
		ops,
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
	create(ops, { title: "Nordlicht", type: "Projekt" }, A);
	create(ops, { title: "Login klemmt", type: "Ticket", parent: "Nordlicht" }, A);
	expect(get(ops, "Login klemmt").properties).toMatchObject({ Kunde: ["Nordlicht"] });
	expect(get(ops, "Nordlicht").properties).toMatchObject({ Tickets: ["Login klemmt"] });
	updateType(ops, "Ticket", { change_properties: [{ property: "Kunde", other_side: null }] }, A);
	expect(propOf("Projekt", "Tickets")).toBeUndefined();
	updateType(ops, "Ticket", { remove_properties: ["Kunde"] }, A);
});

test("a relation that follows another type loses its other side on the old one", () => {
	defineType(
		ops,
		{
			name: "Ticket",
			properties: [
				{ name: "Kunde", kind: "relation", above: "Projekt", other_side: { name: "Tickets" } },
			],
		},
		A,
	);
	updateType(ops, "Ticket", { change_properties: [{ property: "Kunde", above: "Karte" }] }, A);
	expect(propOf("Ticket", "Kunde")).toMatchObject({ above: "Karte" });
	expect(propOf("Projekt", "Tickets")).toBeUndefined();
});
