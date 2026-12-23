// The inbox panel's own tabs are data: the settings' tabs, each a filter of its own, in the inbox or
// not, split into open, folded ("Paused") and done, narrowed by a quick filter. The app gives no
// type a role there: setup writes "To-dos" as an ordinary tab, and a new entry gets what a tab's
// filter asks for. Renaming the type keeps the tab; deleting it shows as a missing type.
import { describe, expect, test } from "bun:test";
import {
	metaMap,
	SETTINGS_ID,
	setProp,
	setSchemaField,
	setTab,
	upsertProp,
} from "@orbis/core/model";
import { initFromWhere, parseQuery, printQuery } from "@orbis/core/query";
import { runSetup, SYS } from "@orbis/core/setup";
import { columnChoices, type QuickFilter, splitTab } from "@orbis/core/tabs";
import { deleteType } from "@orbis/core/typeops";
import { addCard, CARD, MemRepo } from "../support/helpers";

const setup = () => {
	const m = new MemRepo();
	runSetup(m.writer, "de");
	addCard(m.writer);
	return m;
};
const tabs = (m: MemRepo) => m.index().all.get(SETTINGS_ID)!.settings!.inboxTabs;
const split = (m: MemRepo, n = 0, filter: QuickFilter = {}) => {
	const s = splitTab(tabs(m)[n]!, m.index(), filter);
	const titles = (l: { title: string }[]) => l.map((i) => i.title);
	return { open: titles(s.open).sort(), aside: titles(s.aside), done: titles(s.done) };
};
const shown = (m: MemRepo, n = 0) => split(m, n).open;

describe("setup", () => {
	test('brings "To-dos" as an ordinary tab: all tasks, their project and priority beside, paused ones folded', () => {
		const m = setup();
		expect(tabs(m)).toMatchObject([
			{
				id: "v_todos",
				kind: "list",
				name: "To-dos",
				where: { type: SYS.task },
				columns: ["Projekt", "Priorität"],
				aside: ["st_paused"],
			},
		]);
		runSetup(m.writer, "de");
		expect(tabs(m).length).toBe(1);
	});

	test("the tab lists every task, in the inbox or not; paused and done ones fold apart, the last done first", () => {
		const m = setup();
		const project = m.add({ title: "Relaunch", type: SYS.project });
		const call = m.add({ title: "Call Lena", type: SYS.task, parents: [project], inbox: 1 });
		m.add({ title: "Elsewhere", type: SYS.task, parents: [project] });
		const wait = m.add({ title: "Wait for offer", type: SYS.task });
		const old = m.add({ title: "Old one", type: SYS.task });
		m.add({ title: "A thought" });
		expect(split(m)).toEqual({
			open: ["Call Lena", "Elsewhere", "Old one", "Wait for offer"],
			aside: [],
			done: [],
		});
		m.change(old, (d) => setProp(d, "p_status", "st_done"));
		m.change(old, (d) => metaMap(d).set("done", 1));
		m.change(call, (d) => setProp(d, "p_status", "st_done"));
		m.change(wait, (d) => setProp(d, "p_status", "st_paused"));
		expect(split(m)).toEqual({
			open: ["Elsewhere"],
			aside: ["Wait for offer"],
			done: ["Call Lena", "Old one"],
		});
	});

	test("the quick filter narrows by option names, a status by its default too", () => {
		const m = setup();
		const a = m.add({ title: "Started", type: SYS.task });
		m.change(a, (d) => setProp(d, "p_status", "st_active"));
		m.add({ title: "Not started", type: SYS.task });
		expect(split(m, 0, { status: ["in bearbeitung"] }).open).toEqual(["Started"]);
		expect(split(m, 0, { status: ["nicht begonnen"] }).open).toEqual(["Not started"]);
		expect(split(m, 0, { status: ["nicht begonnen", "in bearbeitung"] }).open).toHaveLength(2);
		expect(split(m, 0, { status: [] }).open).toHaveLength(2);
		// a property the type lacks matches nothing
		expect(split(m, 0, { farbe: ["rot"] }).open).toEqual([]);
		expect(columnChoices(tabs(m)[0]!, "status", m.index())).toContain("In Bearbeitung");
		expect(columnChoices(tabs(m)[0]!, "Priorität", m.index())).toEqual([
			"Hoch",
			"Mittel",
			"Niedrig",
		]);
		// a date has nothing to filter by
		expect(columnChoices(tabs(m)[0]!, "due", m.index())).toEqual([]);
	});

	test("a project column filters by the projects named, by title", () => {
		const m = setup();
		const garden = m.add({ title: "Garten", type: SYS.project });
		const move = m.add({ title: "Umzug", type: SYS.project });
		m.add({ title: "Hecke schneiden", type: SYS.task, parents: [garden] });
		m.add({ title: "Kartons", type: SYS.task, parents: [move] });
		m.add({ title: "Lose", type: SYS.task });
		expect(columnChoices(tabs(m)[0]!, "Projekt", m.index())).toEqual(["Garten", "Umzug"]);
		expect(split(m, 0, { projekt: ["garten"] }).open).toEqual(["Hecke schneiden"]);
	});
});

describe("the tab is data, not a role of a type", () => {
	test("a status for notes does not make them to-dos", () => {
		const m = setup();
		m.add({ title: "A thought", type: CARD, inbox: 1 });
		m.change(CARD, (d) =>
			upsertProp(d, "p_state", {
				name: "Stand",
				kind: "status",
				options: [
					{ id: "o1", name: "Offen", group: "todo" },
					{ id: "o2", name: "Fertig", group: "done" },
				],
			}),
		);
		m.add({ title: "Call Lena", type: SYS.task, inbox: 1 });
		expect(shown(m)).toEqual(["Call Lena"]);
	});

	test("the type renamed, the tab keeps its entries", () => {
		const m = setup();
		m.add({ title: "Call Lena", type: SYS.task, inbox: 1 });
		m.change(SYS.task, (d) => setSchemaField(d, "name", "Aufgabe"));
		expect(shown(m)).toEqual(["Call Lena"]);
	});

	test("the type deleted, the tab says so and makes nothing new", () => {
		const m = setup();
		m.add({ title: "Call Lena", type: SYS.task, inbox: 1 });
		deleteType(m.writer, m.index(), SYS.task, { mode: "tag", tag: "task" }, "Task gelöscht");
		const res = splitTab(tabs(m)[0]!, m.index());
		expect(res.missingTypes).toEqual([SYS.task]);
		expect(res.open).toEqual([]);
		expect(initFromWhere(tabs(m)[0]!.where, m.index())).toBeUndefined();
	});

	test("a tab of the user's own, by tag", () => {
		const m = setup();
		m.change(SETTINGS_ID, (d) =>
			setTab(d, "v_calls", { kind: "list", name: "Anrufe", pos: "b", where: { tag: "anruf" } }),
		);
		m.add({ title: "Call Lena", tags: ["anruf"], inbox: 1 });
		m.add({ title: "Call Lena", type: SYS.task, inbox: 1 });
		expect(tabs(m).map((x) => x.name)).toEqual(["To-dos", "Anrufe"]);
		expect(shown(m, 1)).toEqual(["Call Lena"]);
		expect(splitTab(tabs(m)[1]!, m.index()).open[0]!.type).toBeNull();
	});
});

describe("a new entry gets what the filter asks for", () => {
	test("the type, with an open status", () => {
		const m = setup();
		expect(initFromWhere({ type: SYS.task }, m.index())).toEqual({
			type: SYS.task,
			tags: [],
			parents: [],
			props: {},
		});
		// a type that starts done: the new one starts open
		m.change(SYS.task, (d) => upsertProp(d, "p_status", { default: "st_done" }));
		expect(initFromWhere({ type: SYS.task }, m.index())?.props).toEqual({ p_status: "st_todo" });
	});

	test("tags, a place, an option and a status group; what it cannot know it leaves", () => {
		const m = setup();
		const project = m.add({ title: "Relaunch", type: SYS.project });
		const init = initFromWhere(
			{
				and: [
					{ type: SYS.task },
					{ tag: "anruf" },
					{ in: { id: project } },
					{ prop: "Priorität", op: ":", value: "hoch" },
					{ status: "active" },
					{ text: "Lena" },
				],
			},
			m.index(),
		);
		expect(init).toEqual({
			type: SYS.task,
			tags: ["anruf"],
			parents: [project],
			props: { p_priority: "pr_high", p_status: "st_active" },
		});
	});

	test("without a type, a note; an OR it leaves alone", () => {
		const m = setup();
		expect(initFromWhere({ or: [{ type: SYS.task }, { type: SYS.project }] }, m.index())).toEqual({
			type: null,
			tags: [],
			parents: [],
			props: {},
		});
	});
});

describe("a filter between workspaces", () => {
	test("goes over as text and means the same: a negated AND keeps its brackets", () => {
		const m = setup();
		const where = { not: { and: [{ type: SYS.task }, { tag: "dringend" }] } };
		const text = printQuery({ where }, "de", m.index());
		expect(parseQuery(text, m.index()).def.where).toEqual(where);
	});
});

describe("options a new entry gets", () => {
	test("the status by option name, whatever the property is called; several values of one property", () => {
		const m = setup();
		m.change(SYS.task, (d) => {
			upsertProp(d, "p_status", { name: "Phase" });
			upsertProp(d, "p_labels", {
				name: "Labels",
				kind: "select",
				multiple: true,
				options: [
					{ id: "l_a", name: "Anruf" },
					{ id: "l_b", name: "Büro" },
				],
			});
		});
		const init = initFromWhere(
			{
				and: [
					{ type: SYS.task },
					{ prop: "status", op: ":", value: "Pausiert" },
					{ prop: "Labels", op: ":", value: "Anruf" },
					{ prop: "Labels", op: ":", value: "Büro" },
				],
			},
			m.index(),
		);
		expect(init?.props).toEqual({ p_status: "st_paused", p_labels: ["l_a", "l_b"] });
	});

	test("a type without a status: status means its property of that name", () => {
		const m = setup();
		m.change(CARD, (d) =>
			upsertProp(d, "p_state", {
				name: "Status",
				kind: "select",
				options: [{ id: "o_pub", name: "Veröffentlicht" }],
			}),
		);
		const init = initFromWhere(
			{ and: [{ type: CARD }, { prop: "status", op: ":", value: "Veröffentlicht" }] },
			m.index(),
		);
		expect(init?.props).toEqual({ p_state: "o_pub" });
	});

	test("an option by name and its group: the option, in either order, and the entry shows", () => {
		const m = setup();
		m.change(SYS.task, (d) => upsertProp(d, "p_status", { name: "Phase" }));
		const byName = { prop: "status", op: ":" as const, value: "Pausiert" };
		const group = { status: "active" as const };
		for (const parts of [
			[byName, group],
			[group, byName],
		]) {
			const where = { and: [{ type: SYS.task }, ...parts] };
			const init = initFromWhere(where, m.index())!;
			expect(init.props).toEqual({ p_status: "st_paused" });
			const id = m.add({ ...init, title: "Lena anrufen" });
			const tab = { id: "v", pos: "a", kind: "list" as const, where };
			expect(splitTab(tab, m.index()).open.map((i) => i.id)).toContain(id);
		}
	});
});
