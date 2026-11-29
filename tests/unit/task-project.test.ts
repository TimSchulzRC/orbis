// A task's "Projekt" is a computed property: the nearest entry above whose type the property names.
// It follows the place, so it never disagrees with where the task lives. The app gives the project
// type no role: the type sits in the property, like the one "Fortschritt" counts.
import { describe, expect, test } from "bun:test";
import { addParent, removeParent, setSchemaField, upsertProp } from "@orbis/core/model";
import { fieldOf, groupItems, parseQuery, printQuery, runQuery } from "@orbis/core/query";
import { runSetup, SYS, typeTabs } from "@orbis/core/setup";
import { hasValue } from "@orbis/core/traits";
import { deleteType } from "@orbis/core/typeops";
import { MemRepo } from "../support/helpers";

const setup = () => {
	const m = new MemRepo();
	runSetup(m.writer, "de");
	return m;
};
const projectOf = (m: MemRepo, id: string) => {
	const ix = m.index();
	return ix.get(fieldOf(ix.get(id)!, "Projekt", ix)?.value as string)?.title;
};

describe("the template", () => {
	test("a task has Projekt, the nearest project above; the views group by it", () => {
		const m = setup();
		const task = m.index().types.get(SYS.task)!.schema;
		expect(task.properties.find((p) => p.name === "Projekt")).toMatchObject({
			id: "p_project",
			name: "Projekt",
			kind: "computed",
			computed: { fn: "above", of: SYS.project },
		});
		const tabs = typeTabs(m.index().get(SYS.task)!, "de");
		expect(tabs.find((t) => t.id === "v_byproject")?.group).toBe("Projekt");
		expect(tabs.find((t) => t.id === "v_progress")?.subgroup).toBe("Projekt");
		expect(tabs.find((t) => t.id === "v_all")?.columns?.[0]).toBe("above");
	});
});

describe("the nearest project above", () => {
	test("directly, through a sub-task and a folder; the nearest of nested projects; none without one", () => {
		const m = setup();
		const relaunch = m.add({ title: "Relaunch", type: SYS.project });
		const design = m.add({ title: "Design", type: SYS.project, parents: [relaunch] });
		const pages = m.add({ title: "Seiten", type: SYS.task, parents: [relaunch] });
		const home = m.add({ title: "Startseite", type: SYS.task, parents: [pages] });
		const meetings = m.add({ title: "Meetings", parents: [relaunch] });
		const call = m.add({ title: "Nachfassen", type: SYS.task, parents: [meetings] });
		const mockups = m.add({ title: "Mockups", type: SYS.task, parents: [design] });
		const loose = m.add({ title: "Lose", type: SYS.task });
		expect(projectOf(m, pages)).toBe("Relaunch");
		expect(projectOf(m, home)).toBe("Relaunch");
		expect(projectOf(m, call)).toBe("Relaunch");
		expect(projectOf(m, mockups)).toBe("Design");
		expect(projectOf(m, loose)).toBeUndefined();
		const schema = m.index().types.get(SYS.task)!.schema;
		const prop = schema.properties.find((p) => p.name === "Projekt")!;
		expect(hasValue(m.index().get(loose)!, prop, m.index())).toBe(false);
		expect(hasValue(m.index().get(home)!, prop, m.index())).toBe(true);
	});

	test("it follows the place, along the home of several parents", () => {
		const m = setup();
		const a = m.add({ title: "Alpha", type: SYS.project });
		const b = m.add({ title: "Beta", type: SYS.project });
		const task = m.add({ title: "Ticket", type: SYS.task, parents: [a] });
		m.change(task, (d) => addParent(d, b, undefined, Date.now() + 1000));
		expect(projectOf(m, task)).toBe("Alpha"); // the home: the first parent
		m.change(task, (d) => removeParent(d, a));
		expect(projectOf(m, task)).toBe("Beta");
	});
});

describe("data, not a role", () => {
	test("the project type renamed: the same; deleted: empty; pointed at another type: that one", () => {
		const m = setup();
		const relaunch = m.add({ title: "Relaunch", type: SYS.project });
		const task = m.add({ title: "Ticket", type: SYS.task, parents: [relaunch] });
		m.change(SYS.project, (d) => setSchemaField(d, "name", "Vorhaben"));
		expect(projectOf(m, task)).toBe("Relaunch");
		const area = m.add({ title: "Kunden", type: SYS.card });
		m.change(relaunch, (d) => addParent(d, area));
		m.change(SYS.task, (d) =>
			upsertProp(d, "p_project", { name: "Kunde", computed: { fn: "above", of: SYS.card } }),
		);
		const ix = m.index();
		expect(ix.get(fieldOf(ix.get(task)!, "Kunde", ix)?.value as string)?.title).toBe("Kunden");
		m.change(SYS.task, (d) =>
			upsertProp(d, "p_project", { name: "Projekt", computed: { fn: "above", of: SYS.project } }),
		);
		deleteType(m.writer, m.index(), SYS.project, { mode: "tag", tag: "projekt" }, "weg");
		expect(projectOf(m, task)).toBeUndefined();
	});
});

describe("in queries and views", () => {
	test('"Projekt" names the property, "darüber" the place; both filter by title or link', () => {
		const m = setup();
		const relaunch = m.add({ title: "Relaunch", type: SYS.project });
		const pages = m.add({ title: "Seiten", type: SYS.task, parents: [relaunch] });
		m.add({ title: "Startseite", type: SYS.task, parents: [pages] });
		m.add({ title: "Lose", type: SYS.task });
		const ix = m.index();
		const titles = (q: string) =>
			runQuery(parseQuery(q, ix).def, { ix })
				.items.map((i) => i.title)
				.sort();
		expect(parseQuery("projekt:Relaunch", ix).def.where).toEqual({
			prop: "projekt",
			op: ":",
			value: "Relaunch",
		});
		expect(titles("typ:Task projekt:Relaunch")).toEqual(["Seiten", "Startseite"]);
		expect(titles("typ:Task Projekt:[[Relaunch]]")).toEqual(["Seiten", "Startseite"]);
		expect(titles("typ:Task projekt:leer")).toEqual(["Lose"]);
		expect(titles("typ:Task darüber:Relaunch")).toEqual(["Seiten"]);
		const def = parseQuery("typ:Task gruppe:darüber spalten:darüber,Projekt", ix).def;
		expect(def).toMatchObject({ group: "above", columns: ["above", "Projekt"] });
		expect(printQuery(def, "de", ix)).toBe("typ:Task gruppe:darüber spalten:darüber,Projekt");
	});

	test("grouped by Projekt, a sub-task goes with its project", () => {
		const m = setup();
		const relaunch = m.add({ title: "Relaunch", type: SYS.project });
		const pages = m.add({ title: "Seiten", type: SYS.task, parents: [relaunch] });
		m.add({ title: "Startseite", type: SYS.task, parents: [pages] });
		m.add({ title: "Lose", type: SYS.task });
		const ix = m.index();
		const items = runQuery({ where: { type: SYS.task } }, { ix }).items;
		const groups = groupItems(items, "Projekt", { ix });
		expect(groups.map((g) => [g.label ?? "", g.items.map((i) => i.title).sort()])).toEqual([
			["Relaunch", ["Seiten", "Startseite"]],
			["", ["Lose"]],
		]);
		expect(groups[0]!.ref).toBe(relaunch);
	});
});
