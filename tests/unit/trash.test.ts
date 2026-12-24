import { expect, test } from "bun:test";
import { setMeta, setPlace } from "@orbis/core/model";
import { isInInbox } from "@orbis/core/placement";
import { SYS } from "@orbis/core/presets";
import { runSetup } from "@orbis/core/setup";
import { cascadeCount, deleteItem, purgeSet, restoreItem, trashRoots } from "@orbis/core/trash";
import { fork, MemRepo, sync } from "../support/helpers";

function repo() {
	const m = new MemRepo();
	runSetup(m.writer, "de", ["project", "task"]);
	return m;
}
const del = (m: MemRepo, id: string, children: "trash" | "inbox" = "trash") =>
	deleteItem(m.writer, m.index(), id, children);
const restore = (m: MemRepo, id: string) => restoreItem(m.writer, m.records(), id);
const alive = (m: MemRepo, id: string) => !!m.index().get(id);

function project(m: MemRepo) {
	const work = m.add({ title: "Work", pinned: "a" });
	const p = m.add({ title: "Relaunch", type: SYS.project, parent: work });
	const t1 = m.add({ title: "Mapping", type: SYS.task, parent: p });
	const sub = m.add({ title: "Required fields", type: SYS.task, parent: t1 });
	const note = m.add({ title: "Note", parent: p });
	return { work, p, t1, sub, note };
}

test("deleting a project trashes what lies below it; restoring brings exactly that back", () => {
	const m = repo();
	const { p, t1, sub, note } = project(m);
	const earlier = m.add({ title: "Already deleted", type: SYS.task, parent: p });
	m.change(earlier, (d) => setMeta(d, { deleted: true }));
	expect(del(m, p).sort()).toEqual([t1, sub, note].sort());
	for (const id of [p, t1, sub, note]) expect(alive(m, id)).toBe(false);
	expect(m.get(t1)!.deletedVia).toBe(p);
	expect(cascadeCount(m.records(), p)).toBe(3);
	expect(restore(m, p).sort()).toEqual([t1, sub, note].sort());
	for (const id of [p, t1, sub, note]) expect(alive(m, id)).toBe(true);
	expect(m.get(t1)!.deletedVia).toBeUndefined();
	// deleted on its own before: stays in the trash
	expect(alive(m, earlier)).toBe(false);
});

test('"back to the inbox" keeps the children; restoring puts them back under it as before', () => {
	const m = repo();
	const { p, t1, sub, note } = project(m);
	const before = { t1: m.get(t1)!.place, note: m.get(note)!.place };
	expect(m.index().childrenOf(p)).toEqual([t1, note]);
	del(m, p, "inbox");
	expect(alive(m, p)).toBe(false);
	for (const id of [t1, sub, note]) expect(alive(m, id)).toBe(true);
	expect(m.index().parentOf(note)).toBeUndefined();
	expect(isInInbox(m.index().get(note)!, m.index())).toBe(true);
	// the subtask keeps its own parent
	expect(m.index().parentOf(sub)).toBe(t1);
	restore(m, p);
	expect(m.index().parentOf(t1)).toBe(p);
	expect(m.index().parentOf(note)).toBe(p);
	expect(m.index().parentOf(note)).toBe(p);
	expect(m.get(t1)!.place).toEqual(before.t1);
	expect(m.get(note)!.place).toEqual(before.note);
	expect(m.index().childrenOf(p)).toEqual([t1, note]);
	expect(isInInbox(m.index().get(note)!, m.index())).toBe(false);
});

test("a kept child that came back from an older cascade stays alive", () => {
	const m = repo();
	const { work, p, t1, sub } = project(m);
	del(m, work);
	restore(m, p);
	expect(alive(m, sub)).toBe(true);
	del(m, p, "inbox");
	expect(alive(m, t1)).toBe(true);
	expect(alive(m, sub)).toBe(true);
	expect(purgeSet(m.records(), work)).not.toContain(t1);
});

test("a kept child placed elsewhere meanwhile keeps its new place", () => {
	const m = repo();
	const { work, p, note } = project(m);
	del(m, p, "inbox");
	m.change(note, (d) => setPlace(d, work));
	expect(m.index().parentOf(note)).toBe(work);
	expect(m.index().parentOf(note)).toBe(work);
	restore(m, p);
	expect(m.index().parentOf(note)).toBe(work);
});

test("a task another device moved away while the project was deleted stays alive", () => {
	const laptop = repo();
	const { p, t1, sub } = project(laptop);
	const other = laptop.add({ title: "Other project", type: SYS.project, pinned: "c" });
	const phone = fork(laptop);
	del(laptop, p);
	phone.change(t1, (d) => {
		setPlace(d, other);
	});
	sync(laptop, phone);
	for (const m of [laptop, phone]) {
		expect(alive(m, p)).toBe(false);
		expect(alive(m, t1)).toBe(true);
		expect(alive(m, sub)).toBe(true);
		expect(m.index().parentOf(t1)).toBe(other);
	}
});

test("nested projects deleted on two devices: everything stays hidden, restoring leaves no orphan", () => {
	const laptop = repo();
	const work = laptop.add({ title: "Work", pinned: "a" });
	const p = laptop.add({ title: "Relaunch", type: SYS.project, parent: work });
	const s = laptop.add({ title: "France", type: SYS.project, parent: p });
	const t = laptop.add({ title: "Mapping", type: SYS.task, parent: s });
	const phone = fork(laptop);
	del(laptop, p); // marks s and t via p
	del(phone, s); // marks t via s
	sync(laptop, phone);
	for (const m of [laptop, phone]) for (const id of [p, s, t]) expect(alive(m, id)).toBe(false);
	// meta.deleted is one field: which mark of s won is up to Yjs. Either way both devices
	// agree, and the task is visible exactly when its project is.
	restore(laptop, p);
	sync(laptop, phone);
	const seen = [laptop, phone].map((m) => [p, s, t].map((id) => alive(m, id)));
	expect(seen[0]).toEqual(seen[1]!);
	expect(seen[0]![0]).toBe(true);
	expect(seen[0]![2]).toBe(seen[0]![1]!);
});

test("restoring an outer root keeps a subtree whose own root is still deleted", () => {
	const m = repo();
	const work = m.add({ title: "Work", pinned: "a" });
	const p = m.add({ title: "Relaunch", type: SYS.project, parent: work });
	const s = m.add({ title: "France", type: SYS.project, parent: p });
	const t = m.add({ title: "Mapping", type: SYS.task, parent: s });
	// the merged state of two concurrent deletes: s deleted itself, t marked via the outer root
	m.change(p, (d) => setMeta(d, { deleted: true }));
	m.change(s, (d) => setMeta(d, { deleted: true }));
	m.change(t, (d) => setMeta(d, { deleted: `via:${p}` }));
	restore(m, p);
	expect(alive(m, p)).toBe(true);
	expect(alive(m, s)).toBe(false);
	expect(alive(m, t)).toBe(false);
	expect(m.get(t)!.deletedVia).toBe(s);
	restore(m, s);
	expect(alive(m, s)).toBe(true);
	expect(alive(m, t)).toBe(true);
});

test("restoring a single cascaded item brings back only that item", () => {
	const m = repo();
	const { p, t1, note } = project(m);
	del(m, p);
	restore(m, note);
	expect(alive(m, note)).toBe(true);
	expect(alive(m, t1)).toBe(false);
	// its parent is still in the trash, so it has no place: untyped, it is in the inbox
	expect(isInInbox(m.index().get(note)!, m.index())).toBe(true);
});

test("purging takes what was deleted with the item, never what was deleted on its own or moved away", () => {
	const m = repo();
	const { work, p, t1, sub, note } = project(m);
	const earlier = m.add({ title: "Already deleted", type: SYS.task, parent: p });
	m.change(earlier, (d) => setMeta(d, { deleted: true }));
	del(m, p);
	// moved out of the trash by another device: alive again, stays alive
	m.change(note, (d) => {
		setPlace(d, work);
	});
	expect(
		trashRoots(m.records())
			.map((r) => r.id)
			.sort(),
	).toEqual([p, earlier].sort());
	expect(purgeSet(m.records(), p).sort()).toEqual([p, t1, sub].sort());
	// a cascaded item on its own: takes what lies below it
	expect(purgeSet(m.records(), t1).sort()).toEqual([t1, sub].sort());
});
