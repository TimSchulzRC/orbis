// Comments: whom they reach and for how long, that they are no change of the entry, and that a
// passage stays found while the text around it changes.
import { afterAll, beforeEach, expect, test } from "bun:test";
import {
	addComment,
	closeThread,
	deleteComment,
	findPassage,
	threadsOf,
} from "@orbis/core/comments";
import { inboxReason } from "@orbis/core/inbox";
import { withMentions } from "@orbis/core/mentions";
import { PEOPLE_ID, replaceBody, setPeople } from "@orbis/core/model";
import { checkOff, isInInbox, putOff } from "@orbis/core/placement";
import { writeProp } from "@orbis/core/traits";
import type { Ops } from "@orbis/server/ops";
import { activity } from "@orbis/server/ops/activity";
import { get } from "@orbis/server/ops/read";
import type { Store } from "@orbis/server/store";
import * as Y from "yjs";
import { removeTempDirs } from "../support/helpers";
import { type Agent, ANNA, setupStore, TIM } from "../support/store";

afterAll(removeTempDirs);

const [TIM_ID, ANNA_ID] = ["u1", "u2"];
let s: Store;
let ops: Ops;
let agent: Agent; // works for Tim
let id: string;

beforeEach(() => {
	({ s, ops, agent } = setupStore("orbis-comments-"));
	s.change(PEOPLE_ID, "system:members", (d) =>
		setPeople(d, [
			{ id: TIM_ID, name: "Tim Berger" },
			{ id: ANNA_ID, name: "Anna Roth" },
		]),
	);
	const body = "The intro is far too long. The rest is fine. Then comes the offer.";
	id = agent.create({ title: "Script", type: "Task", body }).id;
});

const doc = (fn: Parameters<Store["change"]>[2]) => {
	s.change(id, ANNA, fn);
	s.flush();
};
const now = () => s.records.get(id)!;
const lies = (me: string) => {
	const ix = s.index().as(me);
	return isInInbox(ix.get(id)!, ix);
};
const reason = (me: string) => {
	const ix = s.index().as(me);
	return inboxReason(ix.get(id)!, ix);
};

test("whom a comment names finds the entry in their inbox, and so does whoever is answered", () => {
	const before = get(ops, id);
	agent.comment({ ref: id, text: "@Anna can you cut this?", about: "far too long" });
	const [thread] = threadsOf(s.records.get(id)!);
	expect(thread!.first.text).toBe("[@Anna Roth](person:u2) can you cut this?");
	expect(reason(ANNA_ID)).toMatchObject({
		why: "mentioned",
		person: { name: "Tim Berger" },
		agent: "claude-code",
	});
	expect(lies(TIM_ID)).toBe(false);

	const done = (d: Parameters<typeof checkOff>[0]) => {
		const ix = s.index().as(ANNA_ID);
		checkOff(d, ix.get(id)!, ix);
	};
	doc(done);
	expect(lies(ANNA_ID)).toBe(false);
	let answer = "";
	doc((d) => {
		answer = addComment(d, { by: ANNA, text: "Done", to: thread!.id });
	});
	expect(reason(TIM_ID)).toMatchObject({ why: "answered", person: { name: "Anna Roth" } });
	expect(lies(ANNA_ID)).toBe(false); // her own words
	expect(() => agent.comment({ ref: id, delete: answer })).toThrow("by Anna");

	// said about the entry, not a change of it
	expect(get(ops, id)).toMatchObject({ version: before.version, updated: before.updated });
	// what is no longer there to read is no reason
	doc((d) => deleteComment(d, answer));
	expect(lies(TIM_ID)).toBe(false);
});

test("a done entry comes back into the inbox only for what is said after that", () => {
	const at = Date.now();
	const say = (text: string, when: number) =>
		doc((d) => addComment(d, { by: ANNA, text: withMentions(text, s.index().members()) }, when));
	say("@Tim a question", at);
	expect(lies(TIM_ID)).toBe(true);
	const schema = s.index().schemaOf(s.records.get(id))!;
	doc((d) => writeProp(d, schema, "p_status", "st_done", s.index().as(ANNA_ID), at + 1));
	expect(lies(TIM_ID)).toBe(false);
	// an agent sets the status and asks in one call: the same moment
	say("@Tim is it really done?", at + 1);
	expect(lies(TIM_ID)).toBe(true);
});

test("what happens on two devices at the same time loses nothing that was said", () => {
	const first = agent.comment({ ref: id, text: "@Anna one" }) && Object.keys(now().comments!)[0]!;
	/** Each on their own copy, then both arrive. */
	const both = (...changes: ((d: Y.Doc) => void)[]) => {
		const was = Y.encodeStateAsUpdate(s.getDoc(id));
		const copies = changes.map((change) => {
			const copy = new Y.Doc();
			Y.applyUpdate(copy, was);
			change(copy);
			return Y.encodeStateAsUpdate(copy);
		});
		doc((d) => {
			for (const copy of copies) Y.applyUpdate(d, copy);
		});
	};
	let second = "";
	const says = (d: Y.Doc) => {
		second = addComment(d, { by: TIM, text: "[@Anna Roth](person:u2) two" });
	};
	const anna = s.index().as(ANNA_ID);
	both((d) => checkOff(d, now(), anna), says);
	expect(reason(ANNA_ID)?.comment?.id).toBe(second);
	both((d) => putOff(d, now(), Date.now() + 60_000, anna), says);
	expect(reason(ANNA_ID)?.comment?.id).toBe(second);
	expect(lies(ANNA_ID)).toBe(true);
	// the last one gone, the one before still waits
	doc((d) => deleteComment(d, second));
	expect(lies(ANNA_ID)).toBe(false); // put off
	expect(reason(ANNA_ID)?.comment?.id).not.toBe(second);

	const talk = () => threadsOf(now()).find((t) => t.id === first);
	both(
		(d) => closeThread(d, first, true),
		(d) => deleteComment(d, first),
	);
	expect(talk()).toBeUndefined();
});

test("a conversation can be closed when its first comment is gone, and its end can be told", () => {
	agent.comment({ ref: id, text: "One" });
	const [first] = Object.keys(now().comments!);
	let answer = "";
	doc((d) => {
		answer = addComment(d, { by: ANNA, text: "Two", to: first });
		d.getMap("comments").delete(first!);
	});
	agent.comment({ ref: id, answer_to: first, closed: true });
	expect(threadsOf(now())[0]!.closed).toBeDefined();
	doc((d) => addComment(d, { by: ANNA, text: "Three", to: first }));
	expect(threadsOf(now())[0]!.closed).toBeUndefined();

	const { id: other } = agent.create({ title: "Other", type: "Task" });
	agent.comment({ ref: other, text: "Asked" });
	const [asked] = Object.keys(s.records.get(other)!.comments!);
	s.change(other, ANNA, (d) => {
		answer = addComment(d, { by: ANNA, text: "Answered", to: asked });
	});
	s.flush();
	agent.comment({ ref: other, delete: asked });
	s.change(other, ANNA, (d) => deleteComment(d, answer));
	s.flush();
	expect(s.records.get(other)!.comments).toBeUndefined();
	expect(activity(ops, { since: "2020-01-01" })).toContain('comment deleted: "Answered"');
});

test("an agent names whom it writes about, not what the text had already", () => {
	const plain =
		"- [ ] Ask @Anna first.\n\n```\nnpm i @anna/ui\n@Anna\n```\n\n[to @Anna](https://example.org)";
	doc((d) => replaceBody(d, `${plain}\n\nEnd.`));
	agent.update(id, { old_text: "End.", new_text: "The end." });
	agent.update(id, { old_text: "[ ] Ask", new_text: "[x] Ask" });
	const ticked = plain.replace("[ ]", "[x]");
	expect(now().body).toBe(`${ticked}\n\nThe end.`);
	agent.update(id, { old_text: "The end.", new_text: "See @anna/ui and @anna.com. The end." });
	expect(now().body).toContain("See @anna/ui and @anna.com.");
	expect(lies(ANNA_ID)).toBe(false);
	agent.update(id, { old_text: "The end.", new_text: "@Anna, read it. `@Anna`" });
	expect(now().body).toEndWith("[@Anna Roth](person:u2), read it. `@Anna`");
	expect(lies(ANNA_ID)).toBe(true);
	// named again, after she checked it off
	doc((d) => checkOff(d, now(), s.index().as(ANNA_ID)));
	agent.update(id, { body: "@Anna, the second thing.", body_mode: "append" });
	expect(reason(ANNA_ID)).toMatchObject({ why: "mentioned" });
});

test("a passage moves with the text and is gone with its words; an agent names it by them", () => {
	const about = "far too long";
	expect(() => agent.comment({ ref: id, text: "Hm", about: "The" })).toThrow("3 times");
	agent.comment({ ref: id, text: "Cut it", about });
	const at = () => {
		const { passage } = threadsOf(s.records.get(id)!)[0]!.first;
		let found: ReturnType<typeof findPassage>;
		doc((d) => {
			found = findPassage(d.getText("body"), passage!);
		});
		return found && s.records.get(id)!.body.slice(found.from, found.to);
	};
	doc((d) => d.getText("body").insert(0, "Draft: "));
	expect(at()).toBe(about);
	doc((d) => d.getText("body").insert(24, "much "));
	expect(at()).toBe("far much too long");
	// written anew around it by somebody else, it is found by its words
	doc((d) => replaceBody(d, "All new: far too long, still."));
	expect(at()).toBe(about);
	doc((d) => replaceBody(d, "Nothing of it."));
	expect(at()).toBeUndefined();

	// a piece of it stands where it was, the whole of it further down
	const offer = "The offer ends on Friday.";
	doc((d) => replaceBody(d, `${offer}\n\nBye.`));
	agent.comment({ ref: id, text: "Which one?", about: offer });
	doc((d) => replaceBody(d, `Then a new paragraph.\n\n${offer}\n\nSee you.`));
	expect(at()).toBe(offer);

	// of a long one only the ends are kept, and it is found by them
	const long = Array.from({ length: 900 }, (_, i) => `word${i} 🟢`).join(" ");
	doc((d) => replaceBody(d, `${long}\n\nBye.`));
	agent.comment({ ref: id, text: "Too much", about: long });
	expect(threadsOf(now())[0]!.first.passage!.words.length).toBeLessThan(2100);
	expect(at()).toBe(long);
	doc((d) => replaceBody(d, `Before it. ${long}`));
	expect(at()).toBe(long);
});
