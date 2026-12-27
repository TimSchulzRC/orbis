import { afterAll, expect, jest, spyOn, test } from "bun:test";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { drawingFence } from "@orbis/core/drawing";
import {
	type Item,
	initItem,
	initType,
	META_TYPE,
	metaMap,
	PERSONAL as P,
	PEOPLE_ID,
	SETTINGS_ID,
} from "@orbis/core/model";
import { type ServerMsg, toB64 } from "@orbis/core/protocol";
import { searchIds } from "@orbis/core/search";
import { AreaError, COMPACT_AFTER_ROWS, Store } from "@orbis/server/store";
import { type Conn, Workspace } from "@orbis/server/workspace";
import type { ServerWebSocket } from "bun";
import * as Y from "yjs";
import { docUpdate, removeTempDirs, tempDir } from "../support/helpers";

afterAll(removeTempDirs);

const tmp = () => tempDir("orbis-sync-");

test("a server restored from an older backup is detected even after another device synced first", () => {
	const dir = tmp();
	const server = new Store(dir);
	server.applyRemote("a", docUpdate({ id: "a", title: "A" }), "web:laptop");
	// Backup of the server at seq 1.
	const backup = tmp();
	server.db.exec(`VACUUM INTO '${join(backup, "orbis.db")}'`);
	// The phone pushes and remembers the server's cursor (seq 2 + id of that row).
	server.applyRemote("b", docUpdate({ id: "b", title: "B" }), "web:phone");
	const phone = { since: server.log.seq, sinceId: server.log.last(P).uid };
	const serverId = server.serverId;
	expect(phone.since).toBe(2);
	expect(server.log.knowsCursor(P, phone.since, phone.sinceId)).toBe(true);
	server.flush();
	server.db.close();

	// The server is restored from the backup; the laptop syncs first and pushes seq back to 2.
	const restored = new Store(backup);
	expect(restored.serverId).toBe(serverId);
	expect(restored.log.seq).toBe(1);
	restored.applyRemote("c", docUpdate({ id: "c", title: "C" }), "web:laptop");
	expect(restored.log.seq).toBe(2);
	// seq alone looks fine (2 is not beyond the log), but the row there is another one.
	expect(restored.log.knowsCursor(P, phone.since, phone.sinceId)).toBe(false);
	// The laptop's own cursor is valid, and so is any position the backup still holds.
	expect(restored.log.knowsCursor(P, restored.log.seq, restored.log.last(P).uid)).toBe(true);
	const row1 = restored.db.query("SELECT uid FROM updates WHERE seq = 1").get() as { uid: string };
	expect(restored.log.knowsCursor(P, 1, row1.uid)).toBe(true);
	// A cursor beyond the log is a reset as before; a fresh replica (0) never is.
	expect(restored.log.knowsCursor(P, 5, "x")).toBe(false);
	expect(restored.log.knowsCursor(P, 0)).toBe(true);
});

test("a change that changes nothing is not logged, also in a document where values were replaced", () => {
	const s = new Store(tmp());
	const id = s.create({ title: "A" }, "web:x");
	const title = (to: string) =>
		s.change(id, "web:x", (d) => {
			if (metaMap(d).get("title") !== to) metaMap(d).set("title", to);
		});
	title("B");
	const { seq } = s.log;
	title("B");
	expect(s.log.seq).toBe(seq);
	title("C");
	expect(s.log.seq).toBe(seq + 1);
});

test("log rows keep their ids across restarts", () => {
	const dir = tmp();
	const s = new Store(dir);
	s.applyRemote("a", docUpdate({ id: "a", title: "A" }), "web:x");
	expect(s.log.seq).toBe(1);
	s.applyRemote("b", docUpdate({ id: "b", title: "B" }), "web:x");
	const ids = s.db.query("SELECT uid FROM updates ORDER BY seq").values().flat() as string[];
	expect(new Set(ids).size).toBe(2);
	s.flush();
	s.db.close();
	const again = new Store(dir);
	expect(again.log.last(P).uid).toBe(ids[1]!);
	expect(again.log.knowsCursor(P, 1, ids[0])).toBe(true);
});

test("a re-sent outbox item does not create a new log row", () => {
	const s = new Store(tmp());
	const u = docUpdate({ id: "a", title: "A" });
	s.applyRemote("a", u, "web:x");
	const last = s.log.last(P);
	s.applyRemote("a", u, "web:x");
	expect(s.log.last(P)).toEqual(last);
});

test("timestamps from a device clock far in the future are capped by the server", () => {
	const s = new Store(tmp());
	const d = new Y.Doc({ guid: "a" });
	const future = Date.now() + 3 * 864e5;
	d.transact(() => {
		initItem(d, { title: "Clock wrong", created: future, updated: future });
		d.getArray("updates").push([{ id: "u1", at: future, text: "x", by: "you" }]);
	});
	s.applyRemote("a", Y.encodeStateAsUpdate(d), "web:x");
	s.flush();
	const r = s.records.get("a")!;
	expect(r.created).toBeLessThanOrEqual(Date.now());
	expect(r.updated).toBeLessThanOrEqual(Date.now());
	expect(r.updates[0]!.at).toBeLessThanOrEqual(Date.now());
	// a little ahead (under 10 minutes) is left alone
	const soon = Date.now() + 60_000;
	const d2 = new Y.Doc({ guid: "b" });
	d2.transact(() => initItem(d2, { title: "Just ahead", created: soon }));
	s.applyRemote("b", Y.encodeStateAsUpdate(d2), "web:x");
	s.flush();
	expect(s.records.get("b")!.created).toBe(soon);
});

test("old log rows fold into one row per document; sync and loading still see everything", () => {
	const dir = tmp();
	const s = new Store(dir);
	s.applyRemote("a", docUpdate({ id: "a", title: "A" }), "web:x");
	for (let i = 0; i < 5; i++) s.change("a", "web:x", (d) => d.getText("body").insert(0, `${i}`));
	const folded = { since: s.log.seq, sinceId: s.log.last(P).uid };
	s.change("a", "web:x", (d) => d.getText("body").insert(0, "x"));
	const kept = { since: s.log.seq, sinceId: s.log.last(P).uid }; // a's newest old row: its seq and uid stay
	s.applyRemote("b", docUpdate({ id: "b", title: "B" }), "web:x");
	s.change("a", "web:x", (d) => d.getText("body").insert(0, "y"));
	s.flush();
	const last = s.log.last(P);
	const old = s.db.query("SELECT seq FROM updates WHERE seq <= ?").all(kept.since).length;
	s.db.query("UPDATE updates SET ts = 0 WHERE seq <= ?").run(kept.since);

	expect(s.compact()).toBe(old - 1);
	expect(s.db.query("SELECT COUNT(*) AS n FROM updates").get()).toEqual({ n: 3 });
	expect(s.log.last(P)).toEqual(last);
	expect(s.log.knowsCursor(P, kept.since, kept.sinceId)).toBe(true);
	expect(s.log.knowsCursor(P, folded.since, folded.sinceId)).toBe(false); // gone: the replica resets
	expect(s.docsSince(P, kept.since).sort()).toEqual(["a", "b"]);
	expect(s.compact()).toBe(0);
	s.db.close();
	const again = new Store(dir);
	expect(again.getDoc("a").getText("body").toString()).toBe("yx43210");
	expect(again.records.get("b")?.title).toBe("B");
});

test("the log compacts itself after enough writes, without a timer", async () => {
	const s = new Store(tmp());
	s.applyRemote("a", docUpdate({ id: "a", title: "A" }), "web:x");
	for (let i = 0; i < 3; i++) s.change("a", "web:x", (d) => d.getText("body").insert(0, "o"));
	s.db.query("UPDATE updates SET ts = 0").run();
	while (s.log.seq < COMPACT_AFTER_ROWS)
		s.change("a", "web:x", (d) => d.getText("body").insert(0, "n"));
	const rows = () => (s.db.query("SELECT COUNT(*) AS n FROM updates").get() as { n: number }).n;
	expect(rows()).toBe(COMPACT_AFTER_ROWS);
	for (let i = 0; i < 100 && rows() === COMPACT_AFTER_ROWS; i++) await Bun.sleep(5); // the next tick, later under load
	expect(rows()).toBe(COMPACT_AFTER_ROWS - 3); // the four old rows are one now
}, 30_000); // 10,000 writes: about a second here, several on a busy CI machine

test("compaction never splits a step, even where steps interleave", () => {
	const s = new Store(tmp());
	s.applyRemote("a", docUpdate({ id: "a", title: "A" }), "web:x");
	s.applyRemote("b", docUpdate({ id: "b", title: "B" }), "web:x");
	// rows: B A B | A  – keeping A whole moves the cut before its first row, which splits B
	for (const [doc, step] of [
		["b", "sB"],
		["a", "sA"],
		["b", "sB"],
		["a", "sA"],
	] as const)
		s.applyRemote(
			doc,
			docUpdate({ id: doc, title: doc + Math.random() }),
			"web:x",
			undefined,
			step,
		);
	const lastOld = s.log.seq - 1;
	s.db.query("UPDATE updates SET ts = 0 WHERE seq <= ?").run(lastOld);
	s.compact();
	const steps = s.db
		.query(
			"SELECT step, COUNT(*) AS n FROM updates WHERE step IS NOT NULL GROUP BY step ORDER BY step",
		)
		.all();
	expect(steps).toEqual([
		{ step: "sA", n: 2 },
		{ step: "sB", n: 2 },
	]);
});

test("server log: every row has its area; cursors and catch-up per area; areas never mix", () => {
	const s = new Store(tmp());
	s.applyRemote("p1", docUpdate({ id: "p1", title: "p1" }), "web:x");
	s.applyRemote(
		"t1",
		docUpdate({ id: "t1", title: "t1", area: "team-a" }),
		"web:x",
		undefined,
		undefined,
		"team-a",
	);
	const rows = s.db.query("SELECT doc, area FROM updates ORDER BY seq").all() as {
		doc: string;
		area: string;
	}[];
	expect(rows).toEqual([
		{ doc: "p1", area: P },
		{ doc: "t1", area: "team-a" },
	]);
	expect(s.docsSince(P, 0)).toEqual(["p1"]);
	expect(s.docsSince("team-a", 0)).toEqual(["t1"]);
	expect(s.log.last(P).seq).toBe(1);
	// the personal cursor at seq 1 is valid; the team's row is no personal cursor
	expect(s.log.knowsCursor(P, 1, s.log.last(P).uid)).toBe(true);
	expect(s.log.knowsCursor(P, 2, s.log.last("team-a").uid)).toBe(false);
	// a change for a personal document sent as the team's is refused
	expect(() =>
		s.applyRemote(
			"p1",
			docUpdate({ id: "p1", title: "p1" }),
			"web:x",
			undefined,
			undefined,
			"team-a",
		),
	).toThrow(AreaError);
});

/** Values no field expects. The first can't be made a string or a number. */
const JUNK = [{ toString: 1, valueOf: 1 }, 10n, Number.NaN, 1e300, null, 5, "x", new Uint8Array(2)];
const FIELDS: Record<string, string> = {
	meta: "title pinned home created updated createdBy source done later inbox suggestion",
	parents: "good",
	props: "p",
	extra: "x",
	rels: "p",
	tags: "t",
	refs: "good a b",
	schema: "name plural pos tree icon color description capabilities properties",
	tabs: "a b",
	file: "hash name mime filetype size text thumb extracted history",
	op: "action label payload",
	settings: "setupLang format icon filesPos",
	people: "u1 u2",
	inboxes: "u1 u2",
	comments: "a b",
	closed: "a",
	said: "a",
};
/** A document of that kind with `v` in every field, or in every field of what a field holds. */
function junkDoc(kind: Item["kind"], type: string | undefined, v: unknown) {
	const d = new Y.Doc();
	d.transact(() => {
		initItem(d, { kind, type, body: drawingFence("d") });
		for (const [map, keys] of Object.entries(FIELDS))
			for (const k of keys.split(" ")) d.getMap<unknown>(map).set(k, v);
		const entry = { id: "u", at: v, text: v, by: v };
		// a list of Yjs takes no bigint by itself
		d.getArray<unknown>("updates").push(typeof v === "bigint" ? [entry] : [v, entry]);
		const remark = { at: 1, by: "x", text: "t", to: "toString", passage: v };
		d.getMap<unknown>("comments").set("c", remark);
		d.getMap<unknown>("said").set("c", { ...remark, to: "u1", comment: v });
		const part = (fields: Record<string, unknown>) => new Y.Map(Object.entries(fields));
		const element = { id: "e", type: "text", version: 1, versionNonce: 1, index: "a0", text: v };
		const elements = { a: element, b: { ...element, version: v }, c: { ...element, index: v } };
		d.getMap<unknown>("drawings").set(
			"d",
			part({ elements: part(elements), files: part({ f: v }), state: part({ gridSize: v }) }),
		);
	});
	return Y.encodeStateAsUpdate(d);
}

test("whatever a device stores, the server goes on and opens the workspace again", () => {
	const dir = tmp();
	const members = () => [{ id: "u1", name: "Mia" }];
	const w = new Workspace(dir, members);
	const s = w.store;
	s.applyRemote("good", docUpdate({ title: "Good" }), "web:x");
	const type = new Y.Doc();
	const p = { id: "p", name: "P", kind: "text" as const };
	const log = spyOn(console, "error"); // a flush that fails only logs it
	type.transact(() => initType(type, { name: "Card", properties: [p] }));
	s.applyRemote("card", Y.encodeStateAsUpdate(type), "web:x");
	for (const [n, one] of JUNK.entries()) {
		const all = { id: one, name: one, kind: one, sort: one, at: one, text: one, k: one, v: one };
		const nested = {
			a: {
				...all,
				name: "A",
				options: [
					one,
					{ ...all, name: "O", id: "o", sets: one },
					{ ...all, name: "O", id: "p", sets: all },
				],
				computed: one,
				mirror: all,
			},
		};
		for (const [m, v] of [one, [one], all, nested].entries()) {
			s.applyRemote(`note${n}${m}`, junkDoc("note", "card", v), "web:x");
			s.applyRemote(`type${n}${m}`, junkDoc("note", META_TYPE, v), "web:x");
			s.applyRemote(`file${n}${m}`, junkDoc("file", undefined, v), "web:x");
			s.applyRemote(`op${n}${m}`, junkDoc("op", undefined, v), "web:x");
			s.applyRemote(SETTINGS_ID, junkDoc("settings", undefined, v), "web:x");
			s.applyRemote(PEOPLE_ID, junkDoc("people", undefined, v), "web:x");
			s.flush();
			s.index().backlinks("good");
			s.index().members();
		}
	}
	w.shut();
	expect(log).not.toHaveBeenCalled();
	log.mockRestore();
	const again = new Workspace(dir, members);
	again.store.flush();
	expect(again.store.index().members()).toEqual(members());
	expect(searchIds(again.store.searchIndex, "good")).toContain("good");
	expect(existsSync(join(dir, "vault/Eingang/Good.md"))).toBe(true); // the mirror read every document
	again.shut();
}, 20_000); // hundreds of documents: about two seconds here, more on a busy machine

test("a title too long for a file name does not keep the workspace from opening", () => {
	const dir = tmp();
	const w = new Workspace(dir, () => []);
	w.store.applyRemote("long", docUpdate({ title: "\u6f22".repeat(120) }), "web:x");
	w.shut();
	const log = spyOn(console, "error").mockImplementation(() => undefined);
	const again = new Workspace(dir, () => []);
	expect(again.store.records.has("long")).toBe(true);
	expect(log).toHaveBeenCalledTimes(1);
	log.mockRestore();
	again.shut();
});

/** The database may not grow any more, as on a full disk. Returns what makes room again. */
function fillDisk({ db }: Store): () => void {
	const { page_count } = db.query("PRAGMA page_count").get() as { page_count: number };
	db.exec(`PRAGMA max_page_count = ${page_count}`);
	const log = spyOn(console, "error").mockImplementation(() => undefined);
	return () => {
		db.exec("PRAGMA max_page_count = 1000000");
		log.mockRestore();
	};
}
const LONG = "long ".repeat(20_000);

test("an edit a full disk can't take is not acked, and is there once the device sends it again", () => {
	const dir = tmp();
	const w = new Workspace(dir, () => []);
	const connect = () => {
		const got: ServerMsg[] = [];
		const close = jest.fn();
		const data = { origin: "web:x", areas: new Set() };
		const ws = { data, close, send: (m: string) => got.push(JSON.parse(m)) };
		w.conns.add(ws as unknown as ServerWebSocket<Conn>);
		w.message(ws as unknown as ServerWebSocket<Conn>, { t: "hello", area: P, since: 0 });
		return { ws: ws as unknown as ServerWebSocket<Conn>, close, last: () => got.at(-1) };
	};
	const phone = connect();
	const laptop = connect();
	const u = toB64(docUpdate({ title: "A", body: LONG }));
	const push = () => w.message(phone.ws, { t: "push", area: P, items: [{ k: "k1", d: "a", u }] });
	const makeRoom = fillDisk(w.store);
	push();
	expect(phone.last()).toMatchObject({ t: "ack", keys: [] });
	expect(phone.close).toHaveBeenCalled(); // it connects again and sends what was not acked
	makeRoom();
	push();
	expect(phone.last()).toMatchObject({ t: "ack", keys: ["k1"] });
	expect(laptop.last()).toMatchObject({ t: "updates", items: [{ d: "a", u }] });
	w.shut();
	const again = new Store(dir);
	expect(again.records.get("a")?.body).toBe(LONG);
	again.db.close();
});

test("a call a full disk can't take leaves nothing behind, and later edits are kept", () => {
	const dir = tmp();
	const s = new Store(dir);
	s.create({ title: "A" }, "agent:x", { id: "a" });
	const write = (id: string, text: string) =>
		s.change(id, "agent:x", (d) => d.getText("body").insert(0, text));
	const makeRoom = fillDisk(s);
	const call = () =>
		s.atomic(() => {
			write("a", "first ");
			write("a", LONG);
		});
	expect(call).toThrow("full");
	expect(() => write("a", LONG)).toThrow("full");
	expect(s.records.get("a")?.body).toBe("");
	makeRoom();
	write("a", "later");
	s.close(); // before the flush: the next start reads the log
	const again = new Store(dir);
	expect(again.records.get("a")?.body).toBe("later");
	again.db.close();
});

test("what a full disk keeps from being saved is saved later, once", () => {
	jest.useFakeTimers();
	const dir = tmp();
	const s = new Store(dir);
	const told: string[] = [];
	s.on({ event: (e) => told.push(`${e.kind} ${e.title}`) });
	s.applyRemote("a", docUpdate({ title: "A", body: LONG }), "web:x");
	const makeRoom = fillDisk(s);
	jest.advanceTimersByTime(1000);
	expect(s.records.get("a")?.title).toBe("A"); // reads see it
	expect(told).toEqual([]);
	makeRoom();
	s.applyRemote("b", docUpdate({ title: "B" }), "web:x");
	jest.advanceTimersByTime(10_000);
	jest.useRealTimers();
	expect(told).toEqual(["created A", "created B"]);
	expect(s.events.list()).toHaveLength(2);
	s.db.close();
	const again = new Store(dir);
	expect([...again.records.keys()].sort()).toEqual(["a", "b"]);
	again.db.close();
});
