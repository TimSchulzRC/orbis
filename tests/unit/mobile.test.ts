// The iPhone app's plain logic (apps/mobile/src/lib): what it makes of a typed server address,
// which checkbox a tap ticks, how its editor helps to write Markdown, what an entry's menu offers for
// the inbox and where a due date moves.
import { expect, test } from "bun:test";
import { initItem, setMeta, setProp } from "@orbis/core/model";
import { runSetup, SYS } from "@orbis/core/setup";
import * as Y from "yjs";
import { serverUrl } from "../../apps/mobile/src/lib/api";
import { dueOn } from "../../apps/mobile/src/lib/dates";
import { inboxMove } from "../../apps/mobile/src/lib/inbox";
import {
	closeLink,
	continueList,
	openLink,
	toggleLines,
	toggleTask,
	wrap,
	writeBody,
} from "../../apps/mobile/src/lib/text";
import { MemRepo } from "../support/helpers";

test("a server address: https unless http is typed, only scheme and host, from a link too", () => {
	expect(serverUrl("notes.example.org")).toBe("https://notes.example.org");
	expect(serverUrl(" Notes.Example.org/ ")).toBe("https://notes.example.org");
	expect(serverUrl("http://192.168.1.20:8480")).toBe("http://192.168.1.20:8480");
	expect(serverUrl("https://notes.example.org/#/join/abc")).toBe("https://notes.example.org");
	expect(serverUrl("")).toBe("");
});

test("a tap ticks the n-th checkbox as the page shows them, not one in a code block", () => {
	const body = [
		"- [ ] milk",
		"```",
		"- [ ] not a task",
		"```",
		"1. [x] bread",
		"> - [ ] quoted",
	].join("\n");
	expect(toggleTask(body, 0).split("\n")[0]).toBe("- [x] milk");
	expect(toggleTask(body, 1).split("\n")[4]).toBe("1. [ ] bread");
	expect(toggleTask(body, 2).split("\n")[5]).toBe("> - [x] quoted");
	expect(toggleTask(body, 1).split("\n")[2]).toBe("- [ ] not a task");
	expect(toggleTask(body, 3)).toBe(body);
	// a line that is not the item the page showed there stays
	expect(toggleTask(body, 0, "- [ ] bread")).toBe(body);
	expect(toggleTask(body, 0, "- [ ] milk").split("\n")[0]).toBe("- [x] milk");
	// a code fence inside a quote hides its lines too
	expect(toggleTask("> ```\n> - [ ] code\n> ```\n- [ ] real", 0, "- [ ] real")).toBe(
		"> ```\n> - [ ] code\n> ```\n- [x] real",
	);
});

test("nested checkboxes count in the order of the text, as the page numbers them", () => {
	const body = "- [ ] a\n  - [ ] a1\n- [ ] b";
	expect(toggleTask(body, 1, "- [ ] a1")).toBe("- [ ] a\n  - [x] a1\n- [ ] b");
	expect(toggleTask(body, 2, "- [ ] b")).toBe("- [ ] a\n  - [ ] a1\n- [x] b");
});

test("writing a page's text moves its changed time, as typing in the web app does", () => {
	const doc = new Y.Doc();
	initItem(doc, { title: "Alt", body: "vorher", created: 1000 });
	const repo = { change: (_id: string, fn: (d: Y.Doc) => void) => doc.transact(() => fn(doc)) };
	writeBody(repo, "x", "nachher");
	expect(doc.getText("body").toString()).toBe("nachher");
	expect(doc.getMap("meta").get("updated")).toBeGreaterThan(1000);
});

test("a menu checks off an entry in the inbox and puts an open one back, as the web app's does", () => {
	const m = new MemRepo();
	runSetup(m.writer, "de");
	const move = (id: string) => inboxMove(m.index().get(id)!, m.index());
	const task = m.add({ title: "Call Lena", type: SYS.task, inbox: 1000 });
	expect(move(task)).toBe(false);
	m.change(task, (d) => setMeta(d, { inbox: null }));
	expect(move(task)).toBe(true);
	// a loose note can be done with, too; a done task is out anyway
	expect(move(m.add({ title: "Thought" }))).toBe(false);
	m.change(task, (d) => setProp(d, "p_status", "st_done"));
	expect(move(task)).toBeNull();
});

/** "a|b" is the caret, "a<b>c" a selection. */
function at(marked: string) {
	const start = marked.search(/[|<]/);
	const end = marked.includes(">") ? marked.indexOf(">") - 1 : start;
	return { text: marked.replace(/[|<>]/g, ""), sel: { start, end } };
}
const show = (e: { text: string; sel: { start: number; end: number } } | null) =>
	e && e.sel.start === e.sel.end
		? `${e.text.slice(0, e.sel.start)}|${e.text.slice(e.sel.start)}`
		: e &&
			`${e.text.slice(0, e.sel.start)}<${e.text.slice(e.sel.start, e.sel.end)}>${e.text.slice(e.sel.end)}`;

test("Return goes on with a list, ends it on an empty item and leaves other text alone", () => {
	const enter = (marked: string) => {
		const { text, sel } = at(marked);
		return show(continueList(text, `${text.slice(0, sel.start)}\n${text.slice(sel.end)}`, sel));
	};
	expect(enter("- milk|")).toBe("- milk\n- |");
	expect(enter("  - [x] milk|\nend")).toBe("  - [x] milk\n  - [ ] |\nend");
	expect(enter("9. a|b")).toBe("9. a\n10. |b");
	expect(enter("- milk\n- |")).toBe("- milk\n\n|");
	expect(enter("plain|")).toBeNull();
	// a pasted text with a line break is not the Return key
	expect(continueList("- a", "- a\nb", { start: 3, end: 3 })).toBeNull();
});

test("the editor's buttons turn lines into checkboxes, lists and headings and back", () => {
	const as = (marked: string, kind: "task" | "bullet" | "heading") => {
		const { text, sel } = at(marked);
		return show(toggleLines(text, sel, kind));
	};
	expect(as("a\nmi|lk\nb", "task")).toBe("a\n- [ ] mi|lk\nb");
	expect(as("- [ ] mi|lk", "task")).toBe("mi|lk");
	expect(as("- mi|lk", "heading")).toBe("## mi|lk");
	expect(as("<a\n\nb>", "bullet")?.replace(/[<>]/g, "")).toBe("- a\n\n- b");
	expect(show(wrap("a b c", { start: 2, end: 3 }, "**"))).toBe("a **<b>** c");
	expect(show(wrap("a **b** c", { start: 4, end: 5 }, "**"))).toBe("a <b> c");
});

test("a link is written from its first letters", () => {
	const { text, sel } = at("see [[Kit|]] now");
	const open = openLink(text, sel.start);
	expect(open).toEqual({ start: 4, query: "Kit" });
	expect(show(closeLink(text, sel.start, open!.start, "Kitchen"))).toBe("see [[Kitchen]]| now");
	expect(openLink("see [[Kitchen]] now", 17)).toBeNull();
});

test("another due date keeps a time and moves a range as a whole", () => {
	const day = "2026-12-28";
	expect(dueOn(undefined, day)).toBe(day);
	expect(dueOn("2026-12-01T09:00", day)).toBe("2026-12-28T09:00");
	expect(dueOn("2026-12-01T09:00/2026-12-20", day, true)).toBe("2026-12-09T09:00/2026-12-28");
	expect(dueOn("/2026-12-20T18:00", day, true)).toBe("/2026-12-28T18:00");
	// due at its end: one without gets it, a start after that day goes
	expect(dueOn(undefined, day, true)).toBe("/2026-12-28");
	expect(dueOn("2026-12-01/", day, true)).toBe("2026-12-01/2026-12-28");
	expect(dueOn("2027-01-10/", day, true)).toBe("/2026-12-28");
});
