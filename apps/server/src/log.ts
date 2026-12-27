// The update log: every change of every document as Yjs sent it, one row each, in the order the
// server got them. Replicas catch up from it by position. Rows older than two weeks fold into one
// per document (fold), and rows of documents deleted for good leave it (purge).

import type { Database } from "bun:sqlite";
import { newId } from "@orbis/core/model";
import * as Y from "yjs";

export interface NewRow {
	doc: string;
	area: string;
	data: Uint8Array;
	origin: string;
	step?: string;
}

export interface LogRow extends NewRow {
	seq: number;
	/** its own id: a restored backup reuses seq numbers, never uids */
	uid: string;
}

/**
 * How long rows stay as written at least. Older ones fold, and their steps can no longer be undone.
 * Two weeks: a device offline longer than that resyncs in full (reset), and fields a step changed
 * have mostly been changed again by then anyway.
 */
const WINDOW_MS = 14 * 24 * 60 * 60_000;

export class Log {
	/**
	 * The position of the newest row ever written, also when it is purged by now. Whoever appends
	 * sets it after the commit: a row that was rolled back leaves its number to the next.
	 */
	seq: number;
	/** Documents deleted for good: updates for them are dropped. */
	readonly purged: Set<string>;

	constructor(private db: Database) {
		const top = db.query("SELECT seq FROM sqlite_sequence WHERE name = 'updates'").get() as {
			seq: number;
		} | null;
		this.seq = top?.seq ?? 0;
		const purged = db.query("SELECT id FROM purged").all() as { id: string }[];
		this.purged = new Set(purged.map((r) => r.id));
	}

	append(row: NewRow): LogRow {
		const uid = newId();
		const { seq } = this.db
			.query(
				"INSERT INTO updates (doc, data, origin, ts, uid, step, area) VALUES (?, ?, ?, ?, ?, ?, ?) RETURNING seq",
			)
			.get(row.doc, row.data, row.origin, Date.now(), uid, row.step ?? null, row.area) as {
			seq: number;
		};
		return { ...row, seq, uid };
	}

	/** A document's updates written after a position, oldest first. */
	of(doc: string, after: number): Uint8Array[] {
		const rows = this.db
			.query("SELECT data FROM updates WHERE doc = ? AND seq > ? ORDER BY seq")
			.all(doc, after) as { data: Uint8Array }[];
		return rows.map((r) => r.data);
	}

	/** The position a replica of the area has after catching up. */
	last(area: string): { seq: number; uid: string } {
		const row = this.db
			.query("SELECT seq, uid FROM updates WHERE area = ? ORDER BY seq DESC LIMIT 1")
			.get(area) as { seq: number; uid: string } | null;
		return row ?? { seq: 0, uid: "" };
	}

	/**
	 * False if the cursor lies beyond the log or the row there has another uid. Then the server came
	 * from an older backup, and other devices may have synced since, so seq alone can't tell.
	 */
	knowsCursor(area: string, since: number, sinceId?: string): boolean {
		if (since <= 0) return true;
		if (sinceId && this.db.query("SELECT 1 FROM purged_rows WHERE uid = ?").get(sinceId))
			return true;
		if (since > this.last(area).seq) return false;
		const row = this.db.query("SELECT uid, area FROM updates WHERE seq = ?").get(since) as {
			uid: string;
			area: string;
		} | null;
		return !!row && row.uid === sinceId && row.area === area;
	}

	/** The documents of an area changed after a position. */
	docsSince(area: string, since: number): string[] {
		const rows = this.db
			.query("SELECT DISTINCT doc FROM updates WHERE area = ? AND seq > ?")
			.all(area, since) as { doc: string }[];
		return rows.map((r) => r.doc);
	}

	/** Documents purged while a replica's cursor was at `since` or later: it may still have them. */
	purgedSince(area: string, since: number): string[] {
		const rows = this.db
			.query("SELECT id FROM purged WHERE area = ? AND seq >= ?")
			.all(area, since) as { id: string }[];
		return rows.map((r) => r.id);
	}

	/** Deletes the rows of these documents of an area for good. Once that is committed they go into `purged`. */
	purge(area: string, ids: string[]) {
		const list = JSON.stringify(ids);
		const mine = "doc IN (SELECT value FROM json_each(?))";
		// a device whose cursor sits on one of these rows still knows where it is (knowsCursor)
		this.db
			.query(`INSERT OR IGNORE INTO purged_rows (uid) SELECT uid FROM updates WHERE ${mine}`)
			.run(list);
		this.db.query(`DELETE FROM updates WHERE ${mine}`).run(list);
		const add = this.db.query("INSERT OR REPLACE INTO purged (id, area, seq) VALUES (?, ?, ?)");
		for (const id of ids) add.run(id, area, this.seq);
	}

	/**
	 * Folds each document's old rows into one that keeps the seq and uid of the newest it replaces,
	 * so `docsSince` stays right for every cursor and a replica whose cursor was folded away gets a
	 * reset. Folded rows name no step. Returns the rows removed.
	 */
	fold(): number {
		const cut = this.foldEnd();
		if (cut <= 0) return 0;
		const docs = this.db
			.query("SELECT doc FROM updates WHERE seq <= ? GROUP BY doc HAVING COUNT(*) > 1")
			.all(cut) as { doc: string }[];
		const rowsOf = this.db.query(
			"SELECT seq, data FROM updates WHERE doc = ? AND seq <= ? ORDER BY seq",
		);
		const replace = this.db.query("UPDATE updates SET data = ? WHERE seq = ?");
		const drop = this.db.query("DELETE FROM updates WHERE doc = ? AND seq < ?");
		let removed = 0;
		for (const { doc: id } of docs) {
			const rows = rowsOf.all(id, cut) as { seq: number; data: Uint8Array }[];
			const doc = new Y.Doc({ guid: id, gc: true });
			for (const r of rows) Y.applyUpdate(doc, r.data); // Y.mergeUpdates grows quadratically with the rows
			const last = rows.at(-1)!.seq;
			replace.run(Y.encodeStateAsUpdate(doc), last);
			removed += drop.run(id, last).changes;
		}
		this.db.query("UPDATE updates SET step = NULL WHERE seq <= ? AND step IS NOT NULL").run(cut);
		return removed;
	}

	/**
	 * The newest row old enough to fold. Never inside a step: its rows would be half folded, half
	 * undoable. Steps can interleave (several devices), so moving the end may split another one.
	 */
	private foldEnd(): number {
		const old = this.db
			.query("SELECT MAX(seq) AS seq FROM updates WHERE ts < ?")
			.get(Date.now() - WINDOW_MS) as { seq: number | null };
		const split = this.db.query(
			"SELECT MIN(seq) AS seq FROM updates WHERE seq <= ?1 AND step IN (SELECT step FROM updates WHERE seq > ?1)",
		);
		let end = old.seq ?? 0;
		while (true) {
			const { seq } = split.get(end) as { seq: number | null };
			if (!seq) return end;
			end = seq - 1;
		}
	}
}
