// "Projekt" through the agent operations: the schema names it, `get` shows it, and only placing changes it.
import { afterAll, beforeEach, expect, test } from "bun:test";
import type { Ops } from "@orbis/server/ops";
import { removeTempDirs } from "../support/helpers";
import { setupStore } from "../support/store";

afterAll(removeTempDirs);

let ops: Ops;
const A = "agent:test";
beforeEach(() => ({ ops } = setupStore("orbis-task-project-")));

const typeOf = (name: string) => ops.schema().types.find((t) => t.name === name)!;
const propOf = (type: string, name: string) =>
	typeOf(type).properties.find((p: { name: string }) => p.name === name);

test("the schema names it, get shows the project, update points to placing", () => {
	expect(propOf("Task", "Projekt")).toMatchObject({
		kind: "computed",
		computed: "above of Projekt",
	});
	ops.create({ title: "Relaunch", type: "Projekt" }, A);
	ops.create({ title: "Seiten", type: "Task", parents: ["Relaunch"] }, A);
	ops.create({ title: "Startseite", type: "Task", parents: ["Seiten"] }, A);
	expect(ops.get("Startseite").properties).toMatchObject({ Projekt: "Relaunch" });
	expect(() => ops.update("Startseite", { properties: { Projekt: "Relaunch" } }, A)).toThrow(
		"follows the place",
	);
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
