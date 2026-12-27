// The inbox as a workspace: an entry kept there stays with its type and place until it is checked
// off, pinned or done; sorting one that lies there by the rule alone keeps it too.
import { describe, expect, test } from "bun:test";
import { Index } from "@orbis/core/graph";
import { inboxReason, inboxSince } from "@orbis/core/inbox";
import { PEOPLE_ID, setInboxMark, setMeta, setPeople, setPlace, setProp } from "@orbis/core/model";
import { personOrigin } from "@orbis/core/origin";
import {
	checkOff,
	inbox,
	isInInbox,
	keepInInbox,
	laterItems,
	setPinned,
} from "@orbis/core/placement";
import { runQuery } from "@orbis/core/query";
import { NOTES_WHERE, runSetup, SYS } from "@orbis/core/setup";
import { putBack, writeProp } from "@orbis/core/traits";
import { copyToWorkspace } from "@orbis/core/transfer";
import { wouldBeInInbox } from "@orbis/core/typeops";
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
		expect(inboxSince(ix.get(todo)!, undefined)).toBe(1000);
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

test("in a team everyone has their own inbox, and being assigned puts an entry into it", () => {
	const m = setupRepo();
	const mia = { id: "u-mia", name: "Mia Bergmann" };
	const noah = { id: "u-noah", name: "Noah Keller" };
	m.change(PEOPLE_ID, (d) => setPeople(d, [mia, noah]));
	const type = m.addType("t-video", {
		name: "Video",
		properties: [{ id: "p_editor", name: "Editor", kind: "person", multiple: true }],
	});
	const as = (me?: string) => new Index(m.records(), undefined, me);
	const mine = (me?: string) =>
		inbox(as(me))
			.map((i) => i.title)
			.sort();
	const assign = (id: string, to: string[], by: string) =>
		m.change(id, (d) => writeProp(d, as().schemaOf(as().get(id)), "p_editor", to, as(by)));

	const thought = m.add({ title: "Thought", createdBy: personOrigin(mia, "Mac") });
	m.add({ title: "From before", inbox: 1000 });
	const video = m.add({ title: "Intro", type });
	assign(video, [mia.id, noah.id], noah.id); // his own share is no news to him
	expect(mine(mia.id)).toEqual(["From before", "Intro", "Thought"]);
	expect(mine(noah.id)).toEqual(["From before"]);
	expect(mine()).toEqual(["From before", "Intro", "Thought"]); // the server's own index
	expect(inboxReason(as(mia.id).get(video)!, as(mia.id))?.person?.name).toBe("Noah Keller");

	// Noah sorts Mia's note: it stays in her inbox, and does not come into his
	m.change(thought, (d) => {
		keepInInbox(d, as(noah.id).get(thought), as(noah.id));
		setMeta(d, { type });
	});
	expect(mine(mia.id)).toContain("Thought");
	expect(mine(noah.id)).not.toContain("Thought");

	// done and set aside count for oneself only
	const old = as(noah.id).live.find((i) => i.title === "From before")!;
	m.change(old.id, (d) => checkOff(d, old, as(noah.id)));
	m.change(thought, (d) => setInboxMark(d, mia.id, { since: 1, later: Date.now() + 60_000 }));
	expect(mine(noah.id)).toEqual([]);
	expect(mine(mia.id)).toEqual(["From before", "Intro"]);

	// not hers any more, also when a device that knew nothing of her took her out
	const raw = m.add({ title: "Outro", type });
	assign(raw, [mia.id], noah.id);
	expect(mine(mia.id)).toContain("Outro");
	m.change(raw, (d) => setProp(d, "p_editor", null));
	assign(video, [noah.id], noah.id);
	expect(mine(mia.id)).toEqual(["From before"]);

	// Noah pins her note: hers all the same. When she leaves, what is loose is everybody's
	const idea = m.add({ title: "Idea", createdBy: personOrigin(mia) });
	m.add({ title: "Loose", createdBy: personOrigin(mia) });
	m.change(idea, (d) => setPinned(d, as().get(idea)!, "a0", as(noah.id)));
	expect(mine(mia.id)).toEqual(["From before", "Idea", "Loose"]);
	expect(mine(noah.id)).toEqual([]);
	// but not what she had checked off
	const seen = m.add({ title: "Seen", createdBy: personOrigin(mia), inbox: 1 });
	m.change(seen, (d) => checkOff(d, as().get(seen)!, as(mia.id)));
	m.change(PEOPLE_ID, (d) => setPeople(d, [noah]));
	expect(mine(noah.id)).toEqual(["Loose"]);
});

test("sorting an entry that counts for everybody keeps what one decided about it", () => {
	const m = setupRepo();
	const tim = { id: "u-tim", name: "Tim" };
	m.change(PEOPLE_ID, (d) => setPeople(d, [tim]));
	const index = () => new Index(m.records(), undefined, tim.id);
	const sort = (id: string) =>
		m.change(id, (d) => {
			keepInInbox(d, index().get(id), index());
			setMeta(d, { type: SYS.task });
		});
	const mine = () => inbox(index()).map((i) => i.title);

	// put off until tomorrow and given a type: it comes back
	const imported = m.add({ title: "Imported", createdBy: "import:csv" });
	m.change(imported, (d) => setInboxMark(d, tim.id, { later: Date.now() + 60_000 }));
	sort(imported);
	expect(laterItems(index()).map((i) => i.title)).toEqual(["Imported"]);
	m.change(imported, (d) => setInboxMark(d, tim.id, { later: Date.now() - 1 }));
	expect(mine()).toEqual(["Imported"]);

	// checked off and given a type: it stays out
	const kept = m.add({ title: "Kept", createdBy: personOrigin(tim) });
	m.change(kept, (d) => setInboxMark(d, undefined, { since: 1000 }));
	m.change(kept, (d) => checkOff(d, index().get(kept)!, index()));
	sort(kept);
	expect(mine()).toEqual(["Imported"]);
});

test("a loose note moved to a team is in the inbox of who moved it, nobody else's", () => {
	const from = setupRepo();
	const note = from.add({
		title: "Moved",
		createdBy: personOrigin({ id: "u-local", name: "Mia" }),
	});
	const to = setupRepo();
	const mia = { id: "u-mia", name: "Mia" };
	const noah = { id: "u-noah", name: "Noah" };
	to.change(PEOPLE_ID, (d) => setPeople(d, [mia, noah]));
	const as = (me: string) => new Index(to.records(), undefined, me);
	const there = { w: to.writer, ix: as(mia.id), author: personOrigin(mia) };
	copyToWorkspace(from.index(), note, there, {}, personOrigin(mia));
	expect(inbox(as(mia.id)).map((i) => i.title)).toEqual(["Moved"]);
	expect(inbox(as(noah.id))).toEqual([]);
	// what a dialog says lands in the inbox counts, whosever it is
	const file = to.add({ title: "Draft", type: SYS.task, createdBy: personOrigin(noah) });
	expect(wouldBeInInbox(as(mia.id), [file], (i) => ({ ...i, type: null }))).toBe(1);
});

test("undo gives everybody back what the entry was to their inbox", () => {
	const m = setupRepo();
	const [mia, noah] = [
		{ id: "u-mia", name: "Mia Bergmann" },
		{ id: "u-noah", name: "Noah Keller" },
	];
	m.change(PEOPLE_ID, (d) => setPeople(d, [mia, noah]));
	const type = m.addType("t-video", {
		name: "Video",
		properties: [{ id: "p_editor", name: "Editor", kind: "person" }],
	});
	const as = (me: string) => new Index(m.records(), undefined, me);
	const lies = (me: string) => isInInbox(as(me).get(id)!, as(me));
	const id = m.add({ title: "Intro", type });
	const { schema } = m.get(type)!;
	m.change(id, (d) => writeProp(d, schema, "p_editor", [mia.id], as(noah.id)));
	const was = m.get(id)!;
	m.change(id, (d) => writeProp(d, schema, "p_editor", [noah.id], as(mia.id)));
	expect([lies(mia.id), lies(noah.id)]).toEqual([false, true]);
	const undo = () =>
		m.change(id, (d) => putBack(d, schema, was, { p_editor: [noah.id] }, as(mia.id)));
	undo();
	expect([lies(mia.id), lies(noah.id)]).toEqual([true, false]);
	expect(m.get(id)!.inboxes).toEqual(was.inboxes);
	// somebody chose anew since: that stays
	m.change(id, (d) => writeProp(d, schema, "p_editor", [mia.id, noah.id], as(mia.id)));
	undo();
	expect(m.get(id)!.props.p_editor).toEqual([mia.id, noah.id]);
	expect(lies(noah.id)).toBe(true);
});

async function device() {
	const repo = await startDevice();
	runSetup(repo.writer, "de", repo.origin);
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
