// A device's start: documents compacted with their record are not decoded until used.
import { expect, test } from "bun:test";
import { RECORD_VERSION } from "@orbis/core/model";
import { type ReplicaStorage, Repo, type StoredRow } from "@orbis/sync";

const noop = () => undefined;
const done = () => Promise.resolve();

/** Keeps its rows across repos, like IndexedDB across reloads. */
function memoryStorage(): { rows: StoredRow[]; storage: ReplicaStorage } {
	let next = 0;
	const s: { rows: StoredRow[]; storage: ReplicaStorage } = {
		rows: [],
		storage: {
			open: done,
			load: async () => ({ rows: s.rows.map((r) => ({ ...r })), outbox: [] }),
			compact: (docs) => {
				const gone = new Set(docs.flatMap((d) => d.keys));
				s.rows = [
					...s.rows.filter((r) => !gone.has(r.key)),
					...docs.map((d) => ({ ...d.row, key: next++ })),
				];
				return done();
			},
			write: (w) => {
				for (const r of w.rows ?? []) s.rows.push({ d: r.d, u: r.u, key: next++ });
				return done();
			},
			outbox: async () => [],
			drop: (ids) => {
				s.rows = s.rows.filter((r) => !ids.includes(r.d));
				return done();
			},
			serverId: async () => undefined,
			destroy: done,
		},
	};
	return s;
}

async function start(storage: ReplicaStorage) {
	const repo = new Repo({
		storage,
		device: "test",
		connect: () => ({
			readyState: 0,
			send: noop,
			close: noop,
			onopen: null,
			onmessage: null,
			onclose: null,
			onerror: null,
		}),
		post: async () => null,
		askOtherServer: async () => null,
		confirmDiscard: async () => false,
		tooNew: noop,
		reload: noop,
	});
	await repo.init();
	await Bun.sleep(0); // compaction
	return repo;
}

test("a start decodes only documents changed since the last one", async () => {
	const mem = memoryStorage();
	const first = await start(mem.storage);
	const a = first.create({ title: "A", body: "one" });
	const b = first.create({ title: "B", body: "two" });
	await first.saved();

	const second = await start(mem.storage); // rows without records: every document is read once
	expect(second.docs.size).toBe(2);
	expect(mem.rows.every((r) => r.r?.v === RECORD_VERSION)).toBe(true);
	second.setBody(b, "two, changed");
	await second.saved();

	const third = await start(mem.storage);
	expect([...third.docs.keys()]).toEqual([b]);
	expect(third.get(a)?.body).toBe("one");
	expect(third.get(b)?.body).toBe("two, changed");
	expect(third.search("one").map((r) => r.id)).toEqual([a]);
	// the document is read on first use, and changes to it are kept
	third.setBody(a, "one, changed");
	expect(third.getDoc(a).getText("body").toString()).toBe("one, changed");
	expect(third.get(a)?.title).toBe("A");
	await third.saved();
	const fourth = await start(mem.storage);
	expect(fourth.get(a)?.body).toBe("one, changed");
});

test("records from another RECORD_VERSION are read anew", async () => {
	const mem = memoryStorage();
	const first = await start(mem.storage);
	const a = first.create({ title: "A" });
	await first.saved();
	await start(mem.storage);
	mem.rows = mem.rows.map((r) => ({
		...r,
		r: { v: RECORD_VERSION - 1, item: { ...r.r!.item!, title: "old" } },
	}));
	const again = await start(mem.storage);
	expect(again.get(a)?.title).toBe("A");
});

test("a purge drops a document that was never decoded, and it stays gone", async () => {
	const mem = memoryStorage();
	const first = await start(mem.storage);
	const a = first.create({ title: "A", body: "geheim" });
	await first.saved();
	await start(mem.storage);
	const repo = await start(mem.storage);
	expect(repo.docs.has(a)).toBe(false); // waits undecoded
	await (repo as unknown as { drop(ids: string[]): Promise<void> }).drop([a]);
	expect(repo.get(a)).toBeUndefined();
	expect(repo.getDoc(a).getText("body").toString()).toBe("");
	expect(mem.rows.some((r) => r.d === a)).toBe(false);
});

/** As the phone's: a compacted row comes without its state, which is read when it is needed. */
function leanStorage(mem: ReturnType<typeof memoryStorage>) {
	const read: string[] = [];
	const storage: ReplicaStorage = {
		...mem.storage,
		load: async () => ({
			rows: mem.rows.map((r) =>
				r.r && mem.rows.filter((x) => x.d === r.d).length === 1 ? { ...r, u: undefined } : r,
			),
			outbox: [],
		}),
		state(id) {
			read.push(id);
			const row = mem.rows.find((r) => r.d === id);
			if (!row?.u) throw new Error("no state");
			return row.u;
		},
	};
	return { storage, read };
}

test("states left in the storage are read on first use only, and changes build on them", async () => {
	const mem = memoryStorage();
	const first = await start(mem.storage);
	const a = first.create({ title: "A", body: "one" });
	const b = first.create({ title: "B", body: "two" });
	await first.saved();
	await start(mem.storage);

	const lean = leanStorage(mem);
	const repo = await start(lean.storage);
	expect(repo.get(a)?.body).toBe("one");
	expect(lean.read).toEqual([]);
	repo.setBody(a, "one more");
	await repo.saved();
	expect(lean.read).toEqual([a]);
	const again = await start(leanStorage(mem).storage);
	expect(again.get(a)).toMatchObject({ title: "A", body: "one more" });
	expect(again.get(b)?.body).toBe("two");
});

test("a state that cannot be read never becomes an empty document", async () => {
	const mem = memoryStorage();
	const first = await start(mem.storage);
	const a = first.create({ title: "A", body: "one" });
	await first.saved();
	await start(mem.storage);
	const { storage } = leanStorage(mem);
	const repo = await start({
		...storage,
		state: () => {
			throw new Error("disk");
		},
	});
	const rows = mem.rows.length;
	expect(() => repo.setBody(a, "x")).toThrow("disk");
	await repo.saved();
	expect(mem.rows.length).toBe(rows);
	expect(repo.get(a)?.body).toBe("one");
});

test("the data show before the search index is built; an early search hears of the rest", async () => {
	const mem = memoryStorage();
	const first = await start(mem.storage);
	const words = Array.from({ length: 20_000 }, (_, i) => `wort${i}`).join(" ");
	for (let i = 0; i < 40; i++) first.create({ title: `N${i}`, body: `${words} ziel` });
	await first.saved();
	await start(mem.storage);

	const repo = await start(mem.storage);
	expect(repo.status.loaded).toBe(true);
	expect(repo.live()).toHaveLength(40);
	expect(repo.searchReady).toBe(false);
	expect(repo.search("ziel", 100).length).toBeLessThan(40);
	const before = repo.version;
	while (!repo.searchReady) await Bun.sleep(20);
	expect(repo.version).toBeGreaterThan(before);
	expect(repo.search("ziel", 100)).toHaveLength(40);
}, 30_000);
