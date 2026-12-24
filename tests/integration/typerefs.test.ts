import { afterAll, beforeEach, expect, test } from "bun:test";
import { replaceBody, setCapability } from "@orbis/core/model";
import { BLOCKED_BY, SYS } from "@orbis/core/presets";
import { blockSource, findBlocks, queryFence, readBlock } from "@orbis/core/query-blocks";
import { typeTabs } from "@orbis/core/setup";
import type { Store } from "@orbis/server/store";
import { removeTempDirs } from "../support/helpers";
import { AG, type Agent, setupStore } from "../support/store";

afterAll(removeTempDirs);

let s: Store;
let agent: Agent;
// the store is set up in German: shipped names ("Projekt", "Priorität", "Hoch") and query words stay German
beforeEach(() => ({ s, agent } = setupStore("orbis-typerefs-")));
const tabsOf = (id: string) => typeTabs(s.records.get(id)!, "de");
const prio = () =>
	s
		.index()
		.types.get(SYS.project)!
		.schema.properties.find((p) => p.name === "Priorität")!;

/** A page with a query block; returns its id. */
function page(where: object, columns: string[]): string {
	const id = agent.create({ title: `Overview ${JSON.stringify(where)}` }).id;
	const def = { where, columns, sort: [{ key: "Priorität" }] };
	s.change(id, AG, (d) => replaceBody(d, `Text\n\n${queryFence(blockSource(def as never))}\n`));
	s.flush();
	return id;
}
const blockOf = (id: string) =>
	readBlock(findBlocks(s.records.get(id)!.body)[0]!.src, s.index()).def;

test("renaming a property: the type's default views, pages on the type and its filters follow", () => {
	expect(s.records.get(SYS.project)!.schema!.views).toBeDefined(); // setup writes the shipped views into the type
	const onType = page({ type: SYS.project }, ["Status", "Priorität"]);
	const anyType = page({ tag: "x" }, ["Priorität"]); // the task's "Priorität" may be meant
	agent.updateType("Projekt", {
		change_properties: [{ property: "Priorität", name: "Importance" }],
	});
	const tabs = tabsOf(SYS.project);
	expect(tabs.find((t) => t.id === "v_all")!.columns).toContain("Importance");
	expect(tabs.flatMap((t) => t.columns ?? [])).not.toContain("Priorität");
	expect(blockOf(onType)).toMatchObject({
		columns: ["Status", "Importance"],
		sort: [{ key: "Importance" }],
	});
	expect(blockOf(anyType).columns).toEqual(["Priorität"]);
	expect(s.records.get(anyType)!.body.startsWith("Text\n\n```query")).toBe(true);
	// the task's views name its own "Priorität" and stay
	expect(tabsOf(SYS.task).find((t) => t.id === "v_priority")!.group).toBe("Priorität");
});

test("removing a property: it leaves views, filters, grouping, the template and the due capability", () => {
	const id = page({ and: [{ type: SYS.project }, { prop: "Priorität", op: ":", value: "Hoch" }] }, [
		"Priorität",
		"area",
	]);
	s.change(SYS.project, AG, (d) => {
		setCapability(d, "template", { body: "x", values: { [prio().id]: "o_x" } });
		setCapability(d, "due", prio().id);
	});
	s.flush();
	agent.updateType("Projekt", { remove_properties: ["Priorität"] });
	expect(
		tabsOf(SYS.project).flatMap((t) => [
			...(t.columns ?? []),
			...(t.sort ?? []).map((x) => x.key),
			t.group,
		]),
	).not.toContain("Priorität");
	expect(blockOf(id)).toEqual({ where: { type: SYS.project }, columns: ["area"] });
	const caps = s.records.get(SYS.project)!.schema!.capabilities;
	expect(caps.template).toEqual({ body: "x", values: {} });
	expect(caps.due).toBeUndefined();
});

test("stored views change tab by tab", () => {
	agent.updateType("Projekt", {
		views: [
			{ name: "A", query: "spalten:Priorität,Status" },
			{ name: "B", query: "spalten:Status" },
		],
	});
	agent.updateType("Projekt", {
		change_properties: [{ property: "Priorität", name: "Importance" }],
	});
	expect(tabsOf(SYS.project).map((t) => [t.name, t.columns])).toEqual([
		["A", ["Importance", "Status"]],
		["B", ["Status"]],
	]);
});

test("renaming a type: relation targets that name it follow", () => {
	const blocked = () =>
		s
			.index()
			.types.get(SYS.task)!
			.schema.properties.find((p) => p.id === BLOCKED_BY)!.target;
	expect(blocked()).toBe("typ:Task | typ:Projekt");
	agent.updateType("Projekt", { name: "Venture" });
	expect(blocked()).toBe("typ:Task | typ:Venture");
});

test("changing a property's kind: an option becomes its name as text and back", () => {
	const id = agent.create({ title: "P", type: "Projekt", properties: { Priorität: "Hoch" } }).id;
	const optionId = s.records.get(id)!.props[prio().id];
	expect(optionId).not.toBe("Hoch");
	agent.updateType("Projekt", { change_properties: [{ property: "Priorität", kind: "text" }] });
	expect(s.records.get(id)!.props[prio().id]).toBe("Hoch");
	agent.updateType("Projekt", { change_properties: [{ property: "Priorität", kind: "select" }] });
	expect(s.records.get(id)!.props[prio().id]).toBe(optionId!);
});
