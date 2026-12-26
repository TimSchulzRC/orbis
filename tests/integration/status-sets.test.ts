// What a status sets besides itself: set up through update_type, then applied wherever a status
// changes, as part of the same step.
import { afterAll, expect, test } from "bun:test";
import { todayISO } from "@orbis/core/date";
import { PEOPLE_ID, setPeople } from "@orbis/core/model";
import { undoStep } from "@orbis/server/undo";
import { removeTempDirs } from "../support/helpers";
import { setupStore, TIM } from "../support/store";

afterAll(removeTempDirs);

test("a status sets people, dates and options; what a call gives itself wins, undo takes all of it back", () => {
	const { s, agent } = setupStore("orbis-status-sets-");
	s.change(PEOPLE_ID, "system:members", (d) =>
		setPeople(d, [
			{ id: "u1", name: "Tim" },
			{ id: "u2", name: "Mia Bergmann" },
		]),
	);
	agent.defineType({
		name: "Video",
		properties: [
			{
				name: "Status",
				kind: "status",
				options: ["Idea (todo)", "Filming (active)", "Editing (active)", "Published (done)"],
			},
			{ name: "Owner", kind: "person" },
			{ name: "Editor", kind: "person" },
			{ name: "Recorded on", kind: "date" },
			{ name: "Stage", kind: "select", options: ["Raw", "Cut"] },
			{ name: "Length", kind: "number" },
		],
	});
	const type = agent.updateType("Video", {
		capabilities: {
			status_sets: {
				Idea: { Owner: "me" },
				Editing: { Editor: "Mia", "Recorded on": "today", Stage: "Raw" },
			},
		},
	});
	expect(type.capabilities.status_sets).toEqual({
		Idea: { Owner: "me" },
		Editing: { Editor: "Mia Bergmann", "Recorded on": "today", Stage: "Raw" },
	});
	const values = (id: string) => {
		const ix = s.index();
		const item = ix.get(id)!;
		return Object.fromEntries(
			ix.schemaOf(item)!.properties.flatMap((p) => {
				const v = item.props[p.id];
				if (v === undefined) return [];
				return [[p.name, p.options?.find((o) => o.id === v)?.name ?? v]];
			}),
		);
	};

	const { id } = agent.create({ title: "Studio lights", type: "Video" });
	expect(values(id)).toEqual({ Status: "Idea", Owner: ["u1"] });
	const step = agent.step(() => agent.setStatusGroup([id], "Editing"));
	const edited = {
		Status: "Editing",
		Owner: ["u1"],
		Editor: ["u2"],
		"Recorded on": todayISO(),
		Stage: "Raw",
	};
	expect(values(id)).toEqual(edited);
	expect(s.index().get(id)!.inboxes?.u2).toMatchObject({ by: "u1" });
	undoStep(s, step, TIM);
	expect(values(id)).toEqual({ Status: "Idea", Owner: ["u1"] });

	// a value given wins, in whatever order; a new entry gets what its own status sets, not the default's
	agent.update(id, { properties: { Stage: "Cut", Status: "Editing" } });
	expect(values(id)).toEqual({ ...edited, Stage: "Cut" });
	const late = agent.create({
		title: "Keyboards",
		type: "Video",
		properties: { Status: "Editing", Editor: null },
	});
	expect(values(late.id)).toEqual({ Status: "Editing", "Recorded on": todayISO(), Stage: "Raw" });
	const out = { title: "Desks", type: "Video", properties: { Status: "Published" } };
	expect(agent.create(out).doneAt).toBeGreaterThan(0);

	// options keep what they set when they are given anew; a number cannot be set, and null clears
	agent.updateType("Video", {
		change_properties: [{ property: "Status", options: ["Idea (todo)", "Editing (active)"] }],
		remove_properties: ["Stage"],
	});
	const sets = (status_sets: Record<string, Record<string, string> | null>) =>
		agent.updateType("Video", { capabilities: { status_sets } }).capabilities.status_sets;
	expect(() => sets({ Editing: { Length: "3" } })).toThrow(/cannot set "Length"/);
	expect(sets({ Idea: null })).toEqual({
		Editing: { Editor: "Mia Bergmann", "Recorded on": "today" },
	});
});
