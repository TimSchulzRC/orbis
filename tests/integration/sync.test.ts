import { afterAll, expect, test } from "bun:test";
import { join } from "node:path";
import { initItem, metaMap, PERSONAL as P } from "@orbis/core/model";
import { AreaError, COMPACT_AFTER_ROWS, Store } from "@orbis/server/store";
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
