import { expect, test } from "bun:test";
import type { Lang } from "@orbis/core/i18n";
import { newId, removeProp, setMeta, upsertProp } from "@orbis/core/model";
import { addPresets, PRESETS, type PresetKey, presetType, SYS } from "@orbis/core/presets";
import { runSetup, typeTabs } from "@orbis/core/setup";
import { MemRepo } from "../support/helpers";

/** A workspace that starts with these presets; without any named, with the default ones. */
function start(presets?: readonly PresetKey[], lang: Lang = "en") {
	const m = new MemRepo();
	runSetup(m.writer, lang, undefined, presets);
	return m;
}
/** Adds presets the way "New type" does. */
function add(m: MemRepo, ...keys: PresetKey[]) {
	const ix = m.index();
	return addPresets(m.writer, "en", keys, { find: (k) => presetType(ix, k), newId });
}
const schema = (m: MemRepo, id: string) => m.index().types.get(id)!.schema;
const prop = (m: MemRepo, id: string, name: string) =>
	schema(m, id).properties.find((p) => p.name === name);
/** The type without what differs by when it was made: ids of types, sort keys, times. */
const shape = (m: MemRepo, id: string, ids: Record<string, string>) => {
	const { name, properties, capabilities, views } = schema(m, id);
	const text = JSON.stringify({
		name,
		capabilities,
		properties: properties.map(({ sort: _s, ...p }) => Object.entries(p).sort()),
		views: views!.map(({ pos: _p, ...v }) => Object.entries(v).sort()),
	});
	return Object.entries(ids).reduce((s, [from, to]) => s.replaceAll(from, to), text);
};

test("a new workspace gets projects and tasks, or just the types chosen, which can be none", () => {
	const types = (m: MemRepo) =>
		m
			.index()
			.typesInOrder()
			.map((t) => t.id);
	expect(types(start())).toEqual([SYS.project, SYS.task]);
	expect(types(start([]))).toEqual([]);
	const m = start(["book", "task"]);
	expect(types(m)).toEqual([SYS.task, SYS.book]);
	// nothing names a type that is not there
	expect(prop(m, SYS.task, "Project")).toBeUndefined();
	expect(prop(m, SYS.task, "Blocked by")!.target).toBe("type:Task");
	expect(typeTabs(m.index().types.get(SYS.task)!, "en").map((v) => v.name)).not.toContain(
		"By project",
	);
});

test("added one after the other, in any order, the types are as if chosen together", () => {
	const all = start(PRESETS);
	for (const order of [PRESETS, PRESETS.toReversed()]) {
		const m = start([]);
		const ids: Record<string, string> = {};
		for (const key of order) ids[add(m, key)[0]!] = SYS[key];
		for (const [id, sys] of Object.entries(ids))
			expect(shape(m, id, ids)).toBe(shape(all, sys, {}));
	}
	expect(add(all, ...PRESETS)).toEqual([]);
});

test("what the user changed in a type stays when another one joins it", () => {
	const m = start(["project"]);
	m.change(SYS.project, (d) => {
		upsertProp(d, "p_progress", { computed: { fn: "count" } });
		upsertProp(d, "p_summary", { name: "Tasks" });
		removeProp(d, "p_period");
	});
	const [task] = add(m, "task");
	expect(prop(m, SYS.project, "Progress")!.computed).toEqual({ fn: "count" });
	expect(prop(m, SYS.project, "Tasks")!.kind).toBe("text");
	expect(prop(m, SYS.project, "Period")).toBeUndefined();
	expect(prop(m, task!, "Project")!.above).toBe(SYS.project);
});

test("a deleted type can be added again: fresh, and the types left use the new one", () => {
	const m = start();
	m.change(SYS.task, (d) => setMeta(d, { deleted: true }));
	const [task] = add(m, "task");
	expect(task).not.toBe(SYS.task);
	expect(prop(m, SYS.project, "Tasks")!.mirror).toEqual({ type: task!, prop: "p_project" });
	expect(prop(m, SYS.project, "Progress")!.computed).toEqual({ fn: "progress", of: task! });
});

test("the user's own type of that name takes the preset's part", () => {
	const m = start([], "de");
	m.addType("t_own", {
		name: "Person",
		properties: [{ id: "p_x", name: "Company", kind: "text" }],
	});
	expect(add(m, "person")).toEqual([]);
	const [company] = add(m, "company");
	// their "Company" is a text: no relation beside it, and no other side of one
	expect(schema(m, "t_own").properties.map((p) => p.id)).toEqual(["p_x"]);
	expect(prop(m, company!, "People")).toBeUndefined();
});
