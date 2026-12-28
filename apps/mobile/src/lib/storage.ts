// A workspace's replica on the phone: one SQLite database with the documents, the Yjs updates that
// came since a document was last written whole, the outbox and the sync cursor.
//
// A start reads only what the lists need, the documents' records. Their states and the texts of
// files (most of the data) stay in the database until something asks for them.

import type { Item } from "@orbis/core/model";
import type { OutItem, ReplicaStorage, StoredRow } from "@orbis/sync";
import { deleteDatabaseAsync, openDatabaseAsync, type SQLiteDatabase } from "expo-sqlite";

// docs: r = the record (StoredRow.r) without the file's text, x = that text, u = the state. The big
// columns come last, so reading the records does not touch them.
const SCHEMA = `
PRAGMA journal_mode = WAL;
CREATE TABLE IF NOT EXISTS docs (d TEXT PRIMARY KEY, r TEXT NOT NULL, x TEXT, u BLOB NOT NULL);
CREATE TABLE IF NOT EXISTS updates (k INTEGER PRIMARY KEY AUTOINCREMENT, d TEXT NOT NULL, u BLOB NOT NULL);
CREATE INDEX IF NOT EXISTS updates_doc ON updates (d);
CREATE TABLE IF NOT EXISTS outbox (k TEXT PRIMARY KEY, v TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS meta (k TEXT PRIMARY KEY, v TEXT NOT NULL);
`;

type StoredRecord = NonNullable<StoredRow["r"]>;

const PUT_DOC = "INSERT OR REPLACE INTO docs (d, r, x, u) VALUES (?, ?, ?, ?)";

function docParams(d: string, u: Uint8Array, r: StoredRecord) {
	const { item } = r;
	const text = item?.file?.text;
	const lean: Item | null =
		text && item?.file ? { ...item, file: { ...item.file, text: undefined } } : item;
	return [d, JSON.stringify({ v: r.v, item: lean }), text ?? null, u];
}

export const databaseName = (space: string) => `orbis-ws-${space}.db`;

export type Storage = ReplicaStorage & {
	/** Closes the database after what is queued; later calls fail. */
	close(): Promise<void>;
};

/**
 * `after`: a replica of the same workspace still closing. Expo SQLite hands out one connection per
 * file, so this one opens only once that one closed it.
 */
export function sqliteStorage(space: string, after: Promise<unknown> = Promise.resolve()): Storage {
	const name = databaseName(space);
	let db: SQLiteDatabase | null = null;
	let opening: Promise<void> | null = null;
	const opened = () => opening?.catch(() => undefined);
	// One connection, one operation at a time: a transaction never interleaves with another write.
	let queue: Promise<unknown> = Promise.resolve();
	const serial = <T>(fn: (db: SQLiteDatabase) => Promise<T>): Promise<T> => {
		const run = queue.then(async () => {
			await opened();
			if (!db) throw new Error(`${name} is closed`);
			return fn(db);
		});
		queue = run.catch(() => undefined);
		return run;
	};
	const transaction = (fn: (db: SQLiteDatabase) => Promise<void>) =>
		serial(async (d) => {
			await d.execAsync("BEGIN");
			try {
				await fn(d);
				await d.execAsync("COMMIT");
			} catch (e) {
				await d.execAsync("ROLLBACK");
				throw e;
			}
		});
	const meta = async (d: SQLiteDatabase, k: string) =>
		(await d.getFirstAsync<{ v: string }>("SELECT v FROM meta WHERE k = ?", k))?.v;

	/** The record as readItem made it; a file's text is read when something asks for it. */
	const recordOf = (d: string, json: string, hasText: number): StoredRecord => {
		const r = JSON.parse(json) as StoredRecord;
		if (hasText && r.item?.file)
			Object.defineProperty(r.item.file, "text", {
				enumerable: true,
				get: () => db?.getFirstSync<{ x: string }>("SELECT x FROM docs WHERE d = ?", d)?.x,
			});
		return r;
	};

	return {
		open() {
			opening = (async () => {
				await after.catch(() => undefined);
				const d = await openDatabaseAsync(name);
				await d.execAsync(SCHEMA);
				db = d;
			})();
			return opening;
		},
		load: () =>
			serial(async (d) => {
				const docs = await d.getAllAsync<{ d: string; r: string; t: number }>(
					"SELECT d, r, x IS NOT NULL AS t FROM docs WHERE d NOT IN (SELECT d FROM updates)",
				);
				// changed since: decoded from the state and the updates after it
				const changed = await d.getAllAsync<{ k: number | null; d: string; u: Uint8Array }>(
					`SELECT NULL AS k, d, u FROM docs WHERE d IN (SELECT d FROM updates)
					UNION ALL SELECT k, d, u FROM updates ORDER BY k`,
				);
				const outbox = await d.getAllAsync<{ v: string }>("SELECT v FROM outbox ORDER BY k");
				const lastSeq = await meta(d, "lastSeq");
				return {
					rows: [
						...docs.map((row): StoredRow => ({ d: row.d, r: recordOf(row.d, row.r, row.t) })),
						...changed.map((row): StoredRow => ({ key: row.k, d: row.d, u: row.u })),
					],
					outbox: outbox.map((o) => JSON.parse(o.v) as OutItem),
					lastSeq: lastSeq === undefined ? undefined : Number(lastSeq),
					lastId: await meta(d, "lastId"),
				};
			}),
		state(id) {
			const row = db?.getFirstSync<{ u: Uint8Array }>("SELECT u FROM docs WHERE d = ?", id);
			if (!row) throw new Error(`${name} has no state of ${id}`);
			return row.u;
		},
		compact: (docs) =>
			transaction(async (d) => {
				const remove = await d.prepareAsync("DELETE FROM updates WHERE k = ?");
				const put = await d.prepareAsync(PUT_DOC);
				try {
					for (const { keys, row } of docs) {
						for (const k of keys) if (typeof k === "number") await remove.executeAsync(k);
						await put.executeAsync(docParams(row.d, row.u, row.r));
					}
				} finally {
					await remove.finalizeAsync();
					await put.finalizeAsync();
				}
			}),
		write: (w) =>
			transaction(async (d) => {
				if (w.rows?.length) {
					const add = await d.prepareAsync("INSERT INTO updates (d, u) VALUES (?, ?)");
					const put = await d.prepareAsync(PUT_DOC);
					try {
						for (const r of w.rows)
							if (r.r) await put.executeAsync(docParams(r.d, r.u, r.r));
							else await add.executeAsync(r.d, r.u);
					} finally {
						await add.finalizeAsync();
						await put.finalizeAsync();
					}
				}
				// puts before deletes (ReplicaStorage.write)
				for (const o of w.outbox ?? [])
					await d.runAsync(
						"INSERT OR REPLACE INTO outbox (k, v) VALUES (?, ?)",
						o.k,
						JSON.stringify(o),
					);
				for (const k of w.acked ?? []) await d.runAsync("DELETE FROM outbox WHERE k = ?", k);
				if (w.cursor) {
					await d.runAsync(
						"INSERT OR REPLACE INTO meta (k, v) VALUES ('lastSeq', ?)",
						String(w.cursor.lastSeq),
					);
					if (w.cursor.lastId)
						await d.runAsync(
							"INSERT OR REPLACE INTO meta (k, v) VALUES ('lastId', ?)",
							w.cursor.lastId,
						);
					else await d.runAsync("DELETE FROM meta WHERE k = 'lastId'");
				}
				if (w.serverId)
					await d.runAsync("INSERT OR REPLACE INTO meta (k, v) VALUES ('serverId', ?)", w.serverId);
			}),
		outbox: () =>
			serial(async (d) =>
				(await d.getAllAsync<{ v: string }>("SELECT v FROM outbox ORDER BY k")).map(
					(o) => JSON.parse(o.v) as OutItem,
				),
			),
		drop: (ids) =>
			transaction(async (d) => {
				for (const id of ids) {
					await d.runAsync("DELETE FROM docs WHERE d = ?", id);
					await d.runAsync("DELETE FROM updates WHERE d = ?", id);
				}
				const gone = new Set(ids);
				for (const o of await d.getAllAsync<{ k: string; v: string }>("SELECT k, v FROM outbox"))
					if (gone.has((JSON.parse(o.v) as OutItem).d))
						await d.runAsync("DELETE FROM outbox WHERE k = ?", o.k);
			}),
		serverId: () => serial((d) => meta(d, "serverId")),
		async destroy() {
			await opened();
			await queue;
			const d = db;
			db = null;
			await d?.closeAsync();
			await deleteDatabaseAsync(name);
		},
		async close() {
			await opened();
			await queue;
			const d = db;
			db = null;
			await d?.closeAsync();
		},
	};
}

/** Deletes a workspace's replica that is closed (signing out, a workspace gone on the server). */
export async function removeReplica(space: string) {
	await deleteDatabaseAsync(databaseName(space)).catch((e: unknown) => {
		// a workspace never opened on this device has no file; anything else should show
		if (!/not (exist|found)/i.test(String(e))) console.warn(`could not delete ${space}`, e);
	});
}
