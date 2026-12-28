// The phone's replica storage on a real SQLite: a start reads the records only, and nothing is lost
// between a change and the next start.
import { Database } from "bun:sqlite";
import { afterAll, expect, test } from "bun:test";
import { join } from "node:path";
import { initItem, PERSONAL, replaceBody } from "@orbis/core/model";
import { toB64 } from "@orbis/core/protocol";
import { type ReplicaStorage, Repo, type SyncSocket } from "@orbis/sync";
import * as Y from "yjs";
import { mobileModule } from "../support/expo";
import { removeTempDirs, tempDir } from "../support/helpers";

const dir = tempDir("orbis-mobile-");
afterAll(removeTempDirs);

const { sqliteStorage, databaseName } = await mobileModule<{
	sqliteStorage(space: string): ReplicaStorage & { close(): Promise<void> };
	databaseName(space: string): string;
}>("storage.ts", dir);

const noop = () => undefined;
async function start() {
	const socket: SyncSocket = {
		readyState: 1,
		send: noop,
		close: noop,
		onopen: null,
		onmessage: null,
		onclose: null,
		onerror: null,
	};
	const storage = sqliteStorage("w");
	const repo = new Repo({
		storage,
		device: "test",
		connect: () => socket,
		post: async () => null,
		askOtherServer: async () => null,
		confirmDiscard: async () => false,
		tooNew: noop,
		reload: noop,
	});
	await repo.init();
	await storage.outbox(); // after the compaction, which is queued before it
	return {
		repo,
		storage,
		receive: (msg: unknown) => socket.onmessage!({ data: JSON.stringify(msg) }),
	};
}

const state = (doc: Y.Doc) => toB64(Y.encodeStateAsUpdate(doc));

test("the first sync, a change and the starts after them", async () => {
	const note = new Y.Doc();
	initItem(note, { kind: "note", title: "Notiz", body: "eins", area: PERSONAL });
	const file = new Y.Doc();
	initItem(file, { kind: "file", title: "a.pdf", area: PERSONAL });
	const meta = { hash: "h", name: "a.pdf", size: 3, mime: "application/pdf", text: "Rechnung" };
	for (const [k, v] of Object.entries(meta)) file.getMap("file").set(k, v);

	const first = await start();
	first.receive({
		t: "updates",
		area: PERSONAL,
		items: [
			{ d: "n", u: state(note) },
			{ d: "f", u: state(file) },
		],
		last: 2,
		lastId: "x",
		initial: true,
		done: true,
	});
	while (first.repo.status.lastSeq !== 2) await Bun.sleep(1);
	await first.storage.close();

	// the next start decodes nothing, and a file's text is there when asked for
	const second = await start();
	expect(second.repo.docs.size).toBe(0);
	expect(second.repo.status.lastSeq).toBe(2);
	expect(second.repo.get("f")?.file).toEqual(meta as never);
	expect(second.repo.search("Rechnung").map((i) => i.id)).toEqual(["f"]);
	const raw = new Database(join(dir, databaseName("w")));
	expect((raw.query("SELECT r FROM docs WHERE d = 'f'").get() as { r: string }).r).not.toContain(
		"Rechnung",
	);

	// a local change and one from the server, both on top of the stored state
	second.repo.setBody("n", "eins zwei");
	await second.repo.saved();
	replaceBody(note, "null eins");
	second.receive({ t: "updates", area: PERSONAL, items: [{ d: "n", u: state(note) }], last: 3 });
	while (second.repo.status.lastSeq !== 3) await Bun.sleep(1);
	const body = second.repo.get("n")!.body;
	expect(body).toContain("zwei");
	expect(body).toContain("null");
	await second.storage.close();

	const third = await start(); // puts the document and its updates together
	expect(third.repo.get("n")).toMatchObject({ title: "Notiz", body });
	expect(raw.query("SELECT count(*) AS n FROM updates").get()).toEqual({ n: 0 });
	expect((await third.storage.outbox()).map((o) => o.d)).toEqual(["n"]);
	await third.storage.close();
	const fourth = await start();
	expect(fourth.repo.docs.size).toBe(0);
	expect(fourth.repo.get("n")?.body).toBe(body);

	await fourth.storage.drop(["n", "f"]);
	expect(raw.query("SELECT count(*) AS n FROM docs").get()).toEqual({ n: 0 });
	raw.close();
});
