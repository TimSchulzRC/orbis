// The inbox as a workspace: an entry kept there stays with its type and place until it is checked
// off, pinned or done; sorting one that lies there by the rule alone keeps it too.
import { describe, expect, test } from "bun:test";
import { inboxSince } from "@orbis/core/inbox";
import { setMeta, setPlace, setProp } from "@orbis/core/model";
import { checkOff, inbox, isInInbox, keepInInbox, laterItems } from "@orbis/core/placement";
import { SYS } from "@orbis/core/presets";
import { runQuery } from "@orbis/core/query";
import { NOTES_WHERE, runSetup } from "@orbis/core/setup";
import { find, type MemRepo, setupRepo } from "../support/helpers";
import { startDevice } from "../support/replica";

const titles = (m: MemRepo) =>
	inbox(m.index())
		.map((i) => i.title)
		.sort();

describe("kept in the inbox", () => {
	test("stays with a type and a place, also put there pinned; checked off it leaves", () => {
		const m = setupRepo();
		const project = m.add({ title: "Relaunch", type: SYS.project, pinned: "a0" });
		const todo = m.add({ title: "Call Lena", type: SYS.task, parent: project, inbox: 1000 });
		const note = m.add({ title: "Thought", inbox: 2000 });
		m.change(note, (d) => setMeta(d, { pinned: "a1" }));
		expect(titles(m)).toEqual(["Call Lena", "Thought"]);
		const ix = m.index();
		expect(find(ix, "eingang typ:Task")).toEqual(["Call Lena"]);
		expect(inboxSince(ix.get(todo)!)).toBe(1000);
		m.change(todo, (d) => setMeta(d, { inbox: null }));
		expect(titles(m)).toEqual(["Thought"]);
	});

	test("a done status takes it out; reopened, it is back", () => {
		const m = setupRepo();
		const todo = m.add({ title: "Send offer", type: SYS.task, inbox: Date.now() });
		expect(titles(m)).toEqual(["Send offer"]);
		m.change(todo, (d) => setProp(d, "p_status", "st_done"));
		expect(titles(m)).toEqual([]);
		m.change(todo, (d) => setProp(d, "p_status", "st_todo"));
		expect(titles(m)).toEqual(["Send offer"]);
	});

	test('"Back tomorrow" still sets it aside until then', () => {
		const m = setupRepo();
		const id = m.add({ title: "Later", type: SYS.task, inbox: 1 });
		m.change(id, (d) => setMeta(d, { later: Date.now() + 60_000 }));
		expect(titles(m)).toEqual([]);
		expect(laterItems(m.index()).map((i) => i.title)).toEqual(["Later"]);
	});

	test("a loose note checked off is under Notes; sorted and loose again, it is back in the inbox", () => {
		const m = setupRepo();
		const project = m.add({ title: "Relaunch", type: SYS.project });
		const loose = m.add({ title: "Loose", inbox: 1 });
		const byRule = m.add({ title: "By the rule" });
		const notes = () => {
			const ix = m.index();
			return runQuery({ where: NOTES_WHERE }, { ix }).items.map((i) => i.title);
		};
		expect(notes()).toEqual([]);
		for (const id of [loose, byRule]) {
			const ix = m.index();
			m.change(id, (d) => checkOff(d, ix.get(id)!, ix));
		}
		expect(titles(m)).toEqual([]);
		expect(notes().sort()).toEqual(["By the rule", "Loose"]);
		const ix = m.index();
		m.change(loose, (d) => {
			keepInInbox(d, ix.get(loose), ix);
			setPlace(d, project);
		});
		expect(titles(m)).toEqual([]);
		m.change(loose, (d) => setPlace(d, null));
		expect(titles(m)).toEqual(["Loose"]);
	});

	test("sorting an entry there by the rule keeps it, since it was made; one outside stays outside", () => {
		const m = setupRepo();
		const idea = m.add({ title: "Idea", created: 5000 });
		const task = m.add({ title: "Task", type: SYS.task });
		let ix = m.index();
		m.change(idea, (d) => {
			keepInInbox(d, ix.get(idea), ix);
			setMeta(d, { type: SYS.project });
		});
		m.change(task, (d) => keepInInbox(d, ix.get(task), ix));
		ix = m.index();
		expect(ix.get(idea)!.inbox).toBe(5000);
		expect(isInInbox(ix.get(idea)!, ix)).toBe(true);
		expect(ix.get(task)!.inbox).toBeUndefined();
	});
});

async function device() {
	const repo = await startDevice();
	runSetup(repo.writer, "de", ["project", "task"], repo.origin);
	return repo;
}

/** The records follow their documents a microtask later. */
const settled = () => new Promise((r) => setTimeout(r));

describe("on a device", () => {
	test("a type or a place keeps an inbox entry there; the same outside the inbox adds none", async () => {
		const repo = await device();
		const project = repo.create({ title: "Relaunch", type: SYS.project });
		const typed = repo.create({ title: "Typed", type: null });
		const placed = repo.create({ title: "Placed", type: null });
		await settled();
		repo.setType(typed, SYS.task);
		repo.place(placed, project);
		repo.place(project, placed);
		await settled();
		const ix = repo.index();
		for (const id of [typed, placed]) expect(isInInbox(ix.get(id)!, ix)).toBe(true);
		expect(ix.get(project)!.inbox).toBeUndefined();
		repo.setInbox(typed, false);
		await settled();
		expect(isInInbox(repo.get(typed)!, repo.index())).toBe(false);
		// put in by hand: also one set aside until tomorrow is back now
		repo.change(project, (d) => setMeta(d, { later: Date.now() + 60_000 }));
		repo.setInbox(project, true);
		await settled();
		expect(isInInbox(repo.get(project)!, repo.index())).toBe(true);
	});

	test("pinned again after unpinning, an entry leaves the inbox; so does one kept there", async () => {
		const repo = await device();
		const work = repo.create({ title: "Work", type: null, pinned: "a0" });
		const kept = repo.create({ title: "Kept", type: SYS.task, inbox: 1 });
		const dragged = repo.create({ title: "Dragged", type: null, inbox: 1 });
		await settled();
		const inInbox = (id: string) => isInInbox(repo.get(id)!, repo.index());
		repo.pin(work, false);
		await settled();
		expect(inInbox(work)).toBe(true);
		repo.pin(work, true);
		repo.pin(kept, true);
		// dragged to the top of the sidebar
		repo.setSort(dragged, null, "a5");
		await settled();
		for (const id of [work, kept, dragged]) {
			expect(inInbox(id)).toBe(false);
			expect(repo.get(id)!.inbox).toBeUndefined();
		}
		// put back by hand, a pinned entry is in the inbox again; reordering it there keeps it
		repo.setInbox(work, true);
		repo.setSort(work, null, "a6");
		await settled();
		expect(inInbox(work)).toBe(true);
	});
});
