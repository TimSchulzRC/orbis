// The server keeps only documents in use in memory. A document let go is reloaded from snapshot + log
// and must behave as before.
import { afterAll, expect, spyOn, test } from "bun:test";
import { statSync } from "node:fs";
import { join } from "node:path";
import { PERSONAL as P, readItem } from "@orbis/core/model";
import { searchIds } from "@orbis/core/search";
import { versionOf } from "@orbis/server/ops/version";
import { AreaError, Store } from "@orbis/server/store";
import { undoStep } from "@orbis/server/undo";
import * as Y from "yjs";
import { docUpdate, removeTempDirs, tempDir } from "../support/helpers";
import { AG, deviceUpdate, setupStore, tool } from "../support/store";

afterAll(removeTempDirs);

const body = (s: Store, id: string) => s.records.get(id)?.body;

// set up in German: "Projekt", "Planung" and "aktiv" below are German names and words
function seeded(n: number, cacheSize = 3) {
	const { dir, s, agent } = setupStore("orbis-lazy-", cacheSize);
	const ids = Array.from({ length: n }, (_, i) =>
		s.create({ title: `Note ${i}`, body: `Text ${i}` }, "seed"),
	);
	for (const [i, id] of ids.entries())
		s.change(id, "seed", (d) => d.getText("body").insert(0, `New ${i} `));
	s.flush();
	s.trim();
	return { dir, s, agent, ids };
}
/** Pushes a document out of memory by loading the others. */
function letGo(s: Store, id: string, ids: string[]) {
	for (const other of ids) if (other !== id) s.getDoc(other);
	s.trim();
	expect(s.loaded.has(id)).toBe(false);
}

test("a start keeps no document in memory", () => {
	const { dir, s, ids } = seeded(12);
	const total = s.records.size;
	s.db.close();
	const again = new Store(dir, 3);
	expect(again.loaded.size).toBe(0);
	expect(again.records.size).toBe(total);
	expect(body(again, ids[5]!)).toBe("New 5 Text 5");
	expect(again.areaOf(ids[5]!)).toBe(P);
	expect(again.docsSince(P, 0).length).toBe(total);
	// a device syncing from scratch gets the full state without the server loading the document
	const d = new Y.Doc();
	Y.applyUpdate(d, again.stateOf(ids[7]!));
	expect(readItem(ids[7]!, d)?.body).toBe("New 7 Text 7");
	expect(again.loaded.size).toBe(0);
});

test("a start takes the records stored with the snapshots and decodes no document", () => {
	const { dir, s, ids } = seeded(12);
	s.change(ids[0]!, "seed", (d) => d.getMap("meta").set("deleted", `via:${ids[1]}`));
	s.flush();
	s.db.close();
	const read = spyOn(Store.prototype as unknown as { read: (id: string) => Y.Doc | null }, "read");
	const again = new Store(dir, 3);
	expect(read).not.toHaveBeenCalled();
	read.mockRestore();
	// the same records as reading every document
	again.db.exec("DELETE FROM records");
	again.db.close();
	const full = new Store(dir, 3);
	expect(again.records).toEqual(full.records);
	expect(again.records.size).toBe(full.records.size);
	expect(again.records.get(ids[0]!)?.deleted).toBe(false); // its root is not deleted
});

test("stored records from another RECORD_VERSION are read anew", () => {
	const { dir, s, ids } = seeded(4);
	s.db
		.query("UPDATE records SET data = json_set(data, '$.title', 'old') WHERE id = ?")
		.run(ids[2]!);
	s.db.exec("UPDATE kv SET value = '0' WHERE key = 'recordVersion'");
	s.db.close();
	const again = new Store(dir, 3);
	expect(again.records.get(ids[2]!)?.title).toBe("Note 2");
});

test("a failed atomic call keeps an earlier change of the same document pending until the flush", () => {
	const { dir, s, ids } = seeded(2);
	const [a, b] = ids as [string, string];
	s.change(a, "web:tim", (d) => d.getMap("meta").set("title", "committed"));
	expect(() =>
		s.atomic(() => {
			s.change(a, "agent:test", (d) => d.getMap("meta").set("title", "rolled back"));
			throw new Error("fails");
		}),
	).toThrow();
	s.change(b, "web:tim", (d) => d.getMap("meta").set("title", "B"));
	s.flush();
	s.db.close();
	const again = new Store(dir, 3);
	expect(again.records.get(a)?.title).toBe("committed");
});

test("only the most recently used documents stay; the ones with unsaved changes always", () => {
	const { s, ids } = seeded(10);
	expect(s.loaded.size).toBe(3);
	expect([...s.loaded.keys()]).toEqual(ids.slice(-3)); // least recently used went first
	for (const id of ids.slice(0, 6))
		s.change(id, "web:tim", (d) => d.getText("body").insert(0, "x"));
	s.trim(); // not flushed yet: all six are pending and stay
	for (const id of ids.slice(0, 6)) expect(s.loaded.has(id)).toBe(true);
	s.flush();
	s.trim();
	expect(s.loaded.size).toBe(3);
	for (const [i, id] of ids.slice(0, 6).entries()) expect(body(s, id)).toBe(`xNew ${i} Text ${i}`);
});

test("a document let go is loaded again as it was, and its next change is not lost", () => {
	const { dir, s, ids } = seeded(8);
	const id = ids[0]!;
	expect(s.loaded.has(id)).toBe(false);
	const before = Y.encodeStateVector(s.getDoc(id));
	expect(s.getDoc(id).getText("body").toString()).toBe("New 0 Text 0");
	s.change(id, "web:tim", (d) => d.getText("body").insert(0, "One "));
	s.flush();
	letGo(s, id, ids);
	s.change(id, "web:tim", (d) => d.getText("body").insert(0, "Two "));
	s.flush();
	expect(body(s, id)).toBe("Two One New 0 Text 0");
	expect(Y.encodeStateVector(s.getDoc(id))).not.toEqual(before);
	s.db.close();
	expect(body(new Store(dir, 3), id)).toBe("Two One New 0 Text 0");
});

test("sync: a device's change to a document not in memory merges with the server's", () => {
	const { s, ids } = seeded(6);
	const id = ids[1]!;
	// the device has the document from an earlier sync and edits it offline
	const sent = deviceUpdate(s, id, (d) => {
		const text = d.getText("body");
		text.insert(text.length, " from the phone");
	});
	// meanwhile an agent changed it on the server, then it was let go
	s.change(id, AG, (d) => d.getText("body").insert(0, "Agent: "));
	s.flush();
	letGo(s, id, ids);
	s.applyRemote(id, sent, "web:phone");
	s.flush();
	expect(body(s, id)).toBe("Agent: New 1 Text 1 from the phone");
	// a document of another area is refused without loading it
	letGo(s, id, ids);
	expect(() => s.applyRemote(id, sent, "web:phone", undefined, undefined, "a_other")).toThrow(
		AreaError,
	);
	expect(s.loaded.has(id)).toBe(false);
});

test("undo works on documents that are no longer in memory", () => {
	const { s, agent } = seeded(0);
	const step = agent.step(() => {
		agent.create({ title: "Garden", type: "Projekt", properties: { Status: "Planung" } });
		agent.create({ title: "Dig the bed", type: "Task", parent: "Garden" });
	});
	agent.step(() => agent.update("Garden", { properties: { Status: "aktiv" } }));
	for (let i = 0; i < 6; i++) s.create({ title: `Filler ${i}` }, "seed");
	s.trim();
	const garden = s.index().resolveTitle("Garden")!;
	expect(s.loaded.has(garden)).toBe(false);
	const r = undoStep(s, step, "web:tim");
	expect(r.trashed.length).toBe(2);
	expect(s.index().resolveTitle("Garden")).toBeUndefined();
	expect(s.records.get(garden)!.props.p_status).toBe("st_active"); // changed later: kept
});

test("MCP tools change documents that are not in memory", async () => {
	const { s, ids } = seeded(6);
	expect(s.loaded.has(ids[0]!)).toBe(false);
	const base_version = versionOf(s.records.get(ids[0]!)!);
	expect(
		(await tool(s, "update", { ref: ids[0], title: "Renamed", body: "New text", base_version }))
			.error,
	).toBe(false);
	expect(s.records.get(ids[0]!)).toMatchObject({ title: "Renamed", body: "New text" });
	expect(s.events.list({ doc: ids[0] })[0]).toMatchObject({
		kind: "updated",
		origin: expect.stringContaining("agent"),
	});
});

test("all or nothing: a failed call leaves a document that had to be loaded as it was", () => {
	const { s, ids } = seeded(6);
	const id = ids[0]!;
	expect(s.loaded.has(id)).toBe(false);
	const seq = s.log.seq;
	expect(() =>
		s.atomic(() => {
			s.change(id, AG, (d) => d.getMap("meta").set("title", "Half done"));
			expect(s.records.get(id)!.title).toBe("Half done"); // visible to reads while the call runs
			throw new Error("bad item");
		}),
	).toThrow("bad item");
	expect(s.log.seq).toBe(seq);
	expect(s.records.get(id)!.title).toBe("Note 0");
	expect(s.getDoc(id).getMap("meta").get("title")).toBe("Note 0");
});

test("after a crash before the flush, the log rows after the snapshot are not lost", () => {
	const dir = tempDir("orbis-lazy-");
	const s = new Store(dir, 3);
	const a = s.create({ title: "A", body: "before" }, "seed");
	s.change(a, "web:tim", (d) => d.getText("body").insert(0, "after "));
	const phone = new Y.Doc();
	phone.getMap("meta").set("kind", "note");
	phone.getMap("meta").set("title", "B from the phone");
	s.applyRemote("b", Y.encodeStateAsUpdate(phone), "web:phone");
	clearTimeout((s as unknown as { timer: ReturnType<typeof setTimeout> }).timer); // the process dies before the flush: no snapshots
	s.db.close();
	const again = new Store(dir, 3);
	expect(body(again, a)).toBe("after before");
	expect(again.records.get("b")?.title).toBe("B from the phone");
	for (const id of [a, "b"]) {
		const d = new Y.Doc();
		Y.applyUpdate(d, again.stateOf(id)); // snapshot + rows, or rows only
		expect(readItem(id, d)).toEqual(again.records.get(id)!);
	}
});

test("the WAL file shrinks back after a large write instead of staying that large", () => {
	const dir = tempDir("orbis-lazy-");
	const s = new Store(dir);
	const wal = () => statSync(join(dir, "orbis.db-wal")).size;
	// one large transaction, like an import or a rebuild of all records
	s.db.exec(
		"WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 2000) INSERT INTO kv SELECT 'big' || i, hex(randomblob(5000)) FROM n",
	);
	expect(wal()).toBeGreaterThan(16 * 1024 * 1024);
	s.applyRemote("n0", docUpdate({ title: "Danach" }), "web:laptop");
	s.flush(); // the first commit after the checkpoint cuts the file back
	expect(wal()).toBeLessThanOrEqual(8 * 1024 * 1024);
});

test("the search index is made again when a file's text could not be read", () => {
	const { s } = setupStore("orbis-search-");
	s.create({ title: "Invoice" }, "seed");
	const file = s.create({ kind: "file", title: "Scan" }, "seed");
	s.create({ title: "Receipt" }, "seed");
	s.fileText = () => {
		throw new Error("EACCES");
	};
	expect(() => s.searchIndex).toThrow("EACCES");
	s.fileText = () => "whole text";
	expect(searchIds(s.searchIndex, "receipt")).toHaveLength(1);
	expect(searchIds(s.searchIndex, "whole")).toEqual([file]);
});
