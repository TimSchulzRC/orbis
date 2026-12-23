import { describe, expect, jest, test } from "bun:test";
import { CATALOGS, fmtRecent } from "@orbis/core/i18n";
import { setAside, tomorrow } from "@orbis/core/inbox";
import {
	addParent,
	initItem,
	initSchema,
	META_TYPE,
	type PropDef,
	readItem,
	readSchema,
	removeParent,
	SETTINGS_ID,
	setMeta,
	setProp,
	setSchemaField,
	setSettings,
	type TypeSchema,
	touchOnTextEdit,
} from "@orbis/core/model";
import {
	inbox,
	isInInbox,
	laterItems,
	sidebarChildren,
	sidebarGroups,
	sidebarRoots,
	typeRows,
	unpinnedTypeRows,
} from "@orbis/core/placement";
import { parseQuery, printQuery, runQuery } from "@orbis/core/query";
import { resetInbox, restoreDefaultTypes, runSetup, SYS } from "@orbis/core/setup";
import { keyAt, keyBetween, keysFor } from "@orbis/core/sortkey";
import { dueBy, recentlyChanged, running } from "@orbis/core/today";
import { initialProps, kindPatch, optionIds, statusProp } from "@orbis/core/traits";
import * as Y from "yjs";
import { MemRepo } from "../support/helpers";

describe("sort keys", () => {
	test("between always sorts between", () => {
		const ks = keysFor(50);
		for (let i = 1; i < ks.length; i++) expect(ks[i - 1]! < ks[i]!).toBe(true);
		const a = "V";
		let b = "W";
		for (let i = 0; i < 30; i++) {
			const m = keyBetween(a, b);
			expect(a < m && m < b).toBe(true);
			b = m;
		}
		expect(keyBetween(null, "V") < "V").toBe(true);
	});

	test("a key at a place: between its neighbours, or fresh keys for all where two are the same", () => {
		expect(keyAt(["a", "c"], 1)).toEqual({ key: keyBetween("a", "c") });
		expect(keyAt(["a"], 0).key < "a").toBe(true);
		expect(keyAt(["a"], 1).key > "a").toBe(true);
		// entries placed below a parent without a key all get the same one
		const { key, all } = keyAt(["V", "V", "V"], 2);
		expect(all).toEqual(keysFor(4));
		expect(key).toBe(all?.[2] ?? "");
	});
});

describe("part of", () => {
	test("first parent is home; removing it promotes the oldest remaining one", () => {
		const m = new MemRepo();
		const a = m.add({ title: "A" });
		const b = m.add({ title: "B" });
		const c = m.add({ title: "C" });
		const x = m.add({ title: "X" });
		m.change(x, (d) => addParent(d, a, undefined, 1));
		m.change(x, (d) => addParent(d, b, undefined, 2));
		m.change(x, (d) => addParent(d, c, undefined, 3));
		expect(m.get(x)!.home).toBe(a);
		m.change(x, (d) => removeParent(d, a));
		expect(m.get(x)!.home).toBe(b);
		expect(m.index().home(x)).toBe(b);
	});

	test("descendants count once over several ways; relative paths", () => {
		const m = new MemRepo();
		const work = m.add({ title: "Work" });
		const relaunch = m.add({ title: "Relaunch", parents: [work] });
		const fr = m.add({ title: "France", parents: [relaunch] });
		const clients = m.add({ title: "Clients", parents: [work] });
		const nord = m.add({ title: "Nordlicht", parents: [clients] });
		const nordFr = m.add({ title: "Nordlicht · France", parents: [fr, nord] });
		const task = m.add({ title: "Pick colours", parents: [nordFr] });
		const ix = m.index();
		expect(ix.descendants(work).size).toBe(6);
		expect([...ix.descendants(work)].filter((x) => x === task).length).toBe(1);
		expect(ix.relPath(relaunch, task)!.map((id) => ix.get(id)!.title)).toEqual([
			"France",
			"Nordlicht · France",
		]);
		expect(ix.relPath(nord, task)!.map((id) => ix.get(id)!.title)).toEqual(["Nordlicht · France"]);
		expect(ix.relPath(fr, nordFr)).toEqual([]);
		expect(ix.relPath(clients, relaunch)).toBeUndefined();
		expect(ix.homePath(task).map((id) => ix.get(id)!.title)).toEqual([
			"Work",
			"Relaunch",
			"France",
			"Nordlicht · France",
		]);
		expect(ix.wouldCycle(work, task)).toBe(true);
	});

	test("offline cycles resolve deterministically: the edge added last does not count", () => {
		const a = new Y.Doc({ guid: "a" });
		const b = new Y.Doc({ guid: "b" });
		a.transact(() => initItem(a, { title: "A" }));
		b.transact(() => initItem(b, { title: "B" }));
		// laptop: A under B (t=10); phone: B under A (t=20)
		a.transact(() => addParent(a, "b", undefined, 10));
		b.transact(() => addParent(b, "a", undefined, 20));
		const m = new MemRepo();
		m.docs.set("a", a);
		m.docs.set("b", b);
		const ix = m.index();
		expect(ix.parentsOf("a")).toEqual(["b"]);
		expect(ix.parentsOf("b")).toEqual([]);
		expect(ix.cycleEdgesOf("b")).toEqual(["a"]);
	});
});

describe("inbox and sidebar", () => {
	test("inbox = no type and no parent; refs, links and tags do not count", () => {
		const m = new MemRepo();
		runSetup(m.writer, "de");
		const p = m.add({ title: "Nordlicht · France", type: SYS.project });
		const loose = m.add({
			title: "Idea",
			body: "see [[Nordlicht · France]]",
			tags: ["idea"],
			refs: [p],
		});
		const note = m.add({ title: "Note", parents: [p] });
		const card = m.add({ title: "Card", type: SYS.card });
		const ix = m.index();
		expect(isInInbox(ix.get(loose)!, ix)).toBe(true);
		expect(isInInbox(ix.get(note)!, ix)).toBe(false);
		expect(isInInbox(ix.get(card)!, ix)).toBe(false);
		expect(isInInbox(ix.get(p)!, ix)).toBe(false);
		// losing the last parent puts a note back into the inbox, also if the parent is deleted
		m.change(p, (d) => setMeta(d, { deleted: true }));
		const ix2 = m.index();
		expect(isInInbox(ix2.get(note)!, ix2)).toBe(true);
	});

	test("files are in the inbox only without parent and without use", () => {
		const m = new MemRepo();
		const f = m.add({ kind: "file", title: "invoice.pdf" });
		m.change(f, (d) => d.getMap("file").set("name", "invoice.pdf"));
		const img = m.add({ kind: "file", title: "sketch.png" });
		m.change(img, (d) => d.getMap("file").set("name", "sketch.png"));
		m.add({ title: "Note", body: "![[sketch.png]]" });
		const ix = m.index();
		expect(isInInbox(ix.get(f)!, ix)).toBe(true);
		expect(isInInbox(ix.get(img)!, ix)).toBe(false);
		expect(ix.usedIn(img).length).toBe(1);
	});

	test("pinned items form the top of the sidebar", () => {
		const m = new MemRepo();
		runSetup(m.writer, "de");
		const work = m.add({ title: "Work", pinned: "V" });
		const business = m.add({ title: "Business", pinned: "W" }); // empty, pinned: a place, not in the inbox
		const clients = m.add({ title: "Clients", parents: [work] });
		const open = m.add({
			title: "Open",
			type: SYS.project,
			parents: [work],
			props: { p_status: "st_active" },
		});
		const done = m.add({
			title: "Done",
			type: SYS.project,
			parents: [work],
			props: { p_status: "st_done" },
		});
		const card = m.add({ title: "Loose card", type: SYS.card, parents: [work] });
		const taxes = m.add({
			title: "Tax return 2025",
			type: SYS.project,
			parents: [clients],
			pinned: "X",
		});
		const ix = m.index();
		// among them the two types the setup pins, projects first
		expect(
			sidebarRoots(ix)
				.map((i) => i.id)
				.filter((id) => id.startsWith("sys:")),
		).toEqual([SYS.project, SYS.task]);
		expect(
			sidebarRoots(ix)
				.filter((i) => !i.id.startsWith("sys:"))
				.map((i) => i.title),
		).toEqual(["Work", "Business", "Tax return 2025"]);
		expect(isInInbox(ix.get(business)!, ix)).toBe(false);
		// all children, whatever the type; done ones not, except the open page; pinned items also below their parent
		expect(
			sidebarChildren(work, ix)
				.map((i) => i.id)
				.sort(),
		).toEqual([clients, open, card].sort());
		expect(sidebarChildren(work, ix, [work, done]).map((i) => i.id)).toContain(done);
		expect(sidebarChildren(clients, ix).map((i) => i.id)).toEqual([taxes]);
		// a type's page can be pinned too: it joins the top level, in its own order (German setup, so "Projekt")
		m.change(SYS.project, (d) => setMeta(d, { pinned: "z" }));
		expect(
			sidebarRoots(m.index())
				.map((i) => i.title)
				.at(-1),
		).toBe("Projekt");
	});

	test("below a place the sidebar groups the entries notes first, then the types in the order of Types", () => {
		const m = new MemRepo();
		runSetup(m.writer, "de");
		const work = m.add({ title: "Work", pinned: "V" });
		// made in a muddle, as an agent files them
		m.add({ kind: "file", title: "Offer.pdf", parents: [work] });
		m.add({ title: "Status", parents: [work] });
		m.add({ title: "Ask", type: SYS.task, parents: [work] });
		m.add({ title: "Rollout", type: SYS.project, parents: [work] });
		const task2 = m.add({ title: "Test", type: SYS.task, parents: [work] });
		const shape = () =>
			sidebarGroups(work, m.index()).map((g) => [g.key, g.items.map((i) => i.title).join(",")]);
		// the setup's order: projects, tasks, cards; files were never placed, so they come after the types
		expect(typeRows(m.index())).toEqual([SYS.project, SYS.task, SYS.card, "files"]);
		expect(shape()).toEqual([
			["notes", "Status"],
			[SYS.project, "Rollout"],
			[SYS.task, "Ask,Test"],
			["files", "Offer.pdf"],
		]);
		// the pinned types first, as they stand among the pinned; "Files" can be pinned too
		expect(unpinnedTypeRows(m.index())).toEqual([SYS.card, "files"]);
		m.change(SETTINGS_ID, (d) => setSettings(d, { filesPinned: "A" }));
		expect(sidebarRoots(m.index())[0]?.id).toBe("files");
		expect(shape().map((g) => g[0])).toEqual(["notes", "files", SYS.project, SYS.task]);
		expect(unpinnedTypeRows(m.index())).toEqual([SYS.card]);
		m.change(SETTINGS_ID, (d) => setSettings(d, { filesPinned: null }));
		for (const id of [SYS.project, SYS.task]) m.change(id, (d) => setMeta(d, { pinned: null }));
		// none pinned, dragged under "Types": files first, tasks before projects
		m.change(SETTINGS_ID, (d) => setSettings(d, { filesPos: "A" }));
		m.change(SYS.task, (d) => setSchemaField(d, "pos", "B"));
		expect(shape().map((g) => g[0])).toEqual(["notes", "files", SYS.task, SYS.project]);
		// tasks hidden; the open page (and the way to it) stays
		m.change(SYS.task, (d) => setSchemaField(d, "tree", "hide"));
		expect(shape()).toEqual([
			["notes", "Status"],
			["files", "Offer.pdf"],
			[SYS.project, "Rollout"],
		]);
		expect(
			sidebarGroups(work, m.index(), [work, task2]).map((g) => [g.key, g.items.length]),
		).toEqual([
			["notes", 1],
			["files", 1],
			[SYS.task, 1],
			[SYS.project, 1],
		]);
		// the setting lives on the type: renamed, it stays; deleted, its entries are notes without a type
		m.change(SYS.task, (d) => setSchemaField(d, "name", "To-do"));
		expect(shape().map((g) => g[0])).not.toContain(SYS.task);
		m.change(SYS.task, (d) => setMeta(d, { deleted: true }));
		const notes = sidebarGroups(work, m.index())[0]!;
		expect([notes.key, notes.items.map((i) => i.title).sort()]).toEqual([
			"notes",
			["Ask", "Status", "Test"],
		]);
	});

	test("a keyword with notes below, not pinned, stays in the inbox as a bundle; pinning places it", () => {
		const m = new MemRepo();
		runSetup(m.writer, "de");
		const kw = m.add({ title: "Blog-Relaunch" });
		m.add({ title: "Note 1", parents: [kw] });
		let ix = m.index();
		expect(isInInbox(ix.get(kw)!, ix)).toBe(true);
		m.change(kw, (d) => setMeta(d, { pinned: "V" }));
		ix = m.index();
		expect(isInInbox(ix.get(kw)!, ix)).toBe(false);
		expect(runQuery(parseQuery("angeheftet", ix).def, { ix }).items.map((i) => i.title)).toEqual([
			"Blog-Relaunch",
		]);
		expect(printQuery(parseQuery("pinned -inbox", ix).def, "de", ix)).toBe("angeheftet -eingang");
	});
});

describe("the inbox", () => {
	test("follows its stored rule; changing it changes membership everywhere", () => {
		const m = new MemRepo();
		runSetup(m.writer, "de");
		const lone = m.add({ title: "Task without project", type: SYS.task });
		const idea = m.add({ title: "Idea" });
		let ix = m.index();
		expect(inbox(ix).map((i) => i.id)).toEqual([idea]);
		// "| typ:Task ohne:eltern" – tasks without a project land in the inbox too
		const { def } = parseQuery(
			"ohne:typ ohne:eltern | datei ohne:eltern ohne:verwendung | typ:Task ohne:eltern",
			ix,
		);
		m.change(SETTINGS_ID, (d) => setSettings(d, { inbox: def.where! }));
		ix = m.index();
		expect(isInInbox(ix.get(lone)!, ix)).toBe(true);
		expect(runQuery(parseQuery("eingang", ix).def, { ix }).items.length).toBe(2);
		resetInbox(m.writer);
		ix = m.index();
		expect(isInInbox(ix.get(lone)!, ix)).toBe(false);
	});

	test("a rule that names the inbox itself does not loop", () => {
		const m = new MemRepo();
		runSetup(m.writer, "en");
		m.add({ title: "Book", tags: ["book"] });
		m.change(SETTINGS_ID, (d) =>
			setSettings(d, { inbox: { or: [{ tag: "book" }, { inbox: true }] } }),
		);
		const ix = m.index();
		expect(runQuery(parseQuery("inbox", ix).def, { ix }).items.map((i) => i.title)).toEqual([
			"Book",
		]);
	});
});

describe("set aside", () => {
	test("pinned leaves the inbox, later until its time – whatever the rule says", () => {
		const m = new MemRepo();
		runSetup(m.writer, "de");
		const pinned = m.add({ title: "Thought" });
		const later = m.add({ title: "Tomorrow" });
		const back = m.add({ title: "Back again" });
		m.change(pinned, (d) => setMeta(d, { pinned: "a0" }));
		m.change(later, (d) => setMeta(d, { later: Date.now() + 60_000 }));
		m.change(back, (d) => setMeta(d, { later: Date.now() - 1 }));
		// a rule that would take them all: set aside still wins
		m.change(SETTINGS_ID, (d) => setSettings(d, { inbox: { or: [{ without: "type" }] } }));
		const ix = m.index();
		expect(
			inbox(ix)
				.map((i) => i.title)
				.sort(),
		).toEqual(["Back again"]);
		expect(
			runQuery(parseQuery("eingang", ix).def, { ix })
				.items.map((i) => i.title)
				.sort(),
		).toEqual(["Back again"]);
		expect(setAside(ix.get(later)!, Date.now() + 120_000)).toBe(false);
		// the "later" list in the panel: what the rule takes and waits, not the pinned one
		expect(laterItems(ix).map((i) => i.title)).toEqual(["Tomorrow"]);
		// unpinned: back in the inbox
		m.change(pinned, (d) => setMeta(d, { pinned: null }));
		expect(isInInbox(m.index().get(pinned)!, m.index())).toBe(true);
	});

	test("tomorrow is the next local midnight", () => {
		const at = new Date(2026, 9, 29, 23, 40);
		expect(tomorrow(at)).toBe(new Date(2026, 9, 30).getTime());
	});
});

describe("today", () => {
	test("due by today, active projects with their last change, changed last without the inbox", () => {
		const m = new MemRepo();
		runSetup(m.writer, "de");
		const relaunch = m.add({
			title: "Relaunch",
			type: SYS.project,
			props: { p_status: "st_active" },
			updated: 100,
		});
		const closed = m.add({ title: "Closed", type: SYS.project, props: { p_status: "st_done" } });
		m.add({
			title: "Sub-project",
			type: SYS.project,
			props: { p_status: "st_active" },
			parents: [relaunch],
		});
		m.add({
			title: "Overdue",
			type: SYS.task,
			props: { p_due: "2026-10-27" },
			parents: [relaunch],
			updated: 500,
		});
		m.add({ title: "Today", type: SYS.task, props: { p_due: "2026-10-29" } });
		m.add({ title: "Done", type: SYS.task, props: { p_due: "2026-10-28", p_status: "st_done" } });
		m.add({ title: "Tomorrow", type: SYS.task, props: { p_due: "2026-10-30" } });
		m.add({
			title: "In the closed one",
			type: SYS.task,
			props: { p_due: "2026-10-01" },
			parents: [closed],
		});
		m.add({ title: "Loose idea", updated: 900 });
		const ix = m.index();
		expect(dueBy(ix, "2026-10-29").map((x) => x.item.title)).toEqual(["Overdue", "Today"]);
		const active = running(ix);
		expect(active.map((x) => x.item.title)).toEqual(["Relaunch"]);
		expect(active[0]!.touched).toBeGreaterThanOrEqual(500);
		expect(recentlyChanged(ix, 50).some((i) => i.title === "Loose idea")).toBe(false);
	});
});

describe("zero types", () => {
	test("the model works without any type", () => {
		const m = new MemRepo();
		const a = m.add({ title: "A" });
		const b = m.add({ title: "B", parents: [a], body: "[[A]]" });
		const ix = m.index();
		expect(inbox(ix).map((i) => i.id)).toEqual([a]);
		expect(ix.backlinks(a).map((x) => x.from)).toEqual([b]);
		expect(sidebarRoots(ix)).toEqual([]);
		expect(ix.progress(a)).toEqual({ done: 0, total: 0 });
	});

	test("default types can be deleted and restored", () => {
		const m = new MemRepo();
		runSetup(m.writer, "en");
		expect(m.get(SYS.task)!.schema!.name).toBe("Task");
		expect(m.get(SYS.card)!.schema!.name).toBe("Card");
		expect(m.index().types.size).toBe(3); // Card, Project, Task
		m.change(SYS.task, (d) => setMeta(d, { deleted: true }));
		expect(m.index().types.has(SYS.task)).toBe(false);
		expect(restoreDefaultTypes(m.writer, "en")).toEqual([SYS.task]);
		expect(m.index().types.has(SYS.task)).toBe(true);
	});
});

describe("progress", () => {
	test("counts done descendants with a status, filter optional and survives type deletion", () => {
		const m = new MemRepo();
		runSetup(m.writer, "de");
		const p = m.add({ title: "Relaunch", type: SYS.project, props: { p_status: "st_active" } });
		const sub = m.add({
			title: "France",
			type: SYS.project,
			parents: [p],
			props: { p_status: "st_active" },
		});
		m.add({ title: "T1", type: SYS.task, parents: [sub], props: { p_status: "st_done" } });
		const t2 = m.add({
			title: "T2",
			type: SYS.task,
			parents: [sub],
			props: { p_status: "st_todo" },
		});
		m.add({ title: "Subtask", type: SYS.task, parents: [t2], props: { p_status: "st_done" } });
		m.add({ title: "Note", parents: [p] });
		let ix = m.index();
		expect(ix.progressOf(ix.get(p)!)).toEqual({ done: 2, total: 3 });
		expect(ix.progress(p)).toEqual({ done: 2, total: 4 }); // without filter the sub-project counts too
		expect(ix.progressOf(ix.get(t2)!)).toEqual({ done: 1, total: 1 });
		m.change(SYS.task, (d) => setMeta(d, { deleted: true }));
		ix = m.index();
		// filter on a deleted type is ignored; tasks have no status any more (type gone), the sub-project still has one
		expect(ix.progressOf(ix.get(p)!)).toEqual({ done: 0, total: 1 });
	});
});

describe("i18n", () => {
	test("every key exists in every catalog", () => {
		const keys = new Set(Object.values(CATALOGS).flatMap((c) => Object.keys(c)));
		for (const [lang, cat] of Object.entries(CATALOGS)) {
			const missing = [...keys].filter((k) => !(k in cat));
			expect({ lang, missing }).toEqual({ lang, missing: [] });
		}
	});

	test("fmtRecent is relative up to yesterday, then gives way to a date", () => {
		const at = (d: number, h: number, m = 0) => new Date(2026, 10, d, h, m).getTime();
		const now = at(25, 10);
		expect(fmtRecent("de", at(25, 9), now)).toBe("vor 1 Stunde");
		expect(fmtRecent("de", at(24, 20), now)).toBe("vor 14 Stunden");
		// more than a day ago, still yesterday: not "vorgestern"
		expect(fmtRecent("de", at(24, 1), now)).toBe("gestern");
		expect(fmtRecent("en", at(24, 1), now)).toBe("yesterday");
		expect(fmtRecent("de", at(23, 23), now)).toBeUndefined();
		// shortly after midnight: two days back is a date, though only 25 hours ago
		expect(fmtRecent("de", at(23, 23), at(25, 0, 30))).toBeUndefined();
	});
});

test("readItem ignores uninitialised documents", () => {
	const d = new Y.Doc();
	expect(readItem("x", d)).toBeNull();
	d.getMap("meta").set("type", "x"); // no kind: not an Orbis document
	expect(readItem("x", d)).toBeNull();
	d.transact(() => initItem(d, { title: "x", type: META_TYPE }));
	expect(readItem("x", d)!.schema).toBeDefined();
	d.transact(() => setProp(d, "p", ""));
	expect(readItem("x", d)!.props).toEqual({});
});

test("typing moves the change time: local text edits touch meta.updated, edits from elsewhere don't", () => {
	jest.useFakeTimers();
	try {
		const doc = new Y.Doc();
		initItem(doc, { title: "Note", body: "Old", created: 1000, updated: 1000 });
		let now = 50_000;
		const stop = touchOnTextEdit(doc, 3000, () => now);
		const updated = () => doc.getMap<unknown>("meta").get("updated");
		doc.getText("body").insert(3, " and new"); // typed here
		jest.advanceTimersByTime(0);
		expect(updated()).toBe(50_000);
		// a burst: the next stamp waits for the window, then the last edit counts
		now = 51_000;
		doc.getText("body").insert(0, "x");
		jest.advanceTimersByTime(1999);
		expect(updated()).toBe(50_000);
		now = 53_000;
		jest.advanceTimersByTime(1);
		expect(updated()).toBe(53_000);
		// an edit that arrives from another device brings its own time
		const other = new Y.Doc();
		Y.applyUpdate(other, Y.encodeStateAsUpdate(doc));
		other.getText("body").insert(0, "y");
		now = 90_000;
		Y.applyUpdate(doc, Y.encodeStateAsUpdate(other, Y.encodeStateVector(doc)));
		jest.advanceTimersByTime(3000);
		expect(updated()).toBe(53_000);
		stop();
	} finally {
		jest.useRealTimers();
	}
});

describe("selects", () => {
	test("a type has one status: a second one (added at once on another device) reads as a select; the status is never empty", () => {
		const d = new Y.Doc();
		initSchema(d, {
			name: "Two",
			icon: "box",
			color: "gray",
			description: "",
			capabilities: {},
			properties: [
				{
					id: "p_st",
					name: "Status",
					kind: "status",
					options: [
						{ id: "a", name: "Open", group: "todo" },
						{ id: "b", name: "Done", group: "done" },
					],
				},
				{
					id: "p_two",
					name: "Second status",
					kind: "status",
					options: [{ id: "c", name: "C", group: "todo" }],
				},
			],
		});
		const s = readSchema(d);
		expect(s.properties.map((p) => [p.id, p.kind, p.default])).toEqual([
			["p_st", "status", "a"],
			["p_two", "select", undefined],
		]);
		expect(statusProp(s)?.id).toBe("p_st");
		expect(initialProps(s)).toEqual({ p_st: "a" });
	});

	test("a select with a default fills new items; the status always starts filled", () => {
		const s = {
			name: "T",
			icon: "box",
			color: "gray",
			description: "",
			capabilities: {},
			removedProperties: [],
			properties: [
				{
					id: "p_st",
					name: "Status",
					kind: "status",
					options: [{ id: "a", name: "Open", group: "todo" }],
				},
				{
					id: "p_pr",
					name: "Prio",
					kind: "select",
					default: "m",
					options: [
						{ id: "h", name: "High" },
						{ id: "m", name: "Medium" },
					],
				},
				{ id: "p_x", name: "Empty", kind: "select", options: [{ id: "q", name: "Q" }] },
				{
					id: "p_many",
					name: "Many",
					kind: "select",
					multiple: true,
					default: "z",
					options: [{ id: "z", name: "Z" }],
					sort: "D",
				},
			],
		} as TypeSchema;
		expect(initialProps(s)).toEqual({ p_st: "a", p_pr: "m" });
		expect(optionIds("a")).toEqual(["a"]);
		expect(optionIds(["a", "b"])).toEqual(["a", "b"]);
		expect(optionIds(undefined)).toEqual([]);
	});

	test("changing a property's kind into and out of the status", () => {
		const sel: PropDef = {
			id: "p",
			name: "Phase",
			kind: "select",
			sort: "V",
			options: [
				{ id: "a", name: "Idea" },
				{ id: "b", name: "Done" },
			],
		};
		const toStatus = kindPatch(sel, "status");
		expect(toStatus).toEqual({
			kind: "status",
			multiple: null,
			options: [
				{ id: "a", name: "Idea", group: "todo" },
				{ id: "b", name: "Done", group: "todo" },
			],
			default: "a",
		});
		expect(
			kindPatch({ options: [] }, "status", [{ id: "f", name: "Open", group: "todo" }]).options,
		).toEqual([{ id: "f", name: "Open", group: "todo" }]);
		expect(kindPatch({ options: toStatus.options! }, "select").options).toEqual(sel.options);
	});
});

describe("link targets", () => {
	test("a link is written by title only when the title leads to that entry alone", () => {
		const m = new MemRepo();
		const work = m.add({ title: "Work" });
		const home = m.add({ title: "Private" });
		const a = m.add({ title: "Notes", parents: [work] });
		const b = m.add({ title: "notes ", parents: [home] });
		const single = m.add({ title: "Single" });
		const odd = m.add({ title: "C# tips" });
		const ix = m.index();
		expect(ix.linkTarget(ix.get(single)!)).toBe("Single");
		expect(ix.linkTarget(ix.get(a)!), "two entries with one title: by id").toBe(a);
		expect(ix.linkTarget(ix.get(b)!)).toBe(b);
		expect(ix.linkTarget(ix.get(odd)!), "a # can't be in a link by name").toBe(odd);
		for (const id of [a, b]) expect(ix.resolveTitle(ix.linkTarget(ix.get(id)!))).toBe(id);
	});
});
