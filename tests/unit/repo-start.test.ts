// A device's start: documents compacted with their record are not decoded until used.
import { expect, jest, test } from "bun:test";
import { PERSONAL, RECORD_VERSION } from "@orbis/core/model";
import type { ServerMsg } from "@orbis/core/protocol";
import type { SyncSocket } from "@orbis/sync";
import { memoryStorage, startDevice } from "../support/replica";

test("a start decodes only documents changed since the last one", async () => {
	const mem = memoryStorage();
	const first = await startDevice(mem.storage);
	const a = first.create({ title: "A", body: "one" });
	const b = first.create({ title: "B", body: "two" });
	await first.saved();

	const second = await startDevice(mem.storage); // rows without records: every document is read once
	expect(second.docs.size).toBe(2);
	expect(mem.rows.every((r) => r.r?.v === RECORD_VERSION)).toBe(true);
	second.setBody(b, "two, changed");
	await second.saved();

	const third = await startDevice(mem.storage);
	expect([...third.docs.keys()]).toEqual([b]);
	expect(third.get(a)?.body).toBe("one");
	expect(third.get(b)?.body).toBe("two, changed");
	expect(third.search("one").map((r) => r.id)).toEqual([a]);
	// the document is read on first use, and changes to it are kept
	third.setBody(a, "one, changed");
	expect(third.getDoc(a).getText("body").toString()).toBe("one, changed");
	expect(third.get(a)?.title).toBe("A");
	await third.saved();
	const fourth = await startDevice(mem.storage);
	expect(fourth.get(a)?.body).toBe("one, changed");
});

test("records from another RECORD_VERSION are read anew", async () => {
	const mem = memoryStorage();
	const first = await startDevice(mem.storage);
	const a = first.create({ title: "A" });
	await first.saved();
	await startDevice(mem.storage);
	mem.rows = mem.rows.map((r) => ({
		...r,
		r: { v: RECORD_VERSION - 1, item: { ...r.r!.item!, title: "old" } },
	}));
	const again = await startDevice(mem.storage);
	expect(again.get(a)?.title).toBe("A");
});

test("a purge drops a document that was never decoded, and it stays gone", async () => {
	const mem = memoryStorage();
	const first = await startDevice(mem.storage);
	const a = first.create({ title: "A", body: "geheim" });
	await first.saved();
	await startDevice(mem.storage);
	const repo = await startDevice(mem.storage);
	expect(repo.docs.has(a)).toBe(false); // waits undecoded
	await (repo as unknown as { drop(ids: string[]): Promise<void> }).drop([a]);
	expect(repo.get(a)).toBeUndefined();
	expect(repo.getDoc(a).getText("body").toString()).toBe("");
	expect(mem.rows.some((r) => r.d === a)).toBe(false);
});

test("a connection lost while the device catches up does not hold back the next change", async () => {
	const repo = await startDevice();
	const { ws } = repo as unknown as { ws: SyncSocket };
	const part: ServerMsg = { t: "updates", area: PERSONAL, items: [], last: 0, initial: true };
	ws.onmessage!({ data: JSON.stringify(part) });
	await Bun.sleep(0);
	ws.onclose!();
	let told = 0;
	repo.subscribe(() => told++);
	repo.create({ title: "A" });
	await Bun.sleep(0);
	expect(told).toBe(1);
	expect(repo.status.synced).toBe(false);
});

test("a server that closes each connection before it stored anything is asked less and less often", async () => {
	const repo = await startDevice();
	repo.create({ title: "A" });
	const socket = () => (repo as unknown as { ws: SyncSocket | null }).ws;
	jest.useFakeTimers();
	for (const wait of [1000, 2000, 4000]) {
		socket()!.onopen!();
		socket()!.onclose!();
		jest.advanceTimersByTime(wait - 1);
		expect(socket()).toBeNull();
		jest.advanceTimersByTime(1);
		expect(socket()).not.toBeNull();
	}
	jest.useRealTimers();
});
