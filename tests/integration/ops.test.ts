import { afterAll, beforeEach, expect, test } from "bun:test";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { addDaysISO, todayISO } from "@orbis/core/date";
import { addDrawing, drawingFence, writeElements } from "@orbis/core/drawing";
import { replaceBody, setExtra, setFileMeta } from "@orbis/core/model";
import { SYS } from "@orbis/core/presets";
import { deleteItem } from "@orbis/core/trash";
import { Mirror } from "@orbis/server/mirror";
import { OpError, type Ops } from "@orbis/server/ops";
import { addFile } from "@orbis/server/ops/files";
import { get, query, search } from "@orbis/server/ops/read";
import { convertPreview, deletePreview, schema } from "@orbis/server/ops/types";
import { capInput } from "@orbis/server/schemas";
import { storeWriter } from "@orbis/server/setup";
import type { Store } from "@orbis/server/store";
import { addCard, CARD, removeTempDirs } from "../support/helpers";
import { AG, type Agent, deviceUpdate, setupStore, TIM } from "../support/store";

afterAll(removeTempDirs);

let dir: string;
let s: Store;
let ops: Ops;
let agent: Agent;
beforeEach(() => {
	({ dir, s, ops, agent } = setupStore("orbis-ops-"));
	addCard(storeWriter(s, AG));
	s.flush();
});
const props = (ref: string) => get(ops, ref).properties as Record<string, unknown>;
const typeOf = (name: string) => schema(ops).types.find((x) => x.name === name)!;
/** The titles a query finds. */
const found = (text: string) => query(ops, text).items.map((i) => i.title);

test("progress report: status, update and follow-up task, all through names", () => {
	const p = agent.create({
		title: "Northern Lights · France",
		type: "Projekt",
		properties: { Status: "Planung" },
	});
	const t = agent.create({ title: "Mapping", type: "Task", parent: "Northern Lights · France" });
	// "Northern Lights: mapping done, review on Friday"
	agent.update("Mapping", { properties: { Status: "erledigt" } });
	agent.addUpdate("Northern Lights", "Mapping done, review on Friday", "In Bearbeitung", "test");
	agent.create({
		title: "Review",
		type: "Task",
		parent: p.id,
		properties: { Fällig: "2026-10-30" },
	});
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
	agent.create({ title: "P", type: "Projekt" });
	expect(() => agent.create({ title: "x", type: "Projekt", properties: { Color: "red" } })).toThrow(
		/Unknown property "Color".*Status/,
	);
	expect(() =>
		agent.create({ title: "x", type: "Projekt", properties: { Status: "Purple" } }),
	).toThrow(/Options: Backlog \(todo\)/);
	expect(() => agent.create({ title: "x", type: "Book" })).toThrow(/Unknown type "Book"/);
	agent.create({ title: "Meeting" });
	agent.create({ title: "Meeting" });
	expect(() => ops.resolve("Meeting")).toThrow(/Several items/);
	const a = agent.create({ title: "A", type: "Karte" });
	agent.create({ title: "B", type: "Karte", parent: a.id });
	expect(() => agent.place(a.id, { parent: "B" })).toThrow(/cycle/);
});

test("free properties are only read and removed, never added", () => {
	const n = agent.create({ title: "Course", properties: {} });
	s.change(n.id, AG, (doc) => {
		setExtra(doc, "ECTS", { k: "number", v: 6 });
		setExtra(doc, "Grade", { k: "number", v: 1.7 });
	});
	s.flush();
	expect(get(ops, n.id).free_properties).toEqual({ ECTS: 6, Grade: 1.7 });
	agent.update(n.id, { free_properties_remove: ["ects"] });
	expect(get(ops, n.id).free_properties).toEqual({ Grade: 1.7 });
	// without a type there is nowhere to put a new property
	expect(() => agent.update(n.id, { properties: { Color: "red" } })).toThrow(
		/Properties belong to a type/,
	);
});

test("the agent suggests for inbox items instead of sorting them", () => {
	const i = agent.create({ title: "The Art of Doing Science – Hamming" });
	const w = agent.create({ title: "Knowledge", type: "Karte" });
	expect(!!agent.place(w.id, { pin: true }).now.pinned).toBe(true);
	expect(() => agent.place(i.id, { parent: "Knowledge" })).toThrow(/inbox.*suggest/);
	expect(() => agent.place(i.id, { pin: true })).toThrow(/inbox/);
	expect(() => agent.update(i.id, { type: "Karte" })).toThrow(/inbox/);
	agent.suggest(i.id, { type: "Karte", parent: "Knowledge", note: "Book" });
	const it = s.records.get(i.id)!;
	expect(it.suggestion?.type).toBe(CARD);
	expect(it.type).toBeNull();
});

test("a to-do made into the inbox stays there sorted; the agent may change it, the line says where it is", () => {
	const p = agent.create({ title: "Relaunch", type: "Projekt" });
	const t = agent.create({ title: "Call Lena", type: "Task", parent: p.id, inbox: true });
	expect(found("eingang")).toEqual(["Call Lena"]);
	expect(ops.line(t)).toContain("in inbox");
	expect(ops.line(p)).not.toContain("in inbox");
	// sorted already: no longer the user's to sort, so the agent may move it on
	const other = agent.create({ title: "Website", type: "Projekt" });
	const placed = agent.place(t.id, { parent: other.id });
	expect(placed.in_inbox).toBe(false);
	expect(found("eingang")).toEqual(["Call Lena"]);
	// done, it leaves the inbox
	agent.update(t.id, { properties: { Status: "erledigt" } });
	expect(found("eingang")).toEqual([]);
	// pinned, it leaves it too
	const pinned = agent.create({ title: "Write Ben", type: "Task", inbox: true });
	expect(agent.place(pinned.id, { pin: true }).now.inbox).toBeUndefined();
	expect(found("eingang")).toEqual([]);
});

test("files never get a type, neither directly nor as a suggestion", () => {
	const f = s.create({ kind: "file", title: "invoice.pdf" }, AG);
	expect(() => agent.update(f, { type: "Karte" })).toThrow(/file/);
	expect(() => agent.suggest(f, { type: "Karte" })).toThrow(/file/);
	expect(s.records.get(f)!.type).toBeNull();
});

test("place moves an entry, also a file; null takes it out", () => {
	const a = agent.create({ title: "Project A" }).id;
	const b = agent.create({ title: "Project B", parent: a }).id;
	const f = s.create({ kind: "file", title: "sketch.png", parent: a }, AG);
	expect(s.index().parentOf(f)).toBe(a);
	agent.place(f, { parent: "Project B" });
	expect(s.index().parentOf(f)).toBe(b);
	expect(s.index().childrenOf(a)).toEqual([b]);
	// pinning is a shortcut: the entry stays where it is
	agent.place(b, { pin: true });
	expect(s.index().parentOf(b)).toBe(a);
	agent.place(b, { parent: null });
	expect(s.index().parentOf(b)).toBeUndefined();
	expect(get(ops, b).part_of).toBeUndefined();
});

test("an agent marks what holds up; the type shows the status groups", () => {
	agent.defineType({
		name: "Step",
		properties: [
			{
				name: "Stage",
				kind: "status",
				options: ["New (todo)", "Resting (active)", "Finished (done)", "Stopped (done)"],
			},
			{ name: "Waits on", kind: "relation", multiple: true, blocks: true },
		],
	});
	const a = agent.create({ title: "Boxes", type: "Step" });
	const b = agent.create({ title: "Packing", type: "Step", properties: { "Waits on": ["Boxes"] } });
	const ix = s.index();
	expect(ix.isBlocked(ix.get(b.id)!)).toBe(true);
	agent.update("Boxes", { properties: { Stage: "in Arbeit" } }); // a German synonym finds the group
	expect(get(ops, a.id).status).toBe("Resting (active)");
	const info = typeOf("Step");
	expect(info.properties.map((p) => p.options ?? p.blocks)).toEqual([
		["New (todo)", "Resting (active)", "Finished (done)", "Stopped (done)"],
		true,
	]);
	// a type has one status
	expect(() =>
		agent.updateType("Step", {
			add_properties: [{ name: "Second", kind: "status", options: ["A (todo)"] }],
		}),
	).toThrow(/has a status already/);
});

test("define a type and its views without code, query by type name", () => {
	agent.defineType({ name: "Person", description: "People" });
	agent.defineType({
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
	});
	agent.create({ title: "Richard Hamming", type: "Person" });
	agent.create({
		title: "The Art",
		type: "Buch",
		properties: { Author: ["Richard Hamming"], Rating: "5" },
	});
	agent.create({ title: "No author", type: "Buch" });
	agent.updateType("Buch", {
		views: [
			{ name: "No author", query: "author:leer", view: "triage" },
			{ name: "All", view: "table" },
		],
	});
	// set up in German: "Buch" lists as "Bücher"
	const r = query(ops, "Bücher");
	expect(r.list).toBe("Bücher");
	expect(r.items.map((i) => i.title)).toEqual(["No author"]);
	expect(typeOf("Buch").views.map((v) => v.name)).toEqual(["No author", "All"]);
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
		agent.update("The Art", { properties: { Rating: raw } });
		expect(props("The Art").Rating).toBe(n);
	}
	expect(() => agent.update("The Art", { properties: { Rating: "lots" } })).toThrow(/number/);
	agent.update("The Art", { properties: { Rating: 5 } });
	expect(convertPreview(ops, { type: "Buch", direction: "type_to_tag" }).would_lose_type).toBe(2);
});

test("one kind of select: several values, a default that keeps it filled, a select turned into the status", () => {
	agent.defineType({
		name: "Article",
		properties: [
			{ name: "Phase", kind: "select", options: ["Idea", "Draft", "Done"], default: "Idea" },
			{ name: "Channels", kind: "select", multiple: true, options: ["Blog", "Newsletter"] },
			{ name: "Stage", kind: "select", multiple: true, options: ["A", "B"] },
		],
	});
	const info = typeOf("Article");
	expect(info.properties.map((p) => [p.name, p.kind, p.multiple ?? false, p.default])).toEqual([
		["Phase", "select", false, "Idea"],
		["Channels", "select", true, undefined],
		["Stage", "select", true, undefined],
	]);
	// new entries get the default; several values take a list
	const a = agent.create({
		title: "First article",
		type: "Article",
		properties: { Channels: "Blog, Newsletter" },
	});
	expect(props(a.id)).toMatchObject({
		Phase: "Idea",
		Channels: "Blog, Newsletter",
	});
	// with a default it cannot be emptied
	expect(() => agent.update(a.id, { properties: { Phase: null } })).toThrow(/cannot be empty/);
	// a select becomes the status: its options get groups, the German "erledigt" works
	agent.updateType("Article", {
		change_properties: [
			{
				property: "Phase",
				kind: "status",
				options: ["Idea (todo)", "Draft (active)", "Done (done)"],
			},
		],
	});
	agent.update(a.id, { properties: { Phase: "erledigt" } });
	expect(props(a.id).Phase).toBe("Done");
	expect(() => agent.update(a.id, { properties: { Phase: null } })).toThrow(/cannot be empty/);
	// a second status is refused
	expect(() =>
		agent.updateType("Article", { change_properties: [{ property: "Channels", kind: "status" }] }),
	).toThrow(/has a status already/);
});

test("a status added later: default options, existing entries show the default, a multi select keeps its first match", () => {
	agent.defineType({
		name: "Memo",
		properties: [{ name: "Phase", kind: "select", multiple: true, options: ["New", "Done"] }],
	});
	const old = agent.create({ title: "Old memo", type: "Memo", properties: { Phase: "Done, New" } });
	agent.defineType({ name: "Slip" });
	const z = agent.create({ title: "Already there", type: "Slip" });
	// no options given: the three default ones of the German setup
	agent.updateType("Slip", { add_properties: [{ name: "Stage", kind: "status" }] });
	const info = typeOf("Slip");
	expect(info.properties[0]!.options).toEqual([
		"Offen (todo)",
		"Aktiv (active)",
		"Erledigt (done)",
	]);
	expect(get(ops, z.id).status).toBe("Offen (todo)");
	expect(found("typ:Slip status:offen")).toEqual(["Already there"]);
	expect(found("typ:Slip stage:offen")).toEqual(["Already there"]);
	expect(found("typ:Slip stage:leer")).toEqual([]);
	// several values into the one status: the first that matches an option
	agent.updateType("Memo", {
		change_properties: [
			{ property: "Phase", kind: "status", options: ["New (todo)", "Done (done)"] },
		],
	});
	expect(get(ops, old.id).status).toBe("Done (done)");
	// a status never runs out of options
	expect(() =>
		agent.updateType("Slip", { change_properties: [{ property: "Stage", options: [] }] }),
	).toThrow(/at least one option/);
	// removed capabilities are refused, not silently dropped
	expect(capInput.safeParse({ status: "Stage" }).success).toBe(false);
	expect(capInput.safeParse({ updates: true }).success).toBe(true);
});

test("query blocks written by an agent in text form are stored as JSON and read back as text", () => {
	const o = agent.create({
		title: "Work",
		body: "Projects:\n\n```query typ:Projekt unter:diese```",
	});
	expect(s.records.get(o.id)!.body).toContain('"type":"sys:project"');
	expect(get(ops, o.id).body).toContain("typ:Projekt unter:diese");
});

test("markdown mirror writes items below their home and removes stale files", () => {
	const m = new Mirror(s, join(dir, "vault"), ops.blobs);
	const a = agent.create({ title: "Work", pin: true });
	const p = agent.create({
		title: "Relaunch",
		type: "Projekt",
		parent: a.id,
		properties: { Status: "In Bearbeitung" },
	});
	agent.create({ title: "Idea" });
	m.sync();
	const f = join(dir, "vault", "Work", "Relaunch.md");
	expect(readFileSync(f, "utf8")).toContain("Status:\n  - In Bearbeitung");
	expect(existsSync(join(dir, "vault", "Eingang", "Idea.md"))).toBe(true);
	agent.update(p.id, { title: "Relaunch 2026" });
	m.sync();
	expect(existsSync(f)).toBe(false);
	expect(existsSync(join(dir, "vault", "Work", "Relaunch 2026.md"))).toBe(true);
});

/** A file item called `name` below `parent`, its content on the server. */
async function fileBelow(parent: string, name: string, content: string) {
	const hash = await ops.blobs.put(new TextEncoder().encode(content));
	const { id } = addFile(ops, { name: "x", hash, size: content.length, parent }, AG);
	s.change(id, AG, (d) => setFileMeta(d, { name }));
	s.flush();
	return { id, hash };
}

test("the mirror gives entries named with dots only a normal file name", async () => {
	const beside = join(dir, "Child.md");
	writeFileSync(beside, "mine");
	const m = new Mirror(s, join(dir, "vault"), ops.blobs);
	const top = agent.create({ title: "..", pin: true });
	const child = agent.create({ title: "Child", parent: top.id });
	const work = agent.create({ title: "Work", pin: true });
	await fileBelow(work.id, "..", "one");
	await fileBelow(work.id, ". .", "two");
	m.sync();
	expect(existsSync(join(dir, "vault", "-", "Child.md"))).toBe(true);
	const files = readdirSync(join(dir, "vault", "Work"));
	expect(files.map((f) => readFileSync(join(dir, "vault", "Work", f), "utf8")).sort()).toEqual([
		"one",
		"two",
	]);
	agent.remove(child.id, "trash");
	m.sync();
	expect(existsSync(join(dir, "vault", "-", "Child.md"))).toBe(false);
	expect(readFileSync(beside, "utf8")).toBe("mine");
});

test("a note that takes a file's place in the mirror leaves the file's content alone", async () => {
	const m = new Mirror(s, join(dir, "vault"), ops.blobs);
	const work = agent.create({ title: "Work", pin: true });
	const file = await fileBelow(work.id, "Notes.md", "original");
	m.sync();
	agent.create({ title: "Notes", parent: work.id, body: "The note" });
	agent.remove(file.id, "trash");
	m.sync();
	expect(readFileSync(join(dir, "vault", "Work", "Notes.md"), "utf8")).toContain("The note");
	expect(readFileSync(ops.blobs.path(file.hash), "utf8")).toBe("original");
});

test("a title too long for the disk does not keep the others out of the mirror", () => {
	const m = new Mirror(s, join(dir, "vault"), ops.blobs);
	agent.create({ title: "漢".repeat(100), pin: true });
	agent.create({ title: "Work", pin: true });
	m.sync();
	expect(existsSync(join(dir, "vault", "Work.md"))).toBe(true);
});

test("a note's drawing: agents read its text, the mirror writes it as .excalidraw next to the note", () => {
	const m = new Mirror(s, join(dir, "vault"), ops.blobs);
	const work = agent.create({ title: "Work", pin: true });
	const n = agent.create({
		title: "Sketch",
		parent: work.id,
		body: `Overview\n${drawingFence("d1")}\nEnd`,
	});
	// drawn on a device
	const drawn = deviceUpdate(s, n.id, (d) => {
		addDrawing(d, "d1");
		writeElements(d, "d1", [
			{ id: "t", type: "text", text: "Login flow", version: 1, versionNonce: 1, index: "a0" },
		]);
	});
	s.applyRemote(n.id, drawn, TIM);
	expect(get(ops, n.id).drawings).toEqual([{ id: "d1", elements: 1, text: "Login flow" }]);
	expect(search(ops, "login flow").map((h) => h.item.id)).toContain(n.id);
	m.sync();
	const md = readFileSync(join(dir, "vault", "Work", "Sketch.md"), "utf8");
	expect(md).toContain("Overview\n![[Sketch.excalidraw]]\nEnd");
	const file = JSON.parse(readFileSync(join(dir, "vault", "Work", "Sketch.excalidraw"), "utf8"));
	expect(file.elements.map((e: { text: string }) => e.text)).toEqual(["Login flow"]);
});

test("agent edits see text typed moments ago", () => {
	const n = agent.create({ title: "Typing", body: "hello world" });
	const typed = deviceUpdate(s, n.id, (d) => replaceBody(d, "hello world and more typing"));
	s.applyRemote(n.id, typed, TIM);
	agent.update(n.id, { old_text: "hello", new_text: "HELLO" });
	expect(s.records.get(n.id)!.body).toBe("HELLO world and more typing");
	expect(() => agent.update(n.id, { old_text: "nope", new_text: "x" })).toThrow(OpError);
});

test("delete asks what happens to what lies below; restore brings them back", () => {
	const p = agent.create({ title: "Website", type: "Projekt" });
	agent.create({ title: "Navbar", type: "Task", parent: "Website" });
	expect(() => agent.remove(p.id, undefined)).toThrow(/children/);
	expect(s.records.get(p.id)!.deleted).toBe(false);
	expect(agent.remove(p.id, "trash").below).toBe(1);
	expect(s.index().get(p.id)).toBeUndefined();
	expect(s.index().resolveTitle("Navbar")).toBeUndefined();
	expect(agent.restore("Website").back).toBe(1);
	expect(s.index().resolveTitle("Navbar")).toBeDefined();
});

test("types are never deleted or changed through the item tools; only update_type previews", () => {
	agent.create({ title: "Website", type: "Projekt", properties: { Status: "aktiv" } });
	const seq = s.log.seq;
	for (const ref of [SYS.project, SYS.task]) {
		expect(() => agent.remove(ref, undefined)).toThrow(/update_type with delete_preview/);
		expect(() => agent.remove(ref, "trash")).toThrow(/is a type/);
		expect(() => agent.update(ref, { title: "Gone", type: null })).toThrow(/update_type/);
		expect(() => agent.place(ref, { pin: true })).toThrow(/update_type/);
		expect(() => agent.suggest(ref, { note: "x" })).toThrow(/update_type/);
	}
	expect(s.log.seq).toBe(seq); // nothing written
	expect(s.index().types.size).toBe(3);
	expect(s.index().get(s.index().resolveTitle("Website")!)!.type).toBe(SYS.project);
	const preview = deletePreview(ops, "Projekt");
	expect(preview.entries).toBe(1);
	expect(s.index().types.has(SYS.project)).toBe(true);
	// the shared trash refuses a type as well; the app deletes types through deleteType
	expect(() => deleteItem(storeWriter(s, AG), s.index(), SYS.task)).toThrow(/type page/);
});

test("done date: set when the status enters done, kept between done options, cleared on reopen", () => {
	agent.create({ title: "Mapping", type: "Task" });
	const get = () => s.records.get(s.index().resolveTitle("Mapping")!)!;
	expect(get().doneAt).toBeUndefined();
	agent.update("Mapping", { properties: { Status: "Erledigt" } });
	const first = get().doneAt!;
	expect(first).toBeGreaterThan(Date.now() - 5000);
	agent.update("Mapping", { properties: { Status: "Verworfen" } });
	expect(get().doneAt).toBe(first);
	agent.update("Mapping", { properties: { Status: "In Bearbeitung" } });
	expect(get().doneAt).toBeUndefined();
	agent.setStatusGroup(["Mapping"], "done");
	expect(get().doneAt).toBeDefined();
	expect(found("erledigt>-7d")).toEqual(["Mapping"]);
	expect(found("done>-7d")).toEqual(["Mapping"]);
	expect(found("erledigt<-7d")).toEqual([]);
});

test("an update with a status change dates the done date with the update", () => {
	const p = agent.create({ title: "Website", type: "Projekt" });
	agent.addUpdate("Website", "Finished", "Erledigt", "test");
	const it = s.records.get(p.id)!;
	expect(it.doneAt).toBe(it.updates.at(-1)!.at);
});

test("tolerant input: plural type names, option synonyms and periods on create", () => {
	const p = agent.create({
		title: "Website",
		type: "Projekte",
		properties: { Status: "in Arbeit", Priorität: "high", Zeitraum: "1.11.2026/30.11.2026" },
	});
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
	const p = agent.create({ title: "Website", type: "Projekt" });
	agent.update(p.id, { properties: { Status: word } });
	expect(s.records.get(p.id)!.props.p_status).toBe(opt);
});

test.each([
	["10/30/2026", "2026-10-30"],
	["30.10.2026", "2026-10-30"],
	["2026-10-30T09:00", "2026-10-30T09:00"],
	["2026-10-30T09:00:00.000+02:00", "2026-10-30T09:00"],
	["30.10.2026 9:30", "2026-10-30T09:30"],
	["morgen", addDaysISO(1)],
	["tomorrow", addDaysISO(1)],
	["heute", todayISO()],
	["+3d", addDaysISO(3)],
	["in 2 Wochen", addDaysISO(14)],
])("tolerant input: due date %p is %p", (raw, want) => {
	const t = agent.create({ title: "Review", type: "tasks" });
	agent.update(t.id, { properties: { Fällig: raw } });
	expect(s.records.get(t.id)!.props.p_due).toBe(want);
});

test("tolerant input: weekdays; unclear input is rejected; status groups by word, all or nothing", () => {
	const t = agent.create({ title: "Review", type: "Task" });
	agent.update(t.id, { properties: { Fällig: "Freitag" } });
	const fri = new Date(`${String(s.records.get(t.id)!.props.p_due)}T12:00:00`);
	expect(fri.getDay()).toBe(5);
	// unclear input is rejected with an explanation, nothing guessed
	expect(() => agent.update(t.id, { properties: { Status: "blockiert" } })).toThrow(
		/not a status.*Waiting for/,
	);
	expect(() => agent.update(t.id, { properties: { Fällig: "31.02.2026" } })).toThrow(
		/needs a date like/,
	);
	expect(() => agent.update(t.id, { properties: { Fällig: "soon" } })).toThrow(/needs a date like/);
	expect(agent.setStatusGroup(["Review"], "erledigt")[0]!.props.p_status).toBe("st_done");
	expect(agent.setStatusGroup(["Review"], "Verworfen")[0]!.props.p_status).toBe("st_dropped");
	// all or nothing: one unknown item, nothing changes
	expect(() => agent.setStatusGroup(["Review", "Does not exist"], "offen")).toThrow(
		/Does not exist/,
	);
	expect(s.records.get(t.id)!.props.p_status).toBe("st_dropped");
});

test("queries understand status synonyms and dates in other notations", () => {
	agent.create({
		title: "Running",
		type: "Task",
		properties: { Status: "In Bearbeitung", Fällig: "heute" },
	});
	agent.create({ title: "New", type: "Task" });
	expect(found('typ:Tasks status:"in Arbeit"')).toEqual(["Running"]);
	expect(found("type:tasks status:in_progress")).toEqual(["Running"]);
	expect(found('typ:Task status:"nicht begonnen"')).toEqual(["New"]);
	expect(found(`fällig:${todayISO().split("-").reverse().join(".")}`)).toEqual(["Running"]);
	expect(found("fällig:heute")).toEqual(["Running"]);
	expect(found('status:"In Progress"')).toEqual(["Running"]);
});

test("the agent sees a type's list name", () => {
	agent.updateType("Karte", { plural: "Slips" });
	expect(typeOf("Karte").list).toBe("Slips");
});

test("a reading list: progress from two numbers of the entry, the page read of the pages", () => {
	agent.defineType({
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
	});
	const computed = (name: string) =>
		typeOf("Book").properties.find((p) => p.name === name)?.computed;
	expect(computed("Progress")).toBe("progress: Page of Pages");
	const b = agent.create({
		title: "Middlemarch",
		type: "Book",
		properties: { Reading: "Now", Pages: 300, Page: 120 },
	});
	// two changes of one property: the later one keeps the computation the first one set
	agent.updateType("Book", {
		change_properties: [
			{ property: "Progress", computed: "progress:Pages/Page" },
			{ property: "Progress", description: "How far I am" },
		],
	});
	expect(computed("Progress")).toBe("progress: Pages of Page");
	agent.updateType("Book", {
		change_properties: [{ property: "Progress", computed: "progress:Page/Pages" }],
	});
	// entries below with a status don't count for it
	agent.create({ title: "Chapter notes", type: "Task", parent: "Middlemarch" });
	expect(get(ops, b.id).progress).toBe("120/300");
	expect(props(b.id).Progress).toBe("120/300");
	expect(found("type:Book Progress>39")).toEqual(["Middlemarch"]);
	expect(found("type:Book Progress>40")).toEqual([]);
	// past the last page it is full; without the pages there is nothing to show
	agent.update(b.id, { properties: { Page: 350 } });
	expect(get(ops, b.id).progress).toBe("300/300");
	const c = agent.create({ title: "Unopened", type: "Book", properties: { Page: 10 } });
	expect(get(ops, c.id).progress).toBe("0/0");
	expect(() =>
		agent.updateType("Book", {
			change_properties: [{ property: "Progress", computed: "progress:Page/Title" }],
		}),
	).toThrow(/"Title" is no number property/);
	// a wrong name changes nothing, not even what comes before it in the same call
	expect(() =>
		agent.updateType("Book", {
			add_properties: [
				{ name: "Chapters", kind: "number" },
				{ name: "Read", kind: "computed", computed: "progress:Chapter/Chapters" },
			],
		}),
	).toThrow(/"Chapter" is no number property/);
	expect(get(ops, b.id).properties).not.toHaveProperty("Chapters");
	// a text turned into a number in the same call counts
	agent.updateType("Book", {
		add_properties: [{ name: "Chapter", kind: "text" }],
	});
	agent.updateType("Book", {
		add_properties: [
			{ name: "Chapters", kind: "number" },
			{ name: "Read", kind: "computed", computed: "progress:Current chapter/Chapters" },
		],
		// two changes of one property: both count
		change_properties: [
			{ property: "Chapter", name: "Current chapter" },
			{ property: "Chapter", kind: "number" },
		],
	});
	expect(computed("Read")).toBe("progress: Current chapter of Chapters");
});
