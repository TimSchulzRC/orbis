// Every change of an item's text keeps the whole new text (deflated), so any earlier version can be
// shown, compared and restored. Versions fold like activity entries (fold.ts): a change folded into
// the entry before it updates that entry's version instead of adding one – typing a paragraph makes
// one version, not one per keystroke. The first time an item that has no version yet changes, the
// text it was created with is kept first, so its history starts with it. Versions are never dropped:
// a text edited in a hundred sessions costs a hundred compressed copies – a few MB for long, busy
// pages.

import type { Database } from "bun:sqlite";
import type { EventText, TextVersion } from "@orbis/core/api";
import { isContentKind } from "@orbis/core/model";
import type { Edit } from "./edit";
import type { SavedEvent } from "./events";
import { FOLD_PAUSE_MS } from "./fold";

type Row = Omit<TextVersion, "n" | "step" | "event"> & {
	step: string | null;
	event: number | null;
};

const utf8 = new TextEncoder();
const fromUtf8 = new TextDecoder();
const pack = (text: string) => Bun.deflateSync(utf8.encode(text));
const unpack = (data: Uint8Array) =>
	fromUtf8.decode(Bun.inflateSync(data as Uint8Array<ArrayBuffer>));

export class Versions {
	constructor(private db: Database) {}

	/** Keeps the new text of an edit that changed the body; `saved`: its activity entry. */
	save({ doc, prev, next, origin, step, ts }: Edit, saved?: SavedEvent) {
		if (!prev || prev.body === next.body || !isContentKind(next.kind)) return;
		const last = this.db
			.query(
				"SELECT id, ts, origin, step, event FROM versions WHERE doc = ? ORDER BY id DESC LIMIT 1",
			)
			.get(doc) as Omit<Row, "len"> | null;
		const insert = this.db.query(
			"INSERT INTO versions (doc, ts, origin, step, event, len, data) VALUES (?, ?, ?, ?, ?, ?, ?)",
		);
		const add = (text: string, at: number, by: string, of?: string, event?: number) =>
			insert.run(doc, at, by, of ?? null, event ?? null, text.length, pack(text));
		if (!last && prev.body) add(prev.body, prev.created, prev.createdBy ?? "");
		const fold =
			last &&
			(saved
				? saved.merged && last.event === saved.event.id
				: last.event === null &&
					last.origin === origin &&
					(last.step ?? undefined) === step &&
					ts - last.ts < FOLD_PAUSE_MS);
		if (fold)
			this.db
				.query(
					"UPDATE versions SET ts = ?, len = ?, data = ?, step = CASE WHEN step IS ?4 THEN step END WHERE id = ?5",
				)
				.run(ts, next.body.length, pack(next.body), step ?? null, last.id);
		else add(next.body, ts, origin, step, saved?.event.id);
	}

	/** Which of these activity entries kept a version. */
	keptFor(events: number[]): Set<number> {
		if (!events.length) return new Set();
		const rows = this.db
			.query("SELECT DISTINCT event FROM versions WHERE event IN (SELECT value FROM json_each(?))")
			.all(JSON.stringify(events)) as { event: number }[];
		return new Set(rows.map((r) => r.event));
	}

	/** Those of a document's text, oldest first, numbered from 1 (the number stays: none is dropped). */
	of(doc: string): TextVersion[] {
		const rows = this.db
			.query("SELECT id, ts, origin, step, event, len FROM versions WHERE doc = ? ORDER BY id")
			.all(doc) as Row[];
		return rows.map((r, i) => ({
			...r,
			n: i + 1,
			step: r.step ?? undefined,
			event: r.event ?? undefined,
		}));
	}

	/** The text of a version by its id (undefined if unknown). */
	text(id: number): string | undefined {
		const row = this.db.query("SELECT data FROM versions WHERE id = ?").get(id) as {
			data: Uint8Array;
		} | null;
		return row ? unpack(row.data) : undefined;
	}

	/**
	 * What an activity entry did to the text: the version before it (the empty text when there is
	 * none) and the last version it made. Undefined when the entry kept no version.
	 */
	ofEvent(event: number): EventText | undefined {
		const mine = this.db
			.query("SELECT id, doc FROM versions WHERE event = ? ORDER BY id")
			.all(event) as { id: number; doc: string }[];
		if (!mine.length) return undefined;
		const { doc } = mine[0]!;
		const all = this.of(doc);
		const first = all.findIndex((v) => v.id === mine[0]!.id);
		const last = all.find((v) => v.id === mine.at(-1)!.id)!;
		const before = first > 0 ? all[first - 1] : undefined;
		return {
			doc,
			before: before ? this.text(before.id)! : "",
			after: this.text(last.id)!,
			from: before?.n,
			to: last.n,
		};
	}
}
