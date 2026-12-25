import { afterAll, beforeEach, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { addDrawing, drawingFence, writeElements } from "@orbis/core/drawing";
import { addDaysISO, replaceBody, setExtra, todayISO } from "@orbis/core/model";
import { SYS } from "@orbis/core/setup";
import { deleteItem } from "@orbis/core/trash";
import { Mirror } from "@orbis/server/mirror";
import { OpError, type Ops } from "@orbis/server/ops";
import {
	addUpdate,
	create,
	place,
	remove,
	restore,
	setStatusGroup,
	suggest,
	update,
} from "@orbis/server/ops/items";
import { get, query, search } from "@orbis/server/ops/read";
import {
	convertPreview,
	defineType,
	deletePreview,
	schema,
	updateType,
} from "@orbis/server/ops/types";
import { capInput } from "@orbis/server/schemas";
import { storeWriter } from "@orbis/server/setup";
import type { Store } from "@orbis/server/store";
import * as Y from "yjs";
import { addCard, CARD, removeTempDirs } from "../support/helpers";
import { setupStore } from "../support/store";

afterAll(removeTempDirs);

let dir: string;
let s: Store;
let ops: Ops;
const A = "agent:test";
beforeEach(() => {
	({ dir, s, ops } = setupStore("orbis-ops-"));
	addCard(storeWriter(s, A));
	s.flush();
});
const props = (ref: string) => get(ops, ref).properties as Record<string, unknown>;

test("progress report: status, update and follow-up task, all through names", () => {
	const p = create(
		ops,
		{ title: "Northern Lights · France", type: "Projekt", properties: { Status: "Planung" } },
		A,
	);
	const t = create(ops, { title: "Mapping", type: "Task", parent: "Northern Lights · France" }, A);
	// "Northern Lights: mapping done, review on Friday"
	update(ops, "Mapping", { properties: { Status: "erledigt" } }, A);
	addUpdate(ops, "Northern Lights", "Mapping done, review on Friday", "In Bearbeitung", "test", A);
	create(
		ops,
		{ title: "Review", type: "Task", parent: p.id, properties: { Fällig: "2026-10-30" } },
		A,
	);
	const got = get(ops, p.id);
	expect(got.status).toBe("In Bearbeitung (active)");
	expect((got.updates as { text: string }[])[0]!.text).toBe("Mapping done, review on Friday");
	expect(got.progress).toBe("1/2 done");
	expect(get(ops, t.id).status).toBe("Erledigt (done)");
	const q = query(ops, "typ:Task status:offen unter:[[Northern Lights · France]]");
	expect(q.items.map((i) => i.title)).toEqual(["Review"]);
	expect(ops.line(q.items[0]!)).toContain("due 2026-10-30");
});

test("errors are helpful: unknown property, option, type, ambiguous title, cycles", () => {
	create(ops, { title: "P", type: "Projekt" }, A);
	expect(() =>
		create(ops, { title: "x", type: "Projekt", properties: { Color: "red" } }, A),
	).toThrow(/Unknown property "Color".*Status/);
	expect(() =>
		create(ops, { title: "x", type: "Projekt", properties: { Status: "Purple" } }, A),
	).toThrow(/Options: Backlog \(todo\)/);
	expect(() => create(ops, { title: "x", type: "Book" }, A)).toThrow(/Unknown type "Book"/);
	create(ops, { title: "Meeting" }, A);
	create(ops, { title: "Meeting" }, A);
	expect(() => ops.resolve("Meeting")).toThrow(/Several items/);
	const a = create(ops, { title: "A", type: "Karte" }, A);
	create(ops, { title: "B", type: "Karte", parent: a.id }, A);
	expect(() => place(ops, a.id, { parent: "B" }, A)).toThrow(/cycle/);
});

test("free properties are only read and removed, never added", () => {
	const n = create(ops, { title: "Course", properties: {} }, A);
	s.change(n.id, A, (doc) => {
		setExtra(doc, "ECTS", { k: "number", v: 6 });
		setExtra(doc, "Grade", { k: "number", v: 1.7 });
	});
	s.flush();
	expect(get(ops, n.id).free_properties).toEqual({ ECTS: 6, Grade: 1.7 });
	update(ops, n.id, { free_properties_remove: ["ects"] }, A);
	expect(get(ops, n.id).free_properties).toEqual({ Grade: 1.7 });
	// without a type there is nowhere to put a new property
	expect(() => update(ops, n.id, { properties: { Color: "red" } }, A)).toThrow(
		/Properties belong to a type/,
	);
});

test("the agent suggests for inbox items instead of sorting them", () => {
	const i = create(ops, { title: "The Art of Doing Science – Hamming" }, A);
	const w = create(ops, { title: "Knowledge", type: "Karte" }, A);
	expect(!!place(ops, w.id, { pin: true }, A).now.pinned).toBe(true);
	expect(() => place(ops, i.id, { parent: "Knowledge" }, A)).toThrow(/inbox.*suggest/);
	expect(() => place(ops, i.id, { pin: true }, A)).toThrow(/inbox/);
	expect(() => update(ops, i.id, { type: "Karte" }, A)).toThrow(/inbox/);
	suggest(ops, i.id, { type: "Karte", parent: "Knowledge", note: "Book" }, "test", A);
	const it = s.records.get(i.id)!;
	expect(it.suggestion?.type).toBe(CARD);
	expect(it.type).toBeNull();
});

test("a to-do made into the inbox stays there sorted; the agent may change it, the line says where it is", () => {
	const p = create(ops, { title: "Relaunch", type: "Projekt" }, A);
	const t = create(ops, { title: "Call Lena", type: "Task", parent: p.id, inbox: true }, A);
	expect(query(ops, "eingang").items.map((i) => i.title)).toEqual(["Call Lena"]);
	expect(ops.line(t)).toContain("in inbox");
	expect(ops.line(p)).not.toContain("in inbox");
	// sorted already: no longer the user's to sort, so the agent may move it on
	const other = create(ops, { title: "Website", type: "Projekt" }, A);
	const placed = place(ops, t.id, { parent: other.id }, A);
	expect(placed.in_inbox).toBe(false);
	expect(query(ops, "eingang").items.map((i) => i.title)).toEqual(["Call Lena"]);
	// done, it leaves the inbox
	update(ops, t.id, { properties: { Status: "erledigt" } }, A);
	expect(query(ops, "eingang").items).toEqual([]);
	// pinned, it leaves it too
	const pinned = create(ops, { title: "Write Ben", type: "Task", inbox: true }, A);
	expect(place(ops, pinned.id, { pin: true }, A).now.inbox).toBeUndefined();
	expect(query(ops, "eingang").items).toEqual([]);
});

test("files never get a type, neither directly nor as a suggestion", () => {
	const f = s.create({ kind: "file", title: "invoice.pdf" }, A);
	expect(() => update(ops, f, { type: "Karte" }, A)).toThrow(/file/);
	expect(() => suggest(ops, f, { type: "Karte" }, "test", A)).toThrow(/file/);
	expect(s.records.get(f)!.type).toBeNull();
});

test("place moves an entry, also a file; null takes it out", () => {
	const a = create(ops, { title: "Project A" }, A).id;
	const b = create(ops, { title: "Project B", parent: a }, A).id;
	const f = s.create({ kind: "file", title: "sketch.png", parent: a }, A);
	expect(s.index().parentOf(f)).toBe(a);
	place(ops, f, { parent: "Project B" }, A);
	expect(s.index().parentOf(f)).toBe(b);
	expect(s.index().childrenOf(a)).toEqual([b]);
	// pinning is a shortcut: the entry stays where it is
	place(ops, b, { pin: true }, A);
	expect(s.index().parentOf(b)).toBe(a);
	place(ops, b, { parent: null }, A);
	expect(s.index().parentOf(b)).toBeUndefined();
	expect(get(ops, b).part_of).toBeUndefined();
});

test("an agent marks what holds up; the type shows the status groups", () => {
	defineType(
		ops,
		{
			name: "Step",
			properties: [
				{
					name: "Stage",
					kind: "status",
					options: ["New (todo)", "Resting (active)", "Finished (done)", "Stopped (done)"],
				},
				{ name: "Waits on", kind: "relation", multiple: true, blocks: true },
			],
		},
		A,
	);
	const a = create(ops, { title: "Boxes", type: "Step" }, A);
	const b = create(
		ops,
		{ title: "Packing", type: "Step", properties: { "Waits on": ["Boxes"] } },
		A,
	);
	const ix = s.index();
	expect(ix.isBlocked(ix.get(b.id)!)).toBe(true);
	update(ops, "Boxes", { properties: { Stage: "in Arbeit" } }, A); // a German synonym finds the group
	expect(get(ops, a.id).status).toBe("Resting (active)");
	const info = schema(ops).types.find((x) => x.name === "Step")!;
	expect(info.properties.map((p) => p.options ?? p.blocks)).toEqual([
		["New (todo)", "Resting (active)", "Finished (done)", "Stopped (done)"],
		true,
	]);
	// a type has one status
	expect(() =>
		updateType(
			ops,
			"Step",
			{ add_properties: [{ name: "Second", kind: "status", options: ["A (todo)"] }] },
			A,
		),
	).toThrow(/has a status already/);
});

test("define a type and its views without code, query by type name", () => {
	defineType(ops, { name: "Person", description: "People" }, A);
	defineType(
		ops,
		{
			name: "Buch",
			properties: [
				{
					name: "Author",
					kind: "relation",
					target: "typ:Person",
					inverse: "Bücher",
					multiple: true,
				},
				{
					name: "Status",
					kind: "status",
					options: ["Want to read (todo)", "Reading (active)", "Read (done)"],
				},
				{ name: "Rating", kind: "number" },
			],
		},
		A,
	);
	create(ops, { title: "Richard Hamming", type: "Person" }, A);
	create(
		ops,
		{ title: "The Art", type: "Buch", properties: { Author: ["Richard Hamming"], Rating: "5" } },
		A,
	);
	create(ops, { title: "No author", type: "Buch" }, A);
	updateType(
		ops,
		"Buch",
		{
			views: [
				{ name: "No author", query: "author:leer", view: "triage" },
				{ name: "All", view: "table" },
			],
		},
		A,
	);
	// set up in German: "Buch" lists as "Bücher"
	const r = query(ops, "Bücher");
	expect(r.list).toBe("Bücher");
	expect(r.items.map((i) => i.title)).toEqual(["No author"]);
	expect(
		schema(ops)
			.types.find((x) => x.name === "Buch")!
			.views.map((v) => v.name),
	).toEqual(["No author", "All"]);
	const person = get(ops, "Richard Hamming");
	expect(person.related_by).toEqual(["Bücher: The Art"]);
	expect(props("The Art")).toMatchObject({
		Author: ["Richard Hamming"],
		Rating: 5,
		Status: "Want to read",
	});
	// numbers in plain or German notation
	for (const [raw, n] of [
		["4.5", 4.5],
		["4,5", 4.5],
		["1.234,5", 1234.5],
	] as const) {
		update(ops, "The Art", { properties: { Rating: raw } }, A);
		expect(props("The Art").Rating).toBe(n);
	}
	expect(() => update(ops, "The Art", { properties: { Rating: "lots" } }, A)).toThrow(/number/);
	update(ops, "The Art", { properties: { Rating: 5 } }, A);
	expect(convertPreview(ops, { type: "Buch", direction: "type_to_tag" }).would_lose_type).toBe(2);
});

test("one kind of select: several values, a default that keeps it filled, a select turned into the status", () => {
	defineType(
		ops,
		{
			name: "Article",
			properties: [
				{ name: "Phase", kind: "select", options: ["Idea", "Draft", "Done"], default: "Idea" },
				{ name: "Channels", kind: "select", multiple: true, options: ["Blog", "Newsletter"] },
				{ name: "Stage", kind: "select", multiple: true, options: ["A", "B"] },
			],
		},
		A,
	);
	const info = schema(ops).types.find((x) => x.name === "Article")!;
	expect(info.properties.map((p) => [p.name, p.kind, p.multiple ?? false, p.default])).toEqual([
		["Phase", "select", false, "Idea"],
		["Channels", "select", true, undefined],
		["Stage", "select", true, undefined],
	]);
	// new entries get the default; several values take a list
	const a = create(
		ops,
		{ title: "First article", type: "Article", properties: { Channels: "Blog, Newsletter" } },
		A,
	);
	expect(props(a.id)).toMatchObject({
		Phase: "Idea",
		Channels: "Blog, Newsletter",
	});
	// with a default it cannot be emptied
	expect(() => update(ops, a.id, { properties: { Phase: null } }, A)).toThrow(/cannot be empty/);
	// a select becomes the status: its options get groups, the German "erledigt" works
	updateType(
		ops,
		"Article",
		{
			change_properties: [
				{
					property: "Phase",
					kind: "status",
					options: ["Idea (todo)", "Draft (active)", "Done (done)"],
				},
			],
		},
		A,
	);
	update(ops, a.id, { properties: { Phase: "erledigt" } }, A);
	expect(props(a.id).Phase).toBe("Done");
	expect(() => update(ops, a.id, { properties: { Phase: null } }, A)).toThrow(/cannot be empty/);
	// a second status is refused
	expect(() =>
		updateType(
			ops,
			"Article",
			{ change_properties: [{ property: "Channels", kind: "status" }] },
			A,
		),
	).toThrow(/has a status already/);
});

test("a status added later: default options, existing entries show the default, a multi select keeps its first match", () => {
	defineType(
		ops,
		{
			name: "Memo",
			properties: [{ name: "Phase", kind: "select", multiple: true, options: ["New", "Done"] }],
		},
		A,
	);
	const old = create(
		ops,
		{ title: "Old memo", type: "Memo", properties: { Phase: "Done, New" } },
		A,
	);
	defineType(ops, { name: "Slip" }, A);
	const z = create(ops, { title: "Already there", type: "Slip" }, A);
	// no options given: the three default ones of the German setup
	updateType(ops, "Slip", { add_properties: [{ name: "Stage", kind: "status" }] }, A);
	const info = schema(ops).types.find((x) => x.name === "Slip")!;
	expect(info.properties[0]!.options).toEqual([
		"Offen (todo)",
		"Aktiv (active)",
		"Erledigt (done)",
	]);
	expect(get(ops, z.id).status).toBe("Offen (todo)");
	expect(query(ops, "typ:Slip status:offen").items.map((i) => i.title)).toEqual(["Already there"]);
	expect(query(ops, "typ:Slip stage:offen").items.map((i) => i.title)).toEqual(["Already there"]);
	expect(query(ops, "typ:Slip stage:leer").items).toEqual([]);
	// several values into the one status: the first that matches an option
	updateType(
		ops,
		"Memo",
		{
			change_properties: [
				{ property: "Phase", kind: "status", options: ["New (todo)", "Done (done)"] },
			],
		},
		A,
	);
	expect(get(ops, old.id).status).toBe("Done (done)");
	// a status never runs out of options
	expect(() =>
		updateType(ops, "Slip", { change_properties: [{ property: "Stage", options: [] }] }, A),
	).toThrow(/at least one option/);
	// removed capabilities are refused, not silently dropped
	expect(capInput.safeParse({ status: "Stage" }).success).toBe(false);
	expect(capInput.safeParse({ updates: true }).success).toBe(true);
});

test("query blocks written by an agent in text form are stored as JSON and read back as text", () => {
	const o = create(
		ops,
		{ title: "Work", body: "Projects:\n\n```query typ:Projekt unter:diese```" },
		A,
	);
	expect(s.records.get(o.id)!.body).toContain('"type":"sys:project"');
	expect(get(ops, o.id).body).toContain("typ:Projekt unter:diese");
});

test("markdown mirror writes items below their home and removes stale files", () => {
	const m = new Mirror(s, join(dir, "vault"), ops.blobs);
	const a = create(ops, { title: "Work", pin: true }, A);
	const p = create(
		ops,
		{
			title: "Relaunch",
			type: "Projekt",
			parent: a.id,
			properties: { Status: "In Bearbeitung" },
		},
		A,
	);
	create(ops, { title: "Idea" }, A);
	m.sync();
	const f = join(dir, "vault", "Work", "Relaunch.md");
	expect(readFileSync(f, "utf8")).toContain("Status:\n  - In Bearbeitung");
	expect(existsSync(join(dir, "vault", "Eingang", "Idea.md"))).toBe(true);
	update(ops, p.id, { title: "Relaunch 2026" }, A);
	m.sync();
	expect(existsSync(f)).toBe(false);
	expect(existsSync(join(dir, "vault", "Work", "Relaunch 2026.md"))).toBe(true);
});

test("a note's drawing: agents read its text, the mirror writes it as .excalidraw next to the note", () => {
	const m = new Mirror(s, join(dir, "vault"), ops.blobs);
	const work = create(ops, { title: "Work", pin: true }, A);
	const n = create(
		ops,
		{ title: "Sketch", parent: work.id, body: `Overview\n${drawingFence("d1")}\nEnd` },
		A,
	);
	// drawn on a device
	const client = new Y.Doc();
	Y.applyUpdate(client, Y.encodeStateAsUpdate(s.getDoc(n.id)));
	const sv = Y.encodeStateVector(client);
	client.transact(() => {
		addDrawing(client, "d1");
		writeElements(client, "d1", [
			{ id: "t", type: "text", text: "Login flow", version: 1, versionNonce: 1, index: "a0" },
		]);
	});
	s.applyRemote(n.id, Y.encodeStateAsUpdate(client, sv), "web:test");
	expect(get(ops, n.id).drawings).toEqual([{ id: "d1", elements: 1, text: "Login flow" }]);
	expect(search(ops, "login flow").map((h) => h.item.id)).toContain(n.id);
	m.sync();
	const md = readFileSync(join(dir, "vault", "Work", "Sketch.md"), "utf8");
	expect(md).toContain("Overview\n![[Sketch.excalidraw]]\nEnd");
	const file = JSON.parse(readFileSync(join(dir, "vault", "Work", "Sketch.excalidraw"), "utf8"));
	expect(file.elements.map((e: { text: string }) => e.text)).toEqual(["Login flow"]);
});

test("agent edits see text typed moments ago", () => {
	const n = create(ops, { title: "Typing", body: "hello world" }, A);
	const client = new Y.Doc();
	Y.applyUpdate(client, Y.encodeStateAsUpdate(s.getDoc(n.id)));
	const sv = Y.encodeStateVector(client);
	client.transact(() => replaceBody(client, "hello world and more typing"));
	s.applyRemote(n.id, Y.encodeStateAsUpdate(client, sv), "web:test");
	update(ops, n.id, { old_text: "hello", new_text: "HELLO" }, A);
	expect(s.records.get(n.id)!.body).toBe("HELLO world and more typing");
	expect(() => update(ops, n.id, { old_text: "nope", new_text: "x" }, A)).toThrow(OpError);
});

test("delete asks what happens to what lies below; restore brings them back", () => {
	const p = create(ops, { title: "Website", type: "Projekt" }, A);
	create(ops, { title: "Navbar", type: "Task", parent: "Website" }, A);
	expect(() => remove(ops, p.id, undefined, A)).toThrow(/children/);
	expect(s.records.get(p.id)!.deleted).toBe(false);
	expect(remove(ops, p.id, "trash", A).below).toBe(1);
	expect(s.index().get(p.id)).toBeUndefined();
	expect(s.index().resolveTitle("Navbar")).toBeUndefined();
	expect(restore(ops, "Website", A).back).toBe(1);
	expect(s.index().resolveTitle("Navbar")).toBeDefined();
});

test("types are never deleted or changed through the item tools; only update_type previews", () => {
	create(ops, { title: "Website", type: "Projekt", properties: { Status: "aktiv" } }, A);
	const seq = s.seq;
	for (const ref of [SYS.project, SYS.task]) {
		expect(() => remove(ops, ref, undefined, A)).toThrow(/update_type with delete_preview/);
		expect(() => remove(ops, ref, "trash", A)).toThrow(/is a type/);
		expect(() => update(ops, ref, { title: "Gone", type: null }, A)).toThrow(/update_type/);
		expect(() => place(ops, ref, { pin: true }, A)).toThrow(/update_type/);
		expect(() => suggest(ops, ref, { note: "x" }, A, A)).toThrow(/update_type/);
	}
	expect(s.seq).toBe(seq); // nothing written
	expect(s.index().types.size).toBe(3);
	expect(s.index().get(s.index().resolveTitle("Website")!)!.type).toBe(SYS.project);
	const preview = deletePreview(ops, "Projekt");
	expect(preview.entries).toBe(1);
	expect(s.index().types.has(SYS.project)).toBe(true);
	// the shared trash refuses a type as well; the app deletes types through deleteType
	expect(() => deleteItem(storeWriter(s, A), s.index(), SYS.task)).toThrow(/type page/);
});

test("done date: set when the status enters done, kept between done options, cleared on reopen", () => {
	create(ops, { title: "Mapping", type: "Task" }, A);
	const get = () => s.records.get(s.index().resolveTitle("Mapping")!)!;
	expect(get().doneAt).toBeUndefined();
	update(ops, "Mapping", { properties: { Status: "Erledigt" } }, A);
	const first = get().doneAt!;
	expect(first).toBeGreaterThan(Date.now() - 5000);
	update(ops, "Mapping", { properties: { Status: "Verworfen" } }, A);
	expect(get().doneAt).toBe(first);
	update(ops, "Mapping", { properties: { Status: "In Bearbeitung" } }, A);
	expect(get().doneAt).toBeUndefined();
	setStatusGroup(ops, ["Mapping"], "done", A);
	expect(get().doneAt).toBeDefined();
	const q = (text: string) => query(ops, text).items.map((i) => i.title);
	expect(q("erledigt>-7d")).toEqual(["Mapping"]);
	expect(q("done>-7d")).toEqual(["Mapping"]);
	expect(q("erledigt<-7d")).toEqual([]);
});

test("an update with a status change dates the done date with the update", () => {
	const p = create(ops, { title: "Website", type: "Projekt" }, A);
	addUpdate(ops, "Website", "Finished", "Erledigt", "test", A);
	const it = s.records.get(p.id)!;
	expect(it.doneAt).toBe(it.updates.at(-1)!.at);
});

test("tolerant input: plural type names, option synonyms and periods on create", () => {
	const p = create(
		ops,
		{
			title: "Website",
			type: "Projekte",
			properties: { Status: "in Arbeit", Priorität: "high", Zeitraum: "1.11.2026/30.11.2026" },
		},
		A,
	);
	const it = s.records.get(p.id)!;
	expect(it.type).toBe(SYS.project);
	expect(it.props).toMatchObject({
		p_status: "st_active",
		p_priority: "pr_high",
		p_period: "2026-11-01/2026-11-30",
	});
});

test.each([
	["fertig", "st_done"],
	["Paused", "st_paused"],
	["planning", "st_planning"],
	["cancelled", "st_canceled"],
	["offen", "st_backlog"],
	["In Progress", "st_active"],
])("tolerant input: status word %p is %p", (word, opt) => {
	const p = create(ops, { title: "Website", type: "Projekt" }, A);
	update(ops, p.id, { properties: { Status: word } }, A);
	expect(s.records.get(p.id)!.props.p_status).toBe(opt);
});

test.each([
	["10/30/2026", "2026-10-30"],
	["30.10.2026", "2026-10-30"],
	["2026-10-30T09:00", "2026-10-30T09:00"],
	["30.10.2026 9:30", "2026-10-30T09:30"],
	["morgen", addDaysISO(1)],
	["tomorrow", addDaysISO(1)],
	["heute", todayISO()],
	["+3d", addDaysISO(3)],
	["in 2 Wochen", addDaysISO(14)],
])("tolerant input: due date %p is %p", (raw, want) => {
	const t = create(ops, { title: "Review", type: "tasks" }, A);
	update(ops, t.id, { properties: { Fällig: raw } }, A);
	expect(s.records.get(t.id)!.props.p_due).toBe(want);
});

test("tolerant input: weekdays; unclear input is rejected; status groups by word, all or nothing", () => {
	const t = create(ops, { title: "Review", type: "Task" }, A);
	update(ops, t.id, { properties: { Fällig: "Freitag" } }, A);
	const fri = new Date(`${String(s.records.get(t.id)!.props.p_due)}T12:00:00`);
	expect(fri.getDay()).toBe(5);
	// unclear input is rejected with an explanation, nothing guessed
	expect(() => update(ops, t.id, { properties: { Status: "blockiert" } }, A)).toThrow(
		/not a status.*Waiting for/,
	);
	expect(() => update(ops, t.id, { properties: { Fällig: "31.02.2026" } }, A)).toThrow(
		/needs a date like/,
	);
	expect(() => update(ops, t.id, { properties: { Fällig: "soon" } }, A)).toThrow(
		/needs a date like/,
	);
	expect(setStatusGroup(ops, ["Review"], "erledigt", A)[0]!.props.p_status).toBe("st_done");
	expect(setStatusGroup(ops, ["Review"], "Verworfen", A)[0]!.props.p_status).toBe("st_dropped");
	// all or nothing: one unknown item, nothing changes
	expect(() => setStatusGroup(ops, ["Review", "Does not exist"], "offen", A)).toThrow(
		/Does not exist/,
	);
	expect(s.records.get(t.id)!.props.p_status).toBe("st_dropped");
});

test("queries understand status synonyms and dates in other notations", () => {
	create(
		ops,
		{ title: "Running", type: "Task", properties: { Status: "In Bearbeitung", Fällig: "heute" } },
		A,
	);
	create(ops, { title: "New", type: "Task" }, A);
	const q = (text: string) =>
		query(ops, text)
			.items.map((i) => i.title)
			.sort();
	expect(q('typ:Tasks status:"in Arbeit"')).toEqual(["Running"]);
	expect(q("type:tasks status:in_progress")).toEqual(["Running"]);
	expect(q('typ:Task status:"nicht begonnen"')).toEqual(["New"]);
	expect(q(`fällig:${todayISO().split("-").reverse().join(".")}`)).toEqual(["Running"]);
	expect(q("fällig:heute")).toEqual(["Running"]);
	expect(q('status:"In Progress"')).toEqual(["Running"]);
});

test("the agent sees a type's list name", () => {
	updateType(ops, "Karte", { plural: "Slips" }, A);
	expect(schema(ops).types.find((x) => x.name === "Karte")!.list).toBe("Slips");
});

test("a reading list: progress from two numbers of the entry, the page read of the pages", () => {
	defineType(
		ops,
		{
			name: "Book",
			properties: [
				{
					name: "Reading",
					kind: "status",
					options: ["Later (todo)", "Now (active)", "Read (done)"],
				},
				{ name: "Pages", kind: "number" },
				{ name: "Page", kind: "number" },
				{ name: "Progress", kind: "computed", computed: "progress:Page/Pages" },
			],
		},
		A,
	);
	const info = schema(ops).types.find((x) => x.name === "Book")!;
	expect(info.properties.find((p) => p.name === "Progress")?.computed).toBe(
		"progress: Page of Pages",
	);
	const b = create(
		ops,
		{ title: "Middlemarch", type: "Book", properties: { Reading: "Now", Pages: 300, Page: 120 } },
		A,
	);
	// two changes of one property: the later one keeps the computation the first one set
	updateType(
		ops,
		"Book",
		{
			change_properties: [
				{ property: "Progress", computed: "progress:Pages/Page" },
				{ property: "Progress", description: "How far I am" },
			],
		},
		A,
	);
	const computed = () =>
		schema(ops)
			.types.find((x) => x.name === "Book")!
			.properties.find((p) => p.name === "Progress")?.computed;
	expect(computed()).toBe("progress: Pages of Page");
	updateType(
		ops,
		"Book",
		{ change_properties: [{ property: "Progress", computed: "progress:Page/Pages" }] },
		A,
	);
	// entries below with a status don't count for it
	create(ops, { title: "Chapter notes", type: "Task", parent: "Middlemarch" }, A);
	expect(get(ops, b.id).progress).toBe("120/300");
	expect(props(b.id).Progress).toBe("120/300");
	expect(query(ops, "type:Book Progress>39").items.map((i) => i.title)).toEqual(["Middlemarch"]);
	expect(query(ops, "type:Book Progress>40").items).toEqual([]);
	// past the last page it is full; without the pages there is nothing to show
	update(ops, b.id, { properties: { Page: 350 } }, A);
	expect(get(ops, b.id).progress).toBe("300/300");
	const c = create(ops, { title: "Unopened", type: "Book", properties: { Page: 10 } }, A);
	expect(get(ops, c.id).progress).toBe("0/0");
	expect(() =>
		updateType(
			ops,
			"Book",
			{ change_properties: [{ property: "Progress", computed: "progress:Page/Title" }] },
			A,
		),
	).toThrow(/"Title" is no number property/);
	// a wrong name changes nothing, not even what comes before it in the same call
	expect(() =>
		updateType(
			ops,
			"Book",
			{
				add_properties: [
					{ name: "Chapters", kind: "number" },
					{ name: "Read", kind: "computed", computed: "progress:Chapter/Chapters" },
				],
			},
			A,
		),
	).toThrow(/"Chapter" is no number property/);
	expect(get(ops, b.id).properties).not.toHaveProperty("Chapters");
	// a text turned into a number in the same call counts
	updateType(
		ops,
		"Book",
		{
			add_properties: [{ name: "Chapter", kind: "text" }],
		},
		A,
	);
	updateType(
		ops,
		"Book",
		{
			add_properties: [
				{ name: "Chapters", kind: "number" },
				{ name: "Read", kind: "computed", computed: "progress:Current chapter/Chapters" },
			],
			// two changes of one property: both count
			change_properties: [
				{ property: "Chapter", name: "Current chapter" },
				{ property: "Chapter", kind: "number" },
			],
		},
		A,
	);
	const book = schema(ops).types.find((x) => x.name === "Book")!;
	expect(book.properties.find((p) => p.name === "Read")?.computed).toBe(
		"progress: Current chapter of Chapters",
	);
});
