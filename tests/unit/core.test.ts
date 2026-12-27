import { describe, expect, jest, test } from "bun:test";
import { fmtRecent, fmtTime } from "@orbis/core/i18n";
import { setAside, tomorrow } from "@orbis/core/inbox";
import {
	initItem,
	META_TYPE,
	type PropDef,
	readItem,
	replaceBody,
	SETTINGS_ID,
	setMeta,
	setPlace,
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
} from "@orbis/core/placement";
import { parseQuery, printQuery } from "@orbis/core/query-text";
import { restoreDefaultTypes, SYS } from "@orbis/core/setup";
import { keyAt, keyBetween, keysFor } from "@orbis/core/sortkey";
import { dueBy, recentlyChanged, running } from "@orbis/core/today";
import { initialProps, kindPatch, optionIds, statusProp } from "@orbis/core/traits";
import * as Y from "yjs";
import { find, fork, MemRepo, setupRepo, sync } from "../support/helpers";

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
	test("one parent at a time; moved on two devices at once, the newer move counts on both", () => {
		const laptop = new MemRepo();
		const a = laptop.add({ title: "A" });
		const b = laptop.add({ title: "B" });
		const c = laptop.add({ title: "C" });
		const x = laptop.add({ title: "X", parent: a });
		laptop.change(x, (d) => setPlace(d, b));
		expect(laptop.index().parentOf(x)).toBe(b);
		expect(laptop.index().childrenOf(a)).toEqual([]);

		const phone = fork(laptop);
		laptop.change(x, (d) => setPlace(d, c, undefined, Date.now() + 2000));
		phone.change(x, (d) => setPlace(d, a, undefined, Date.now() + 1000));
		sync(laptop, phone);
		for (const m of [laptop, phone]) {
			expect(m.index().parentOf(x)).toBe(c);
			expect(m.index().childrenOf(a)).toEqual([]);
		}
		// the next move leaves nothing of the older one behind
		laptop.change(x, (d) => setPlace(d, null));
		expect(laptop.get(x)!.place).toBeUndefined();
	});

	test("an entry that had several places keeps its home, until it is moved", () => {
		const m = new MemRepo();
		const home = m.add({ title: "Home" });
		const other = m.add({ title: "Other" });
		const x = m.add({ title: "X", parent: home });
		m.change(x, (d) => {
			d.getMap("parents").set(other, { sort: "a", at: Date.now() + 1000 });
			d.getMap("meta").set("home", home);
		});
		expect(m.index().parentOf(x)).toBe(home);
		expect(m.index().childrenOf(other)).toEqual([]);
		m.change(x, (d) => setPlace(d, other));
		expect(m.index().parentOf(x)).toBe(other);
	});

	test("descendants at any depth; relative paths", () => {
		const m = new MemRepo();
		const work = m.add({ title: "Work" });
		const relaunch = m.add({ title: "Relaunch", parent: work });
		const fr = m.add({ title: "France", parent: relaunch });
		const clients = m.add({ title: "Clients", parent: work });
		const nord = m.add({ title: "Nordlicht", parent: clients });
		const nordFr = m.add({ title: "Nordlicht · France", parent: fr });
		const task = m.add({ title: "Pick colours", parent: nordFr });
		const ix = m.index();
		expect(ix.descendants(work).size).toBe(6);
		expect(ix.relPath(relaunch, task)!.map((id) => ix.get(id)!.title)).toEqual([
			"France",
			"Nordlicht · France",
		]);
		expect(ix.relPath(nord, task)).toBeUndefined();
		expect(ix.relPath(fr, nordFr)).toEqual([]);
		expect(ix.relPath(clients, relaunch)).toBeUndefined();
		expect(ix.ancestors(task).map((id) => ix.get(id)!.title)).toEqual([
			"Work",
			"Relaunch",
			"France",
			"Nordlicht · France",
		]);
		expect(ix.wouldCycle(work, task)).toBe(true);
	});

	test("offline cycles resolve deterministically: the move made last does not count", () => {
		const a = new Y.Doc({ guid: "a" });
		const b = new Y.Doc({ guid: "b" });
		a.transact(() => initItem(a, { title: "A" }));
		b.transact(() => initItem(b, { title: "B" }));
		// laptop: A under B (t=10); phone: B under A (t=20)
		a.transact(() => setPlace(a, "b", undefined, 10));
		b.transact(() => setPlace(b, "a", undefined, 20));
		const m = new MemRepo();
		m.docs.set("a", a);
		m.docs.set("b", b);
		const ix = m.index();
		expect(ix.parentOf("a")).toBe("b");
		expect(ix.parentOf("b")).toBeUndefined();
		expect(ix.cycleParentOf("b")).toBe("a");
	});
});

describe("inbox and sidebar", () => {
	test("inbox = no type and no parent; refs, links and tags do not count", () => {
		const m = setupRepo();
		const p = m.add({ title: "Nordlicht · France", type: SYS.project });
		const loose = m.add({
			title: "Idea",
			body: "see [[Nordlicht · France]]",
			tags: ["idea"],
			refs: [p],
		});
		const note = m.add({ title: "Note", parent: p });
		const task = m.add({ title: "Task", type: SYS.task });
		const ix = m.index();
		expect(isInInbox(ix.get(loose)!, ix)).toBe(true);
		expect(isInInbox(ix.get(note)!, ix)).toBe(false);
		expect(isInInbox(ix.get(task)!, ix)).toBe(false);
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
		const m = setupRepo();
		const work = m.add({ title: "Work", pinned: "V" });
		const business = m.add({ title: "Business", pinned: "W" }); // empty, pinned: a place, not in the inbox
		const clients = m.add({ title: "Clients", parent: work });
		const open = m.add({
			title: "Open",
			type: SYS.project,
			parent: work,
			props: { p_status: "st_active" },
		});
		const done = m.add({
			title: "Done",
			type: SYS.project,
			parent: work,
			props: { p_status: "st_done" },
		});
		const task = m.add({ title: "Task", type: SYS.task, parent: work });
		const taxes = m.add({
			title: "Tax return 2025",
			type: SYS.project,
			parent: clients,
			pinned: "X",
		});
		const ix = m.index();
		expect(sidebarRoots(ix).map((i) => i.title)).toEqual(["Work", "Business", "Tax return 2025"]);
		expect(isInInbox(ix.get(business)!, ix)).toBe(false);
		// all children, whatever the type; done ones not, except the open page; pinned items also below their parent
		expect(
			sidebarChildren(work, ix)
				.map((i) => i.id)
				.sort(),
		).toEqual([clients, open, task].sort());
		expect(sidebarChildren(work, ix, [work, done]).map((i) => i.id)).toContain(done);
		expect(sidebarChildren(clients, ix).map((i) => i.id)).toEqual([taxes]);
	});

	test("below a place the sidebar groups the entries in the order of Types, the notes first until dragged elsewhere", () => {
		const m = setupRepo();
		const work = m.add({ title: "Work", pinned: "V" });
		// made in a muddle, as an agent files them
		m.add({ kind: "file", title: "Offer.pdf", parent: work });
		m.add({ title: "Status", parent: work });
		m.add({ title: "Ask", type: SYS.task, parent: work });
		m.add({ title: "Rollout", type: SYS.project, parent: work });
		const task2 = m.add({ title: "Test", type: SYS.task, parent: work });
		const shape = () =>
			sidebarGroups(work, m.index()).map((g) => [g.key, g.items.map((i) => i.title).join(",")]);
		// the setup's order: projects, tasks; never placed, the notes come first and the files last
		expect(typeRows(m.index())).toEqual(["notes", SYS.project, SYS.task, "files"]);
		expect(shape()).toEqual([
			["notes", "Status"],
			[SYS.project, "Rollout"],
			[SYS.task, "Ask,Test"],
			["files", "Offer.pdf"],
		]);
		// dragged under "Types": files first, then the notes, tasks before projects
		m.change(SETTINGS_ID, (d) => setSettings(d, { filesPos: "A", notesPos: "AV" }));
		m.change(SYS.task, (d) => setSchemaField(d, "pos", "B"));
		expect(shape().map((g) => g[0])).toEqual(["files", "notes", SYS.task, SYS.project]);
		// tasks hidden; the open page (and the way to it) stays
		m.change(SYS.task, (d) => setSchemaField(d, "tree", "hide"));
		expect(shape()).toEqual([
			["files", "Offer.pdf"],
			["notes", "Status"],
			[SYS.project, "Rollout"],
		]);
		expect(
			sidebarGroups(work, m.index(), [work, task2]).map((g) => [g.key, g.items.length]),
		).toEqual([
			["files", 1],
			["notes", 1],
			[SYS.task, 1],
			[SYS.project, 1],
		]);
		// the setting lives on the type: renamed, it stays; deleted, its entries are notes without a type
		m.change(SYS.task, (d) => setSchemaField(d, "name", "To-do"));
		expect(shape().map((g) => g[0])).not.toContain(SYS.task);
		m.change(SYS.task, (d) => setMeta(d, { deleted: true }));
		const notes = sidebarGroups(work, m.index())[1]!;
		expect([notes.key, notes.items.map((i) => i.title).sort()]).toEqual([
			"notes",
			["Ask", "Status", "Test"],
		]);
	});

	test("a keyword with notes below, not pinned, stays in the inbox as a bundle; pinning places it", () => {
		const m = setupRepo();
		const kw = m.add({ title: "Blog-Relaunch" });
		m.add({ title: "Note 1", parent: kw });
		let ix = m.index();
		expect(isInInbox(ix.get(kw)!, ix)).toBe(true);
		m.change(kw, (d) => setMeta(d, { pinned: "V" }));
		ix = m.index();
		expect(isInInbox(ix.get(kw)!, ix)).toBe(false);
		expect(find(ix, "angeheftet")).toEqual(["Blog-Relaunch"]);
		expect(printQuery(parseQuery("pinned -inbox", ix).def, "de", ix)).toBe("angeheftet -eingang");
	});
});

describe("set aside", () => {
	test("pinned leaves the inbox, later until its time", () => {
		const m = setupRepo();
		const pinned = m.add({ title: "Thought" });
		const later = m.add({ title: "Tomorrow" });
		const back = m.add({ title: "Back again" });
		m.change(pinned, (d) => setMeta(d, { pinned: "a0" }));
		m.change(later, (d) => setMeta(d, { later: Date.now() + 60_000 }));
		m.change(back, (d) => setMeta(d, { later: Date.now() - 1 }));
		const ix = m.index();
		expect(inbox(ix).map((i) => i.title)).toEqual(["Back again"]);
		expect(find(ix, "eingang")).toEqual(["Back again"]);
		expect(setAside(ix.get(later)!, undefined, Date.now() + 120_000)).toBe(false);
		// the "later" list in the panel: what waits, not the pinned one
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
		const m = setupRepo();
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
			parent: relaunch,
		});
		m.add({
			title: "Overdue",
			type: SYS.task,
			props: { p_due: "2026-10-27" },
			parent: relaunch,
			updated: 500,
		});
		m.add({ title: "Today", type: SYS.task, props: { p_due: "2026-10-29" } });
		m.add({ title: "Done", type: SYS.task, props: { p_due: "2026-10-28", p_status: "st_done" } });
		m.add({ title: "Tomorrow", type: SYS.task, props: { p_due: "2026-10-30" } });
		m.add({
			title: "In the closed one",
			type: SYS.task,
			props: { p_due: "2026-10-01" },
			parent: closed,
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
		const b = m.add({ title: "B", parent: a, body: "[[A]]" });
		const ix = m.index();
		expect(inbox(ix).map((i) => i.id)).toEqual([a]);
		expect(ix.backlinks(a).map((x) => x.from)).toEqual([b]);
		expect(sidebarRoots(ix)).toEqual([]);
		expect(ix.progress(a)).toEqual({ done: 0, total: 0 });
	});

	test("default types can be deleted and restored", () => {
		const m = setupRepo("en");
		expect(m.get(SYS.task)!.schema!.name).toBe("Task");
		expect(m.index().types.size).toBe(2); // Project, Task
		m.change(SYS.task, (d) => setMeta(d, { deleted: true }));
		expect(m.index().types.has(SYS.task)).toBe(false);
		expect(restoreDefaultTypes(m.writer, "en")).toEqual([SYS.task]);
		expect(m.index().types.has(SYS.task)).toBe(true);
	});
});

describe("progress", () => {
	test("counts done descendants with a status, filter optional and survives type deletion", () => {
		const m = setupRepo();
		const p = m.add({ title: "Relaunch", type: SYS.project, props: { p_status: "st_active" } });
		const sub = m.add({
			title: "France",
			type: SYS.project,
			parent: p,
			props: { p_status: "st_active" },
		});
		m.add({ title: "T1", type: SYS.task, parent: sub, props: { p_status: "st_done" } });
		const t2 = m.add({
			title: "T2",
			type: SYS.task,
			parent: sub,
			props: { p_status: "st_todo" },
		});
		m.add({ title: "Subtask", type: SYS.task, parent: t2, props: { p_status: "st_done" } });
		m.add({ title: "Note", parent: p });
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

test("a time follows the zone the device is in, also to one that differs only in summer", () => {
	const zone = process.env.TZ;
	jest.useFakeTimers({ now: Date.UTC(2026, 0, 15) });
	try {
		const summer = Date.UTC(2026, 6, 15, 18);
		process.env.TZ = "America/Phoenix";
		expect(fmtTime("de", summer)).toBe("11:00");
		process.env.TZ = "America/Denver";
		expect(fmtTime("de", summer)).toBe("12:00");
	} finally {
		jest.useRealTimers();
		if (zone === undefined) delete process.env.TZ;
		else process.env.TZ = zone;
	}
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

test("replacing a text never cuts an emoji in half, also when the old and the new one share a half", () => {
	const signs = ["🟢", "🔴", "👍", "👎", "a", "ä", "\n"];
	let seed = 7;
	const random = (n: number) => {
		seed = (seed * 48271) % 2147483647;
		return seed % n;
	};
	const text = () => Array.from({ length: random(6) }, () => signs[random(signs.length)]).join("");
	const doc = new Y.Doc();
	const synced = new Y.Doc();
	doc.on("update", (u) => Y.applyUpdate(synced, u));
	for (let i = 0; i < 2000; i++) {
		const next = text();
		replaceBody(doc, next);
		expect(synced.getText("body").toString()).toBe(next);
	}
});

test("typing moves the change time: local text edits touch meta.updated, edits from elsewhere don't", () => {
	jest.useFakeTimers();
	try {
		const doc = new Y.Doc();
		initItem(doc, { title: "Note", body: "Old", created: 1000, updated: 1000 });
		let now = 50_000;
		const stop = touchOnTextEdit(doc, () => now);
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
		const m = new MemRepo();
		m.addType("t_two", {
			name: "Two",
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
		const s = m.get("t_two")!.schema!;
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
		const a = m.add({ title: "Notes", parent: work });
		const b = m.add({ title: "notes ", parent: home });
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
