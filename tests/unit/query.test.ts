import { describe, expect, test } from "bun:test";
import { addDaysISO } from "@orbis/core/date";
import { groupItems } from "@orbis/core/groups";
import { setMember, setProp, setRel } from "@orbis/core/model";
import { SYS } from "@orbis/core/presets";
import { runQuery, tabDef } from "@orbis/core/query";
import { blocksAsText, findBlocks, normalizeBlocks, readBlock } from "@orbis/core/query-blocks";
import { parseQuery, printQuery } from "@orbis/core/query-text";
import { find, MemRepo, setupRepo } from "../support/helpers";

function world() {
	const m = setupRepo();
	const person = "t_person";
	m.addType(person, {
		name: "Person",
		icon: "user",
		color: "pink",
		properties: [{ id: "p_role", name: "Role", kind: "text" }],
	});
	const work = m.add({ title: "Work", pinned: "V" });
	const relaunch = m.add({
		title: "Relaunch",
		type: SYS.project,
		parent: work,
		props: { p_status: "st_active" },
	});
	const fr = m.add({
		title: "Relaunch France",
		type: SYS.project,
		parent: relaunch,
		props: { p_status: "st_active" },
	});
	m.add({ title: "Nordlicht", pinned: "W", tags: ["client"] });
	const nordFr = m.add({
		title: "Nordlicht · France",
		type: SYS.project,
		parent: fr,
		props: { p_status: "st_planning" },
	});
	const mockups = m.add({
		title: "Create mockups",
		type: SYS.task,
		parent: fr,
		props: { p_status: "st_active", p_due: addDaysISO(3) },
	});
	m.add({
		title: "Pick colours",
		type: SYS.task,
		parent: nordFr,
		props: { p_status: "st_todo", p_due: addDaysISO(-2) },
	});
	m.add({
		title: "Kick-off",
		type: SYS.task,
		parent: nordFr,
		props: { p_status: "st_done" },
	});
	m.add({
		title: "Check required fields",
		type: SYS.task,
		parent: mockups,
		props: { p_status: "st_todo" },
	});
	m.add({
		title: "Databases",
		pinned: "X",
		tags: ["module"],
		extra: { ECTS: { k: "number", v: 6 }, Grade: { k: "number", v: 1.7 } },
	});
	m.add({ title: "Julia Weber", tags: ["people"], parent: work });
	m.add({ title: "Martin Kleppmann", type: person, tags: ["people", "author"] });
	m.add({ title: "Idea: validation", body: "[[Nordlicht · France]]" });
	return { m, ix: m.index(), work, relaunch, fr, nordFr, person };
}

describe("query language", () => {
	test("German and English parse to the same JSON with ids", () => {
		const w = world();
		const de = parseQuery(
			"typ:Task status:offen unter:[[Relaunch]] fällig<=+7d sort:fällig gruppe:pfad",
			w.ix,
		);
		const en = parseQuery(
			"type:Task status:open under:[[Relaunch]] due<=+7d sort:due group:path",
			w.ix,
		);
		expect(de.errors).toEqual([]);
		expect(de.def).toEqual(en.def);
		expect(JSON.stringify(de.def)).toContain(w.relaunch);
		expect(printQuery(de.def, "de", w.ix)).toBe(
			"typ:Task status:offen unter:[[Relaunch]] fällig<=+7d sort:fällig gruppe:pfad",
		);
		expect(printQuery(de.def, "en", w.ix)).toBe(
			"type:Task status:open under:[[Relaunch]] due<=+7d sort:due group:path",
		);
	});

	test("open = not done; under: aggregates over all levels", () => {
		const { ix } = world();
		expect(find(ix, "typ:Task status:offen unter:[[Relaunch]]")).toEqual([
			"Check required fields",
			"Create mockups",
			"Pick colours",
		]);
		expect(find(ix, "typ:Task unter:[[Nordlicht · France]]")).toEqual(["Kick-off", "Pick colours"]);
		expect(find(ix, "typ:Task status:neu")).toEqual(["Check required fields", "Pick colours"]);
		expect(find(ix, "typ:Projekt -status:erledigt in:[[Relaunch]]")).toEqual(["Relaunch France"]);
	});

	test("type or tag, free properties, diese", () => {
		const { ix, work } = world();
		expect(find(ix, "(typ:Person | #people) sort:titel")).toEqual([
			"Julia Weber",
			"Martin Kleppmann",
		]);
		expect(find(ix, "(typ:Person | #people) #author")).toEqual(["Martin Kleppmann"]);
		expect(find(ix, "#module grade<2")).toEqual(["Databases"]);
		expect(find(ix, "#module grade<1,5")).toEqual([]); // German decimal comma
		expect(find(ix, "in:diese", { thisId: work })).toEqual(["Julia Weber", "Relaunch"]);
	});

	test("due dates work through the type's due role", () => {
		const { ix } = world();
		expect(find(ix, "status:offen fällig<heute")).toEqual(["Pick colours"]);
		expect(find(ix, "fällig>heute fällig<=+7d")).toEqual(["Create mockups"]);
		expect(find(ix, "fällig:leer typ:Task")).toEqual(["Check required fields", "Kick-off"]);
	});

	test("inbox, linked, status by option name", () => {
		const { ix } = world();
		expect(find(ix, "eingang")).toEqual(["Idea: validation"]);
		expect(find(ix, "verknüpft:[[Nordlicht · France]]")).toContain("Idea: validation");
		expect(find(ix, 'status:"In Bearbeitung"')).toEqual([
			"Create mockups",
			"Relaunch",
			"Relaunch France",
		]);
	});

	test("group by path relative to the page; sub-tasks stay with their parent task's group", () => {
		const w = world();
		const def = parseQuery("typ:Task unter:diese gruppe:pfad", w.ix).def;
		const ctx = { ix: w.ix, thisId: w.relaunch };
		const res = runQuery(def, ctx);
		const groups = groupItems(res.items, "path", ctx, w.relaunch);
		const label = (g: { path?: string[] }) =>
			(g.path ?? []).map((id) => w.ix.get(id)!.title).join(" › ");
		expect(groups.map(label)).toEqual(["Relaunch France", "Relaunch France › Nordlicht · France"]);
		expect(groups[0]!.items.map((i) => i.title).sort()).toEqual([
			"Check required fields",
			"Create mockups",
		]);
	});

	test("a query on a deleted type reports it", () => {
		const w = world();
		const def = parseQuery("typ:Person", w.ix).def;
		w.m.change(w.person, (d) => d.getMap("meta").set("deleted", true));
		const ix = w.m.index();
		const r = runQuery(def, { ix });
		expect(r.items).toEqual([]);
		expect(r.missingTypes).toEqual([w.person]);
		expect(printQuery(def, "de", ix)).toBe("typ:Person");
	});

	test("blocks in the text: text form is normalised to JSON and printed back", () => {
		const w = world();
		const body = "Intro\n\n```query typ:Task status:offen unter:diese```\n\nEnd";
		const norm = normalizeBlocks(body, w.ix);
		expect(norm).toContain('"type":"sys:task"');
		const b = findBlocks(norm);
		expect(b.length).toBe(1);
		expect(readBlock(b[0]!.src, w.ix).wasText).toBe(false);
		expect(blocksAsText(norm, "en", w.ix)).toContain("type:Task status:open under:this");
	});

	test("view keywords", () => {
		const w = world();
		const { def } = parseQuery("in:diese #module spalten:ects,grade ansicht:tabelle max:5", w.ix);
		expect(def.columns).toEqual(["ects", "grade"]);
		expect(def.view).toBe("table");
		expect(def.limit).toBe(5);
		expect(printQuery(def, "en", w.ix)).toBe(
			"in:this #module view:table columns:ects,grade limit:5",
		);
	});

	test("a list of names reads the same quoted as a whole and one by one, as it is printed", () => {
		const w = world();
		const sort = [{ key: "Beginnt am", desc: true }, { key: "title" }];
		for (const list of ['"-Beginnt am, titel"', '-"Beginnt am",titel'])
			expect(parseQuery(`sort:${list}`, w.ix).def).toEqual({ sort });
		expect(printQuery({ sort }, "de", w.ix)).toBe('sort:-"Beginnt am",titel');
	});
});

test("a negated AND keeps its brackets when printed", () => {
	const { ix } = world();
	const where = { not: { and: [{ type: SYS.task }, { tag: "dringend" }] } };
	expect(parseQuery(printQuery({ where }, "de", ix), ix).def.where).toEqual(where);
});

test("verknüpft:unter: finds items linked to X or to a descendant of X – e.g. a context inbox", () => {
	const { ix } = world();
	// "Idea: validation" links [[Nordlicht · France]], which is below Work
	expect(find(ix, "eingang verknüpft:unter:[[Work]]")).toEqual(["Idea: validation"]);
	const def = parseQuery("eingang verknüpft:unter:[[Work]]", ix).def;
	expect(printQuery(def, "de", ix)).toBe("eingang verknüpft:unter:[[Work]]");
	expect(printQuery(def, "en", ix)).toBe("inbox linked:under:[[Work]]");
	expect(parseQuery("inbox linked:under:[[Work]]", ix).def).toEqual(def);
	expect(find(ix, "eingang verknüpft:unter:[[Databases]]")).toEqual([]);
	expect(find(ix, "verknüpft:[[Work]]")).toEqual([]); // plain verknüpft: only X itself
});

test("blockiert: an open blocker or a waiting-for text; ohne:offene-kinder", () => {
	const m = setupRepo();
	const p = m.add({ title: "Project", type: SYS.project, props: { p_status: "st_active" } });
	const a = m.add({ title: "A", type: SYS.task, parent: p, props: { p_status: "st_todo" } });
	m.add({
		title: "B",
		type: SYS.task,
		parent: p,
		props: { p_status: "st_todo" },
		rels: { p_blocked: [a] },
	});
	const c = m.add({
		title: "C",
		type: SYS.task,
		parent: p,
		props: { p_status: "st_todo", p_waiting: "Certificate from the client" },
	});
	m.add({ title: "C1", type: SYS.task, parent: c, props: { p_status: "st_done" } });
	const d = m.add({ title: "D", type: SYS.task, parent: p, props: { p_status: "st_todo" } });
	m.add({ title: "D1", type: SYS.task, parent: d, props: { p_status: "st_todo" } });
	const run = (q: string) => find(m.index(), q);
	expect(run("blockiert")).toEqual(["B", "C"]);
	expect(run("blocked")).toEqual(["B", "C"]);
	expect(run("typ:Task -blockiert ohne:offene-kinder status:offen")).toEqual(["A", "D1"]);
	expect(run("type:Task without:open-children")).toEqual(["A", "B", "C", "C1", "D1"]);
	// the blocker is done: B is free again
	m.change(a, (doc) => doc.getMap("props").set("p_status", "st_done"));
	expect(run("blockiert")).toEqual(["C"]);
	// printed back in either language
	const ix = m.index();
	expect(printQuery(parseQuery("blockiert ohne:offene-kinder", ix).def, "en", ix)).toBe(
		"blocked without:open-children",
	);
});

test("files under a project: below it, or used in an entry below it (embedded, linked, ref)", () => {
	const m = new MemRepo();
	const proj = m.add({ title: "Project" });
	const note = m.add({
		title: "Meeting",
		parent: proj,
		body: "See ![[spec.pdf]] and [[plan.pdf]].",
	});
	m.add({ kind: "file", title: "spec.pdf" }); // no place of its own: embedded in the meeting
	m.add({ kind: "file", title: "plan.pdf", parent: m.add({ title: "Archive" }) }); // placed elsewhere, linked in the meeting
	m.add({ kind: "file", title: "direct.pdf", parent: proj });
	m.add({ kind: "file", title: "other.pdf" });
	const r = m.add({ kind: "file", title: "ref.pdf" });
	m.change(note, (d) => setMember(d, "refs", r, true));
	const ix = m.index();
	expect(find(ix, "datei unter:[[Project]]")).toEqual([
		"direct.pdf",
		"plan.pdf",
		"ref.pdf",
		"spec.pdf",
	]);
	// in: (directly below) stays strict
	expect(find(ix, "datei in:[[Project]]")).toEqual(["direct.pdf"]);
});

test("a view's filter applies without a base query too", () => {
	const where = { tag: "x" };
	expect(tabDef(undefined, { id: "t", pos: "a", kind: "list", where }).where).toEqual(where);
	expect(tabDef({ type: "t_a" }, { id: "t", pos: "a", kind: "list" }).where).toEqual({
		type: "t_a",
	});
	expect(tabDef({ type: "t_a" }, { id: "t", pos: "a", kind: "list", where }).where).toEqual({
		and: [{ type: "t_a" }, where],
	});
});

test("a view's order by hand comes first, the rest follows as usual; a sort wins over it", () => {
	const { ix, relaunch, fr, nordFr } = world();
	const tab = { id: "t", pos: "a", kind: "table" as const };
	const ids = (extra: object) =>
		runQuery(tabDef({ type: SYS.project }, { ...tab, ...extra }), { ix }).items.map((i) => i.id);
	expect(ids({})).toEqual([nordFr, relaunch, fr]);
	expect(ids({ order: [fr] })).toEqual([fr, nordFr, relaunch]);
	expect(ids({ order: [fr, "gone", relaunch, nordFr] })).toEqual([fr, relaunch, nordFr]);
	expect(ids({ order: [fr], sort: [{ key: "title" }] })).toEqual([nordFr, relaunch, fr]);
});

test("a comparison without a value (a filter just added) lets everything through", () => {
	const { ix } = world();
	const count = (where: object) =>
		runQuery({ where: { and: [{ type: SYS.project }, where] } as never }, { ix }).items.length;
	expect(count({ prop: "Status", op: ":" })).toBe(3);
	expect(count({ prop: "Status", op: "!=", value: "" })).toBe(3);
	expect(count({ prop: "Status", op: ":", value: "Planung" })).toBe(1);
});

test("Project.status: a condition on a field of the entries another field points to", () => {
	const w = world();
	const id = (title: string) => w.m.index().resolveTitle(title)!;
	const [mockups, colours, kickoff] = ["Create mockups", "Pick colours", "Kick-off"].map(id);
	w.m.change(w.nordFr, (d) => setProp(d, "p_status", "st_paused"));
	w.m.change(colours!, (d) => setRel(d, "p_blocked", mockups!, true));
	w.m.change(colours!, (d) => setRel(d, "p_blocked", kickoff!, true));
	const ix = w.m.index();
	const tasks = (q: string) => find(ix, `typ:Task ${q}`).sort();
	const inNord = ["Kick-off", "Pick colours"];
	const inFrance = ["Check required fields", "Create mockups"];

	expect(tasks("Projekt.status:Pausiert")).toEqual(inNord);
	expect(tasks("Projekt.status!=Pausiert")).toEqual(inFrance);
	expect(tasks("darüber.status:aktiv")).toEqual([...inFrance, ...inNord].sort());
	expect(tasks('darüber.darüber.titel:"Relaunch France"')).toEqual([
		"Check required fields",
		...inNord,
	]);
	// several entries: one that fits is enough, "is not" means none of them; without any it holds
	expect(tasks('"Blockiert durch".status:offen')).toEqual(["Pick colours"]);
	expect(tasks('"Blockiert durch".status:erledigt')).toEqual(["Pick colours"]);
	expect(tasks('"Blockiert durch".status!=erledigt')).toEqual([...inFrance, "Kick-off"].sort());
	expect(tasks('-"Blockiert durch".fällig:leer')).toEqual(["Pick colours"]);

	// stored like any other field, so an app that does not know it finds nothing instead of failing
	const where = { prop: "Blockiert durch.status", op: ":" as const, value: "open" };
	expect(parseQuery('"Blockiert durch".status:offen', ix)).toEqual({ def: { where }, errors: [] });
	const text = printQuery({ where }, "de", ix);
	expect(text).toBe('"Blockiert durch.status":offen');
	expect(parseQuery(text, ix).def).toEqual({ where });
});

test("a name with a dot of its own stays one field", () => {
	const m = setupRepo();
	m.addType("t_a", { name: "Akte", properties: [{ id: "p_nr", name: "Nr.Titel", kind: "text" }] });
	m.add({ title: "A", type: "t_a", props: { p_nr: "7" } });
	const ix = m.index();
	expect(find(ix, "Nr.Titel:7")).toEqual(["A"]);
	expect(printQuery(parseQuery("Nr.Titel:7", ix).def, "en", ix)).toBe("Nr.Titel:7");
});
