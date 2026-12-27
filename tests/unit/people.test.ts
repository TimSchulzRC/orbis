import { expect, test } from "bun:test";
import { Index } from "@orbis/core/graph";
import { groupItems } from "@orbis/core/groups";
import { PEOPLE_ID, setPeople } from "@orbis/core/model";
import { matchPerson, peopleText } from "@orbis/core/people";
import { parseQuery, printQuery } from "@orbis/core/query-text";
import { deleteType, mapValue } from "@orbis/core/typeops";
import { find, MemRepo } from "../support/helpers";

const MIA = { id: "u-mia", name: "Mia Bergmann" };
const NOAH = { id: "u-noah", name: "Noah Keller" };
const ANNA = { id: "u-anna", name: "Anna Roth" };

function world() {
	const m = new MemRepo();
	m.change(PEOPLE_ID, (d) => setPeople(d, [MIA, NOAH, ANNA]));
	const video = m.addType("t-video", {
		name: "Video",
		properties: [
			{ id: "p_editor", name: "Editor", kind: "person" },
			{ id: "p_team", name: "Team", kind: "person", multiple: true },
		],
	});
	m.add({ title: "Intro", type: video, props: { p_editor: [MIA.id] } });
	m.add({
		title: "Review",
		type: video,
		props: { p_editor: [NOAH.id], p_team: [MIA.id, ANNA.id] },
	});
	m.add({ title: "Idea", type: video });
	const as = (me?: string) => new Index(m.records(), undefined, me);
	return { m, video, as };
}

test("a filter on 'me' shows each member their own, one on a name the same to all", () => {
	const { as } = world();
	expect(find(as(MIA.id), "Editor:me")).toEqual(["Intro"]);
	expect(find(as(NOAH.id), "Editor:ich")).toEqual(["Review"]);
	expect(find(as(), "Editor:me")).toEqual([]); // nobody reads: the server's own index
	for (const me of [MIA.id, NOAH.id]) {
		expect(find(as(me), "Editor:Noah")).toEqual(["Review"]);
		expect(find(as(me), 'Team:"Anna Roth"')).toEqual(["Review"]);
		expect(find(as(me), "-Editor:Mia")).toEqual(["Idea", "Review"]);
		expect(find(as(me), "Editor:empty")).toEqual(["Idea"]);
	}
	// stored by account, written by name: a rename keeps the view
	const { def } = parseQuery("Editor:Noah", as());
	expect(def.where).toEqual({ prop: "Editor", op: ":", value: { person: NOAH.id } });
	expect(printQuery(def, "en", as())).toBe('Editor:"Noah Keller"');
	expect(printQuery(parseQuery("Editor:me", as()).def, "de", as())).toBe("Editor:ich");
});

test("a filter looks at the people of linked entries too", () => {
	const { m, as } = world();
	const cut = m.addType("t-cut", {
		name: "Cut",
		properties: [{ id: "p_of", name: "Video", kind: "relation" }],
	});
	const videos = as().live.filter((i) => i.type === "t-video");
	for (const v of videos) m.add({ title: `Cut of ${v.title}`, type: cut, rels: { p_of: [v.id] } });
	const { def } = parseQuery("Video.Editor:me", as());
	expect(def.where).toEqual({ prop: "Video.Editor", op: ":", value: { person: "me" } });
	expect(printQuery(def, "en", as())).toBe("Video.Editor:me");
	expect(find(as(MIA.id), "Video.Editor:me")).toEqual(["Cut of Intro"]);
	expect(find(as(MIA.id), "Video.Team:Anna type:Cut")).toEqual(["Cut of Review"]);
	expect(find(as(MIA.id), "Video.Editor!=Mia type:Cut")).toEqual(["Cut of Idea", "Cut of Review"]);
});

test("a board by a property of people has a column for every member", () => {
	const { as } = world();
	const ix = as();
	const items = ix.live.filter((i) => i.type === "t-video");
	const groups = groupItems(
		items,
		"Editor",
		{ ix },
		undefined,
		{ types: ["t-video"], where: { type: "t-video" } },
		{ flow: true },
	);
	expect(groups.map((g) => [g.people, g.items.map((i) => i.title)])).toEqual([
		[[ANNA.id], []],
		[[MIA.id], ["Intro"]],
		[[NOAH.id], ["Review"]],
		[undefined, ["Idea"]],
	]);
});

test("a name means one member or is refused; who left keeps their name on what they did", () => {
	const { m, as } = world();
	const ix = as(MIA.id);
	expect(matchPerson(ix, "noah")).toBe(NOAH.id);
	expect(matchPerson(ix, "me")).toBe(MIA.id);
	expect(() => matchPerson(ix, "Kim")).toThrow('"Kim" is not a member');
	m.change(PEOPLE_ID, (d) => setPeople(d, [MIA, ANNA, { id: "u-mia2", name: "Mia Lang" }]));
	const now = as();
	expect(() => matchPerson(now, "Mia")).toThrow("Several members");
	expect(() => matchPerson(now, "Noah")).toThrow("not a member");
	expect(now.members().map((p) => p.name)).toEqual(["Anna Roth", "Mia Bergmann", "Mia Lang"]);
	expect(peopleText(now, [NOAH.id])).toBe("Noah Keller");
	expect(find(now, "Editor:Noah")).toEqual(["Review"]);
});

test("the same field may hold people in one type and names in another", () => {
	const { m, as } = world();
	const options = [
		{ id: "o_mia", name: "Mia Bergmann" },
		{ id: "o_kim", name: "Kim" },
	];
	const post = m.addType("t-post", {
		name: "Post",
		properties: [{ id: "p_who", name: "Editor", kind: "select", options }],
	});
	m.add({ title: "Launch", type: post, props: { p_who: "o_mia" } });
	m.add({ title: "Recap", type: post, props: { p_who: "o_kim" } });
	const ix = as(MIA.id);
	expect(find(ix, "Editor:me")).toEqual(["Intro", "Launch"]);
	expect(find(ix, '-Editor:"Mia Bergmann" type:Post')).toEqual(["Recap"]);
	// a property that was a select keeps its options; they say nothing about the order of people
	const talk = m.addType("t-talk", {
		name: "Talk",
		properties: [{ id: "p_by", name: "Editor", kind: "person", options }],
	});
	m.add({ title: "Keynote", type: talk, props: { p_by: [MIA.id] } });
	const now = as();
	const talks = now.live.filter((i) => i.type === talk);
	expect(groupItems(talks, "Editor", { ix: now }).map((g) => g.people)).toEqual([[MIA.id]]);
});

test("names become people only when all of them are members and fit", () => {
	const { as } = world();
	const text = { id: "a", name: "Team", kind: "text" as const, sort: "" };
	const to = (v: string, multiple = true) =>
		mapValue(text, { ...text, kind: "person", multiple }, v, as());
	expect(to("Mia, Noah")).toEqual([MIA.id, NOAH.id]);
	expect(to("Mia, Kim")).toBeUndefined();
	expect(to("Mia, Noah", false)).toBeUndefined();
});

test("another type keeps the people, by account or by name", () => {
	const { m, as } = world();
	const task = m.addType("t-task", {
		name: "Task",
		properties: [
			{ id: "p_editor2", name: "Editor", kind: "person" },
			{ id: "p_team2", name: "Team", kind: "text" },
		],
	});
	const ix = as();
	const item = ix.live.find((i) => i.title === "Review")!;
	deleteType(m.writer, ix, "t-video", { mode: "type", target: task }, "");
	expect(m.get(item.id)!.props).toMatchObject({
		p_editor2: [NOAH.id],
		p_team2: "Mia Bergmann, Anna Roth",
	});
});
