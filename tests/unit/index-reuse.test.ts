// An index made from the one before gives the same answers as one made from scratch.
import { expect, test } from "bun:test";
import { Index } from "@orbis/core/graph";
import {
	type Item,
	META_TYPE,
	replaceBody,
	setMember,
	setMeta,
	setPlace,
	setRel,
	touch,
} from "@orbis/core/model";
import { MemRepo } from "../support/helpers";

/** Same numbers on every run, so a failure can be repeated. */
function random(seed: number) {
	let x = seed;
	return (n: number) => {
		x = (x * 1103515245 + 12345) % 2147483648;
		return Math.floor((x / 2147483648) * n);
	};
}

/** Everything an index derives from the entries. */
function answers(ix: Index) {
	return {
		types: [...ix.types.keys()].map((t) => [t, ix.itemsOfType(t).map((i) => i.id)]),
		entries: ix.live.map((i: Item) => ({
			id: i.id,
			parent: ix.parentOf(i.id),
			cycle: ix.cycleParentOf(i.id),
			children: ix.childrenOf(i.id),
			below: [...ix.descendants(i.id)],
			byTitle: ix.resolveTitle(i.title),
			target: ix.linkTarget(i),
			backlinks: ix.backlinks(i.id),
			mentions: ix.mentions(i),
		})),
	};
}

test("after any change the reused index equals a new one", () => {
	const pick = random(7);
	const m = new MemRepo();
	m.addType("T", { name: "Task", icon: "circle", color: "gray", properties: [] });
	const ids = Array.from({ length: 12 }, (_, n) =>
		m.add({ id: `n${n}`, title: `Note ${n % 9}`, body: `see [[Note ${(n + 1) % 9}]]` }),
	);
	let ix = new Index(m.records());
	answers(ix); // everything derived, so there is something to reuse
	const id = () => ids[pick(ids.length)]!;
	const changes: ((x: string) => void)[] = [
		(x) => m.change(x, (d) => replaceBody(d, `text ${pick(99)} [[Note ${pick(9)}]]`)),
		(x) => m.change(x, (d) => d.getText("body").insert(0, "typed ")),
		(x) => m.change(x, (d) => setMeta(d, { title: `Note ${pick(20)}` })),
		(x) => m.change(x, (d) => setPlace(d, pick(4) ? id() : null)),
		(x) => m.change(x, (d) => setMember(d, "refs", id(), pick(2) === 0)),
		(x) => m.change(x, (d) => setRel(d, "rel", id(), pick(2) === 0)),
		(x) => m.change(x, (d) => setMeta(d, { deleted: pick(3) ? null : true })),
		(x) => m.change(x, (d) => setMeta(d, { type: pick(2) ? "T" : null })),
		(x) => m.change(x, (d) => touch(d, Date.now() + pick(1e6))),
	];
	const records = m.records();
	for (let n = 0; n < 2400; n++) {
		const x = id();
		changes[pick(changes.length)]!(x);
		records.set(x, m.get(x)!); // as a replica does: only the changed record is a new object
		ix = new Index(records, ix);
		// often little of an index is asked for before the next change; the server asks for an account
		const read = pick(2) ? ix.as("u") : ix;
		const asked = pick(4);
		if (asked === 0) read.backlinks(x);
		if (asked === 1) read.resolveTitle(m.get(x)!.title);
		if (asked === 2) expect(answers(read)).toEqual(answers(new Index(records)));
	}
	expect(ix.types.get("T")?.type).toBe(META_TYPE);
});

test("backlinks follow the last changed of two entries with one title, also after a rename elsewhere", () => {
	const m = new MemRepo();
	for (const [id, title, body] of [
		["a", "Plan"],
		["b", "Plan"],
		["src", "", "[[Plan]]"],
		["c", "Note"],
		["d", "Note"],
	])
		m.add({ id, title, body, updated: id === "b" ? 2 : 1 });
	const records = m.records();
	let ix = new Index(records);
	const change = (id: string, fn: Parameters<typeof m.change>[1]) => {
		m.change(id, fn);
		records.set(id, m.get(id)!);
		ix = new Index(records, ix);
	};
	expect(ix.backlinks("b")).toHaveLength(1);
	change("c", (d) => setMeta(d, { title: "Other" }));
	expect(ix.as("u").backlinks("b")).toHaveLength(1); // nothing else is asked for
	change("a", (d) => touch(d));
	expect(ix.as("u").backlinks("b")).toHaveLength(0);
	expect(ix.as("u").backlinks("a")).toHaveLength(1);
});
