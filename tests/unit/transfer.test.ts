import { expect, test } from "bun:test";
import {
	addDrawing,
	drawingFence,
	readScene,
	setDrawingFile,
	setDrawingState,
	writeElements,
} from "@orbis/core/drawing";
import { initItem, newId, PEOPLE_ID, setMeta, setPeople } from "@orbis/core/model";
import { SYS } from "@orbis/core/setup";
import { copyToWorkspace, movedItems, planMove } from "@orbis/core/transfer";
import { MemRepo, setupRepo } from "../support/helpers";

test("a move takes what lies below; the parent, refs and relations outside stay behind", () => {
	const a = setupRepo();
	const b = setupRepo();
	const work = a.add({ title: "Work", pinned: "a" });
	const other = a.add({ title: "Elsewhere", pinned: "b" });
	const relaunch = a.add({
		title: "Relaunch",
		type: SYS.project,
		parent: work,
		props: { p_status: "st_active", p_priority: "pr_high" },
		refs: [other],
		body: `See [[Elsewhere]] and [[${other}|there]].`,
	});
	const t1 = a.add({
		title: "Build pages",
		type: SYS.task,
		parent: relaunch,
		props: { p_status: "st_todo" },
	});
	const blocker = a.add({
		title: "Blocker",
		type: SYS.task,
		parent: relaunch,
		rels: { p_blocked: [t1] },
	});
	expect(
		movedItems(a.index(), relaunch)
			.map((r) => r.title)
			.sort(),
	).toEqual(["Blocker", "Build pages", "Relaunch"]);

	// the shipped types match: nothing changes on the way but the three links to "Elsewhere"
	expect(planMove(a.index(), relaunch, b.index())).toEqual({
		items: 3,
		files: 0,
		copiedTypes: [],
		freeProps: [],
		droppedLinks: 3,
	});

	const target = b.add({ title: "Company", pinned: "a" });
	const moved = copyToWorkspace(
		a.index(),
		relaunch,
		{ w: b.writer, ix: b.index(), author: "web:test" },
		{ parent: target },
		"web:test",
	);
	expect(moved.types).toEqual([]); // the shipped types exist there
	const bix = b.index();
	const r = bix.get(moved.ids.get(relaunch)!)!;
	expect(r).toMatchObject({
		title: "Relaunch",
		type: SYS.project,
		props: { p_status: "st_active", p_priority: "pr_high" },
		refs: [],
	});
	expect(r.place?.parent).toBe(target);
	expect(r.body).toBe("See [[Elsewhere]] and [[there]].");
	const nt1 = moved.ids.get(t1)!;
	expect(bix.get(nt1)!.place?.parent).toBe(r.id);
	const nb = bix.get(moved.ids.get(blocker)!)!;
	expect(Object.values(nb.rels).flat()).toEqual([nt1]);
});

test("types: same name maps property by property and option by name; a missing type is copied; leftovers become free properties", () => {
	const a = setupRepo();
	const b = setupRepo("en"); // other ids for nothing, other names for everything
	const book = a.addType(newId(), {
		name: "Book",
		icon: "book",
		color: "blue",
		properties: [
			{ id: "p_author", name: "Author", kind: "text" },
			{ id: "p_state", name: "State", kind: "select", options: [{ id: "o1", name: "Read" }] },
		],
	});
	const item = a.add({ title: "Moor", type: book, props: { p_author: "Ann", p_state: "o1" } });
	// b has a type of the same name with other ids and only one of the properties
	const bBook = b.addType(newId(), {
		name: "Book",
		icon: "book",
		color: "blue",
		properties: [
			{ id: "x_state", name: "state", kind: "select", options: [{ id: "x1", name: "read" }] },
		],
	});
	expect(planMove(a.index(), item, b.index())).toMatchObject({
		items: 1,
		copiedTypes: [],
		freeProps: ["Author"],
	});
	const m1 = copyToWorkspace(
		a.index(),
		item,
		{ w: b.writer, ix: b.index(), author: "web:test" },
		{},
		"web:test",
	);
	const got = b.index().get(m1.ids.get(item)!)!;
	expect(got.type).toBe(bBook);
	expect(got.props).toEqual({ x_state: "x1" });
	expect(got.extra).toEqual({ Author: { k: "text", v: "Ann" } });
	expect(got.place).toBeUndefined(); // no place: the inbox there

	// a third workspace without the type: it is copied with its properties
	const c = new MemRepo();
	expect(planMove(a.index(), item, c.index())).toMatchObject({
		copiedTypes: ["Book"],
		freeProps: [],
	});
	const m2 = copyToWorkspace(
		a.index(),
		item,
		{ w: c.writer, ix: c.index(), author: "web:test" },
		{ pinned: "a" },
		"web:test",
	);
	expect(m2.types.length).toBe(1);
	const cix = c.index();
	const copy = cix.get(m2.ids.get(item)!)!;
	expect([copy.type]).toEqual(m2.types);
	expect(cix.get(m2.types[0]!)!.schema!.properties.map((p) => p.name)).toEqual(["Author", "State"]);
	expect(copy.props).toEqual({ p_author: "Ann", p_state: "o1" });
	expect(copy.pinned).toBe("a");
});

test("files bring their contents' hashes; status updates keep their status where it maps", () => {
	const a = setupRepo();
	const b = setupRepo();
	const p = a.add({ title: "P", type: SYS.project });
	a.change(p, (d) =>
		d
			.getArray("updates")
			.push([{ id: "u1", at: 5, text: "running", by: "you", status: "st_active" }]),
	);
	const f = newId();
	a.change(f, (d) => {
		initItem(d, { kind: "file", title: "sketch.png", parent: p });
		const m = d.getMap("file");
		for (const [k, v] of Object.entries({
			hash: "a".repeat(64),
			name: "sketch.png",
			mime: "image/png",
			filetype: "image",
			size: 3,
			thumb: "b".repeat(64),
		}))
			m.set(k, v);
	});
	const moved = copyToWorkspace(
		a.index(),
		p,
		{ w: b.writer, ix: b.index(), author: "web:test" },
		{},
		"web:test",
	);
	expect(moved.hashes.sort()).toEqual(["a".repeat(64), "b".repeat(64)]);
	const nf = b.index().get(moved.ids.get(f)!)!;
	expect(nf.file).toMatchObject({ hash: "a".repeat(64), name: "sketch.png" });
	expect(b.index().get(moved.ids.get(p)!)!.updates).toMatchObject([
		{ at: 5, text: "running", status: "st_active", by: "web:test" },
	]);
	// where there are several people, "you" may be any of them
	a.change(PEOPLE_ID, (d) =>
		setPeople(d, [
			{ id: "u-mia", name: "Mia" },
			{ id: "u-noah", name: "Noah" },
		]),
	);
	const again = { w: b.writer, ix: b.index(), author: "web:test" };
	const second = copyToWorkspace(a.index(), p, again, {}, "web:test").ids.get(p)!;
	expect(b.index().get(second)!.updates).toMatchObject([{ by: "you" }]);
});

test("a move keeps the rules for agents", () => {
	const a = setupRepo();
	const b = setupRepo();
	const room = a.add({ title: "Project room", pinned: "a", rules: "Ask first." });
	a.add({ title: "Below", parent: room, rules: "Read only." });
	const moved = copyToWorkspace(
		a.index(),
		room,
		{ w: b.writer, ix: b.index(), author: "web:test" },
		{},
		"web:test",
	);
	const bix = b.index();
	expect(bix.get(moved.ids.get(room)!)!.rules).toBe("Ask first.");
	expect([...moved.ids.values()].map((id) => bix.get(id)!.rules).sort()).toEqual([
		"Ask first.",
		"Read only.",
	]);
});

test("a note's drawings move with it, images included", () => {
	const a = setupRepo();
	const b = setupRepo();
	const note = a.add({ title: "Sketch", body: `Before\n${drawingFence("d1")}\n` });
	a.change(note, (d) => {
		addDrawing(d, "d1");
		writeElements(d, "d1", [
			{ id: "t", type: "text", text: "Server", version: 2, versionNonce: 1, index: "a0" },
		]);
		setDrawingFile(d, "d1", "img", { hash: "h1", mimeType: "image/png", created: 1 });
		setDrawingState(d, "d1", { viewBackgroundColor: "#fafafa" });
	});
	const moved = copyToWorkspace(
		a.index(),
		note,
		{ w: b.writer, ix: b.index(), author: "web:test" },
		{},
		"web:test",
		(id) => a.doc(id),
	);
	const id = moved.ids.get(note)!;
	expect(b.get(id)!.body).toBe(`Before\n${drawingFence("d1")}\n`);
	const scene = readScene(b.doc(id), "d1");
	expect(scene.elements.map((e) => e.text)).toEqual(["Server"]);
	expect(scene.files.img?.hash).toBe("h1");
	expect(scene.state).toEqual({ viewBackgroundColor: "#fafafa" });
	expect(moved.hashes).toEqual(["h1"]);
});

test("what waits in the inbox waits there after a move too, with a type or set aside; the rest does not", () => {
	const a = setupRepo();
	const b = setupRepo();
	const move = (id: string) => {
		const place = { w: b.writer, ix: b.index(), author: "web:test" };
		const moved = copyToWorkspace(a.index(), id, place, {}, "web:test");
		return b.get(moved.ids.get(id)!)!;
	};
	const later = Date.now() + 86_400_000;
	const waiting = a.add({ title: "Offer", type: SYS.task, inbox: 5 });
	a.change(waiting, (d) => setMeta(d, { later }));
	expect(move(waiting)).toMatchObject({ inbox: 5, later });
	expect(move(a.add({ title: "Sorted", type: SYS.task })).inbox).toBeUndefined();
});
