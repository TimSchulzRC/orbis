// A device's replica (Repo) with a storage in memory; by itself it never reaches a server.
import { type ReplicaStorage, Repo, type StoredRow, type SyncSocket } from "@orbis/sync";

const noop = () => undefined;
const done = () => Promise.resolve();

/** Keeps its rows across repos, like IndexedDB across reloads. */
export function memoryStorage(): { rows: StoredRow[]; storage: ReplicaStorage } {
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

const offline = (): SyncSocket => ({
	readyState: 0,
	send: noop,
	close: noop,
	onopen: null,
	onmessage: null,
	onclose: null,
	onerror: null,
});

/** Starts a device on the storage, up to its first compaction. */
export async function startDevice(
	storage = memoryStorage().storage,
	connect = offline,
): Promise<Repo> {
	const repo = new Repo({
		storage,
		device: "test",
		connect,
		post: async () => null,
		askOtherServer: async () => null,
		confirmDiscard: async () => false,
		tooNew: noop,
		reload: noop,
	});
	await repo.init();
	await Bun.sleep(0);
	return repo;
}
