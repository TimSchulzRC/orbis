import { afterAll, beforeEach, expect, test } from "bun:test";
import { setMeta, setTab, setTabs } from "@orbis/core/model";
import { typeTabs } from "@orbis/core/setup";
import { storeWriter } from "@orbis/server/setup";
import type { Store } from "@orbis/server/store";
import { lastStep, redoStep, UndoError, undoStep } from "@orbis/server/undo";
import { addCard, CARD, docUpdate, removeTempDirs } from "../support/helpers";
import { AG, type Agent, deviceUpdate, edit, setupStore, TIM, write } from "../support/store";

afterAll(removeTempDirs);

let s: Store;
let agent: Agent;
// set up in German: type names, status and date words below are German
beforeEach(() => {
	({ s, agent } = setupStore("orbis-undo-"));
	addCard(storeWriter(s, "system:setup"));
	s.flush();
});
const byTitle = (t: string) =>
	s.records.get(
		s.index().resolveTitle(t) ?? [...s.records.values()].find((r) => r.title === t)?.id ?? "",
	)!;

test("one agent step with several changes is taken back as a whole, across items", () => {
	agent.step(() =>
		agent.create({
			title: "Nordlicht · France",
			type: "Projekt",
			properties: { Status: "Planung" },
		}),
	);
	agent.step(() => agent.create({ title: "Mapping", type: "Task", parent: "Nordlicht · France" }));
	// "Nordlicht: mapping done, review on Friday" (the German workspace takes "erledigt" and "Freitag")
	const step = agent.step(() => {
		agent.update("Mapping", { properties: { Status: "erledigt" } });
		agent.addUpdate("Nordlicht · France", "Mapping done, review on Friday", "In Bearbeitung", AG);
		agent.create({
			title: "Review",
			type: "Task",
			parent: "Nordlicht · France",
			properties: { Fällig: "Freitag" },
		});
	});
	expect(byTitle("Mapping").props.p_status).toBe("st_done");
	const r = undoStep(s, step, TIM);
	expect(s.steps.state(r.step)).toMatchObject({ undoes: step }); // an undo …
	expect(s.steps.state(r.step).redo).toBeUndefined(); // … not a redo
	expect(r.changed.length).toBe(2);
	expect(r.trashed).toEqual([byTitle("Review").id]);
	expect(byTitle("Mapping").props.p_status).toBe("st_todo");
	expect(byTitle("Mapping").doneAt).toBeUndefined();
	expect(byTitle("Nordlicht · France").props.p_status).toBe("st_planning");
	expect(byTitle("Nordlicht · France").updates).toEqual([]);
	expect(s.index().resolveTitle("Review")).toBeUndefined();
	expect(s.steps.activeUndo(step)).toBe(r.step);
	expect(() => undoStep(s, step, TIM)).toThrow(UndoError);
	// redo: everything is back, and the activity calls it a redo
	const again = redoStep(s, step, TIM);
	expect(s.steps.state(again.step)).toMatchObject({ undoes: r.step, redo: true });
	expect(byTitle("Mapping").props.p_status).toBe("st_done");
	expect(byTitle("Nordlicht · France").updates.length).toBe(1);
	expect(s.index().resolveTitle("Review")).toBeDefined();
	expect(s.steps.activeUndo(step)).toBeUndefined();
});

test("fields changed again later keep their newer value", () => {
	agent.step(() => agent.create({ title: "Website", type: "Projekt" }));
	const step = agent.step(() =>
		agent.update("Website", {
			title: "Website new",
			properties: { Status: "aktiv" },
			tags_add: ["web"],
		}),
	);
	edit(s, TIM, byTitle("Website new").id, (d) => setMeta(d, { title: "Website 2027" }));
	const r = undoStep(s, step, AG);
	const w = byTitle("Website 2027");
	expect(w.title).toBe("Website 2027");
	expect(w.props.p_status).toBe("st_backlog");
	expect(w.tags).toEqual([]);
	expect(r.kept).toEqual([{ doc: w.id, field: "meta:title" }]);
});

test("a step pushed by a device (delete with cascade over two documents) can be undone", () => {
	agent.step(() => agent.create({ title: "Project", type: "Projekt", pin: true }));
	agent.step(() => agent.create({ title: "Task", type: "Task", parent: "Project" }));
	const p = byTitle("Project").id;
	const t = byTitle("Task").id;
	// one user action marks both
	const step = "sDEVICE1";
	for (const [id, mark] of [
		[p, true],
		[t, `via:${p}`],
	] as const) {
		const sent = deviceUpdate(s, id, (d) => setMeta(d, { deleted: mark }));
		s.applyRemote(id, sent, TIM, undefined, step);
	}
	s.flush();
	expect(s.index().get(p)).toBeUndefined();
	expect(s.index().get(t)).toBeUndefined();
	const ev = s.events.list({ limit: 5 }).filter((e) => e.step === step);
	expect(ev.length).toBe(2);
	undoStep(s, step, TIM);
	expect(s.index().get(p)).toBeDefined();
	expect(s.index().get(t)).toBeDefined();
	expect(s.events.list({ limit: 1 })[0]!.undoes).toBe(step);
});

test("undoing a creation sends the new item to the trash; text typed later stays there", () => {
	const step = agent.step(() => agent.create({ title: "Idea" }));
	write(s, TIM, byTitle("Idea").id, "More text");
	undoStep(s, step, TIM);
	expect(byTitle("Idea")).toMatchObject({ deleted: true, body: "More text" });
});

test("the undo tool takes back the agent's own last step", () => {
	agent.step(() => agent.create({ title: "One" }));
	agent.step(() => agent.create({ title: "Two" }));
	undoStep(s, lastStep(s, AG, false), AG);
	expect(s.index().resolveTitle("Two")).toBeUndefined();
	expect(s.index().resolveTitle("One")).toBeDefined();
	// the next "last step" skips the undone one
	undoStep(s, lastStep(s, AG, false), AG);
	expect(s.index().resolveTitle("One")).toBeUndefined();
	redoStep(s, lastStep(s, AG, true), AG);
	expect(s.index().resolveTitle("One")).toBeDefined();
});

test("an update a device sends without a step is logged without one", () => {
	s.applyRemote("x", docUpdate({ id: "x", title: "Old" }), TIM);
	s.flush();
	expect(s.events.list({ limit: 1 })[0]!.step).toBeUndefined();
});

test("a saved filter in a type's view shows in the activity and can be undone", () => {
	const before = typeTabs(s.records.get(CARD)!, "de");
	// what "Save" writes after trying a filter in the cards' view "Alle" (the defaults go along)
	const step = edit(s, TIM, CARD, (d) => {
		setTabs(d, before);
		setTab(d, before[0]!.id, { where: { under: { id: "demo-x" } } });
	});
	const ev = s.events.list({ limit: 5 }).find((e) => e.doc === CARD)!;
	expect(ev.changes.map((c) => c.field)).toEqual(["views"]);
	expect(ev.step).toBe(step);
	undoStep(s, step, TIM);
	expect(typeTabs(s.records.get(CARD)!, "de")).toEqual(before);
});

test("after old rows fold, recent steps still undo and older ones are too old", () => {
	agent.step(() => agent.create({ title: "Website", type: "Projekt" }));
	const old = agent.step(() => agent.update("Website", { properties: { Status: "aktiv" } }));
	agent.step(() => agent.create({ title: "Shop", type: "Projekt" }));
	const recent = agent.step(() => {
		agent.update("Website", { title: "Website 2027" });
		agent.update("Shop", { title: "Shop 2027" });
	});
	const first = (
		s.db.query("SELECT MIN(seq) AS seq FROM updates WHERE step = ?").get(recent) as { seq: number }
	).seq;
	// the recent step's first row looks old too: the step must not be split
	s.db.query("UPDATE updates SET ts = 0 WHERE seq <= ?").run(first);
	s.compact();
	expect(() => undoStep(s, old, AG)).toThrow(UndoError);
	expect(s.db.query("SELECT 1 FROM steps WHERE id = ?").get(old)).toBeNull();
	expect(s.db.query("SELECT COUNT(*) AS n FROM updates WHERE step = ?").get(recent)).toEqual({
		n: 2,
	});
	undoStep(s, recent, AG);
	expect(byTitle("Website").props.p_status).toBe("st_active");
	expect(byTitle("Shop").title).toBe("Shop");
});
