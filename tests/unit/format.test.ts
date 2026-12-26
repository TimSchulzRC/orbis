// Stored data must stay readable by every later version. Each fixture is its format as written then:
// never regenerate one, add one per new format instead. Formats 1 to 3 were dropped with the
// English stored names, before there was data to keep.
import { expect, test } from "bun:test";
import { Index } from "@orbis/core/graph";
import { FORMAT, type Item, PERSONAL, readItem, SETTINGS_ID } from "@orbis/core/model";
import { fromB64 } from "@orbis/core/protocol";
import { SYS } from "@orbis/core/setup";
import * as Y from "yjs";
import format4 from "../support/format-4.json";
import format5 from "../support/format-5.json";
import format6 from "../support/format-6.json";

function read(fixture: { format: number; docs: Record<string, string> }) {
	expect(FORMAT).toBeGreaterThanOrEqual(fixture.format);
	const records = new Map<string, Item>();
	for (const [id, u] of Object.entries(fixture.docs)) {
		const d = new Y.Doc();
		Y.applyUpdate(d, fromB64(u));
		const r = readItem(id, d);
		if (r) records.set(id, r);
	}
	expect(records.get(SETTINGS_ID)!.settings!.format).toBe(fixture.format);
	return new Index(records);
}

test("data of format 4 (6.11.2026) are read by this version", () => {
	expect(format4.format).toBe(4);
	const ix = read(format4);
	expect(ix.live.length).toBeGreaterThanOrEqual(40);
	expect(ix.get("ex-relaunch")!.title).toBe("Website relaunch");
	expect(ix.get("ex-relaunch")!.area).toBe(PERSONAL);
	expect(ix.parentOf("ex-relaunch")).toBe("ex-work"); // of its two places the one that was its home
	expect(ix.types.get("ex-type-book")!.schema.plural).toBe("Books");
	expect(ix.get("ex-f-diagram")!.file!.filetype).toBe("image");
	expect(ix.get("ex-f-sheet")!.kind).toBe("file");
	expect(ix.get("ex-week")!.body).toContain("```query\n");
});

test("data of format 5 (8.12.2026) are read by this version", () => {
	expect(format5.format).toBe(5);
	const ix = read(format5);
	const prop = (type: string, id: string) =>
		ix.types.get(type)!.schema.properties.find((p) => p.id === id)!;
	const project = prop(SYS.task, "p_project");
	const tasks = prop(SYS.project, "p_tasks");
	expect(project).toMatchObject({ kind: "relation", above: SYS.project });
	expect(tasks).toMatchObject({ kind: "relation", mirror: { type: SYS.task, prop: "p_project" } });
	expect(ix.relValues(ix.get("ex-t-pages-home")!, project)).toEqual(["ex-build"]);
	expect(ix.relValues(ix.get("ex-build")!, tasks)).toContain("ex-t-pages-home");
	const all = ix.types.get(SYS.task)!.schema.views!.find((v) => v.columns?.includes("above"));
	expect(all).toBeDefined();
});

test("data of format 6 (26.12.2026) are read by this version", () => {
	expect(format6.format).toBe(6);
	const ix = read(format6);
	const { properties } = ix.types.get("ex-type-video")!.schema;
	expect(properties.map((p) => [p.name, p.kind])).toEqual([
		["Editor", "person"],
		["Crew", "person"],
	]);
	const { props } = ix.get("ex-video")!;
	expect(ix.peopleIn(props.p_editor)).toEqual([{ id: "u-mia", name: "Mia Bergmann" }]);
	expect(ix.peopleIn(props.p_crew).map((p) => [p.name, !!p.left])).toEqual([
		["Mia Bergmann", false],
		["Noah Keller", true],
	]);
});
