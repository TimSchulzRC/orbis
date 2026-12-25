// "Projekt" through the agent operations: the schema names it, `get` shows it, and setting it places the entry.
import { afterAll, beforeEach, expect, test } from "bun:test";
import type { Ops } from "@orbis/server/ops";
import { get } from "@orbis/server/ops/read";
import { schema } from "@orbis/server/ops/types";
import { storeWriter } from "@orbis/server/setup";
import type { Store } from "@orbis/server/store";
import { addCard, removeTempDirs } from "../support/helpers";
import { type Agent, setupStore } from "../support/store";

afterAll(removeTempDirs);

let ops: Ops;
let agent: Agent;
let s: Store;
beforeEach(() => {
	({ ops, agent, s } = setupStore("orbis-task-project-"));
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
	agent.create({ title: "Relaunch", type: "Projekt" });
	agent.create({ title: "Website", type: "Projekt" });
	agent.create({ title: "Seiten", type: "Task", parent: "Relaunch" });
	agent.create({ title: "Startseite", type: "Task", parent: "Seiten" });
	expect(get(ops, "Startseite").properties).toMatchObject({ Projekt: ["Relaunch"] });
	agent.update("Seiten", { properties: { Projekt: "Website" } });
	expect(placeOf("Seiten")).toBe("Website");
	expect(get(ops, "Startseite").properties).toMatchObject({ Projekt: ["Website"] });
	agent.create({ title: "Impressum", type: "Task", properties: { Projekt: "[[Website]]" } });
	expect(placeOf("Impressum")).toBe("Website");
	expect(() => agent.update("Startseite", { properties: { Projekt: null } })).toThrow(
		'"Startseite" gets its "Projekt" from "Seiten" above it',
	);
	expect(() => agent.update("Seiten", { properties: { Projekt: "Impressum" } })).toThrow(
		'"Impressum" is not a Projekt.',
	);
	agent.update("Seiten", { properties: { Projekt: "" } });
	expect(placeOf("Seiten")).toBeUndefined();
});

test("Tasks of a project: adding a task places it there, get lists them", () => {
	agent.create({ title: "Relaunch", type: "Projekt" });
	agent.create({ title: "Seiten", type: "Task" });
	agent.create({ title: "Texte", type: "Task" });
	agent.update("Relaunch", { properties: { Tasks: ["Seiten", "Texte"] } });
	expect(placeOf("Seiten")).toBe("Relaunch");
	expect(get(ops, "Texte").properties).toMatchObject({ Projekt: ["Relaunch"] });
	expect((get(ops, "Relaunch").properties as { Tasks: string[] }).Tasks.sort()).toEqual([
		"Seiten",
		"Texte",
	]);
	agent.create({ title: "Website", type: "Projekt", properties: { Tasks: "Texte" } });
	expect(placeOf("Texte")).toBe("Website");
	expect(() => agent.update("Relaunch", { properties: { Tasks: "Website" } })).toThrow(
		'"Website" is not a Task.',
	);
	// emptying takes the tasks out; a sub-task goes along with its task, also below a note in it
	agent.create({ title: "Entwürfe", parent: "Seiten" });
	agent.create({ title: "Unterseite", type: "Task", parent: "Entwürfe" });
	agent.update("Relaunch", { properties: { Tasks: [] } });
	expect(placeOf("Seiten")).toBeUndefined();
	expect(placeOf("Unterseite")).toBe("Entwürfe");
});

test("for an inbox entry the agent suggests the project as its place", () => {
	agent.create({ title: "Website", type: "Projekt" });
	const idea = agent.create({ title: "Favicon tauschen" });
	agent.suggest(idea.id, { type: "Task", properties: { Projekt: "Website" } });
	const it = s.records.get(idea.id)!;
	expect(it.suggestion?.parent).toBe(s.index().resolveTitle("Website")!);
	expect(it.suggestion?.props).toBeUndefined();
	expect(placeOf("Favicon tauschen")).toBeUndefined();
});

test("define a relation that follows the place, with and without an other side", () => {
	agent.defineType({
		name: "Ticket",
		properties: [
			{ name: "Kunde", kind: "relation", above: "Projekt", other_side: { name: "Tickets" } },
			{ name: "Kontakt", kind: "relation", target: "type:Notiz" },
		],
	});
	expect(propOf("Ticket", "Kunde")).toMatchObject({
		above: "Projekt",
		other_side: "Projekt › Tickets",
	});
	expect(propOf("Ticket", "Kontakt")?.other_side).toBeUndefined();
	agent.create({ title: "Nordlicht", type: "Projekt" });
	agent.create({ title: "Login klemmt", type: "Ticket", parent: "Nordlicht" });
	expect(get(ops, "Login klemmt").properties).toMatchObject({ Kunde: ["Nordlicht"] });
	expect(get(ops, "Nordlicht").properties).toMatchObject({ Tickets: ["Login klemmt"] });
	agent.updateType("Ticket", { change_properties: [{ property: "Kunde", other_side: null }] });
	expect(propOf("Projekt", "Tickets")).toBeUndefined();
	agent.updateType("Ticket", { remove_properties: ["Kunde"] });
});

test("a relation that follows another type loses its other side on the old one", () => {
	agent.defineType({
		name: "Ticket",
		properties: [
			{ name: "Kunde", kind: "relation", above: "Projekt", other_side: { name: "Tickets" } },
		],
	});
	agent.updateType("Ticket", { change_properties: [{ property: "Kunde", above: "Karte" }] });
	expect(propOf("Ticket", "Kunde")).toMatchObject({ above: "Karte" });
	expect(propOf("Projekt", "Tickets")).toBeUndefined();
});
