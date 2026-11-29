// A task's "Projekt" is a computed property: the nearest entry above whose type the property names.
// It follows the place, so it never disagrees with where the task lives, and setting it places the
// task. The app gives the project type no role: the type sits in the property, like the one
// "Fortschritt" counts.
import { describe, expect, test } from "bun:test";
import { addParent, removeParent, setSchemaField, upsertProp } from "@orbis/core/model";
import { applyAbove, planAbove } from "@orbis/core/placement";
import { fieldOf, groupItems, parseQuery, printQuery, runQuery } from "@orbis/core/query";
import { runSetup, SYS, typeTabs } from "@orbis/core/setup";
import { hasValue, visibleProps } from "@orbis/core/traits";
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

/** Sets Projekt the way the page, a board and the agent do; returns the plan or its error. */
const setProject = (m: MemRepo, id: string, target: string | null) => {
	const move = planAbove(m.index(), id, SYS.project, target);
	if (!("error" in move)) m.change(id, (d) => applyAbove(d, move));
	return move;
};
const placesOf = (m: MemRepo, id: string) => {
	const ix = m.index();
	return {
		home: ix.get(ix.home(id) ?? "")?.title,
		all: ix
			.parentsOf(id)
			.map((p) => ix.get(p)!.title)
			.sort(),
	};
};

describe("set by placing", () => {
	test("without a project the task goes below it; directly in one it moves; other places stay", () => {
		const m = setup();
		const alpha = m.add({ title: "Alpha", type: SYS.project });
		const beta = m.add({ title: "Beta", type: SYS.project });
		const meeting = m.add({ title: "Besprechung" });
		const loose = m.add({ title: "Lose", type: SYS.task });
		const noted = m.add({ title: "Aus der Besprechung", type: SYS.task, parents: [meeting] });
		const moving = m.add({ title: "Wandert", type: SYS.task, parents: [alpha] });
		setProject(m, loose, alpha);
		expect(placesOf(m, loose)).toEqual({ home: "Alpha", all: ["Alpha"] });
		setProject(m, noted, alpha);
		expect(placesOf(m, noted)).toEqual({ home: "Alpha", all: ["Alpha", "Besprechung"] });
		setProject(m, moving, beta);
		expect(placesOf(m, moving)).toEqual({ home: "Beta", all: ["Beta"] });
		expect(setProject(m, moving, beta)).toEqual({}); // already there: nothing changes
	});

	test("a sub-task keeps its task: a place that leads to the project becomes the home, else the project joins", () => {
		const m = setup();
		const alpha = m.add({ title: "Alpha", type: SYS.project });
		const beta = m.add({ title: "Beta", type: SYS.project });
		const parent = m.add({ title: "Seiten", type: SYS.task, parents: [alpha] });
		const other = m.add({ title: "Texte", type: SYS.task, parents: [beta] });
		const sub = m.add({ title: "Startseite", type: SYS.task, parents: [parent] });
		const both = m.add({ title: "Impressum", type: SYS.task, parents: [parent] });
		m.change(both, (d) => addParent(d, other, undefined, Date.now() + 1000));
		setProject(m, sub, beta);
		expect(placesOf(m, sub)).toEqual({ home: "Beta", all: ["Beta", "Seiten"] });
		expect(projectOf(m, sub)).toBe("Beta");
		setProject(m, both, beta);
		expect(placesOf(m, both)).toEqual({ home: "Texte", all: ["Seiten", "Texte"] });
		expect(projectOf(m, both)).toBe("Beta");
	});

	test("emptied only where the project is the home; otherwise it names where the project comes from", () => {
		const m = setup();
		const alpha = m.add({ title: "Alpha", type: SYS.project });
		const parent = m.add({ title: "Seiten", type: SYS.task, parents: [alpha] });
		const sub = m.add({ title: "Startseite", type: SYS.task, parents: [parent] });
		expect(setProject(m, sub, null)).toEqual({ error: "via", via: parent });
		expect(projectOf(m, sub)).toBe("Alpha");
		setProject(m, parent, null);
		expect(placesOf(m, parent)).toEqual({ home: undefined, all: [] });
		expect(projectOf(m, sub)).toBeUndefined();
	});

	test("only an entry of the property's type, and none below the task", () => {
		const m = setup();
		const alpha = m.add({ title: "Alpha", type: SYS.project });
		const task = m.add({ title: "Seiten", type: SYS.task, parents: [alpha] });
		const note = m.add({ title: "Notiz" });
		const inner = m.add({ title: "Teilprojekt", type: SYS.project, parents: [task] });
		expect(setProject(m, task, note)).toEqual({ error: "type" });
		expect(setProject(m, task, inner)).toEqual({ error: "cycle" });
		expect(placesOf(m, task)).toEqual({ home: "Alpha", all: ["Alpha"] });
	});

	test("the page offers it empty too, unlike progress", () => {
		const m = setup();
		const task = m.add({ title: "Lose", type: SYS.task });
		const ix = m.index();
		const names = visibleProps(ix.get(task)!, ix.types.get(SYS.task)!.schema, ix).map(
			(p) => p.name,
		);
		expect(names).toContain("Projekt");
		expect(names).not.toContain("Fortschritt");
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
