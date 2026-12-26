// Comments: whom they reach and for how long, that they are no change of the entry, and that a
// passage stays found while the text around it changes.
import { afterAll, beforeEach, expect, test } from "bun:test";
import { addComment, deleteComment, findPassage, threadsOf } from "@orbis/core/comments";
import { inboxReason } from "@orbis/core/inbox";
import { withMentions } from "@orbis/core/mentions";
import { PEOPLE_ID, setPeople } from "@orbis/core/model";
import { checkOff, isInInbox } from "@orbis/core/placement";
import { writeProp } from "@orbis/core/traits";
import type { Ops } from "@orbis/server/ops";
import { get } from "@orbis/server/ops/read";
import type { Store } from "@orbis/server/store";
import { removeTempDirs } from "../support/helpers";
import { type Agent, ANNA, setupStore } from "../support/store";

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
	say("@Tim is it really done?", at + 2);
	expect(lies(TIM_ID)).toBe(true);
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
	doc((d) => d.getText("body").delete(20, 17));
	expect(at()).toBeUndefined();
});
