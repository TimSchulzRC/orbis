// "Projekt" through the agent operations: the schema names it, `get` shows it, and setting it places the entry.
import { afterAll, beforeEach, expect, test } from "bun:test";
import type { Ops } from "@orbis/server/ops";
import type { Store } from "@orbis/server/store";
import { removeTempDirs } from "../support/helpers";
import { setupStore } from "../support/store";

afterAll(removeTempDirs);

let ops: Ops;
let s: Store;
const A = "agent:test";
beforeEach(() => ({ ops, s } = setupStore("orbis-task-project-")));

const typeOf = (name: string) => ops.schema().types.find((t) => t.name === name)!;
const propOf = (type: string, name: string) =>
	typeOf(type).properties.find((p: { name: string }) => p.name === name);

const placesOf = (title: string) => {
	const ix = s.index();
	const id = ix.resolveTitle(title)!;
	return ix.parentsOf(id).map((p) => ix.get(p)!.title);
};

test("the schema names it, get shows the project, update and create place the entry", () => {
	expect(propOf("Task", "Projekt")).toMatchObject({
		kind: "computed",
		computed: "above of Projekt",
	});
	ops.create({ title: "Relaunch", type: "Projekt" }, A);
	ops.create({ title: "Website", type: "Projekt" }, A);
	ops.create({ title: "Seiten", type: "Task", parents: ["Relaunch"] }, A);
	ops.create({ title: "Startseite", type: "Task", parents: ["Seiten"] }, A);
	expect(ops.get("Startseite").properties).toMatchObject({ Projekt: "Relaunch" });
	ops.update("Seiten", { properties: { Projekt: "Website" } }, A);
	expect(placesOf("Seiten")).toEqual(["Website"]);
	expect(ops.get("Startseite").properties).toMatchObject({ Projekt: "Website" });
	ops.create({ title: "Impressum", type: "Task", properties: { Projekt: "[[Website]]" } }, A);
	expect(placesOf("Impressum")).toEqual(["Website"]);
	expect(() => ops.update("Startseite", { properties: { Projekt: null } }, A)).toThrow(
		'"Startseite" gets its "Projekt" from "Seiten" above it',
	);
	expect(() => ops.update("Seiten", { properties: { Projekt: "Impressum" } }, A)).toThrow(
		'"Impressum" is not a Projekt.',
	);
	ops.update("Seiten", { properties: { Projekt: "" } }, A);
	expect(placesOf("Seiten")).toEqual([]);
});

test("for an inbox entry the agent suggests the project as its place", () => {
	ops.create({ title: "Website", type: "Projekt" }, A);
	const idea = ops.create({ title: "Favicon tauschen" }, A);
	ops.suggest(idea.id, { type: "Task", properties: { Projekt: "Website" } }, "test", A);
	const it = s.records.get(idea.id)!;
	expect(it.suggestion?.parents).toEqual([s.index().resolveTitle("Website")!]);
	expect(it.suggestion?.props).toBeUndefined();
	expect(placesOf("Favicon tauschen")).toEqual([]);
});

test('define and change a type with "above:Type"', () => {
	ops.defineType(
		{
			name: "Ticket",
			properties: [{ name: "Kunde", kind: "computed", computed: "above:Projekt" }],
		},
		A,
	);
	expect(propOf("Ticket", "Kunde")).toMatchObject({ computed: "above of Projekt" });
	ops.create({ title: "Nordlicht", type: "Projekt" }, A);
	ops.create({ title: "Login klemmt", type: "Ticket", parents: ["Nordlicht"] }, A);
	expect(ops.get("Login klemmt").properties).toMatchObject({ Kunde: "Nordlicht" });
	ops.updateType("Ticket", { change_properties: [{ property: "Kunde", computed: "count" }] }, A);
	expect(propOf("Ticket", "Kunde")).toMatchObject({ computed: "count" });
});
