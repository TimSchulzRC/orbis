// The activity: one entry per edit of a document, or per burst of edits (fold.ts says which join).

import type { Database } from "bun:sqlite";
import { type Item, isContentKind } from "@orbis/core/model";
import type { ActivityEvent, FieldChange } from "@orbis/core/protocol";
import { diffRecords, type Edit } from "./edit";
import { changeSize, type Foldable, folds, mergeChanges } from "./fold";
import type { Steps } from "./steps";
import type { Versions } from "./versions";

export interface SavedEvent {
	event: ActivityEvent;
	/** the edit joined the entry before it */
	merged: boolean;
}

export interface EventFilter {
	since?: number;
	doc?: string;
	docs?: string[];
	limit?: number;
	before?: number;
	/** a feed position: the time of an entry's last change, then its id */
	after?: { ts: number; id: number };
}

const bodyChanged = (changes: FieldChange[]) => changes.some((c) => c.field === "body");

/** The body change of an entry, marked when its versions can show what changed. */
const markDiff = (changes: FieldChange[]): FieldChange[] =>
	changes.map((c) => (c.field === "body" ? { ...c, diff: true } : c));

const typeTag = (i: Item) => (i.kind === "note" ? (i.type ?? "") : i.kind);

export class Events {
	private marked = 0;

	constructor(
		private db: Database,
		private steps: Steps,
		private versions: Versions,
	) {}

	/** The time of an entry written now: never before the last mark. */
	now(): number {
		return Math.max(Date.now(), this.marked);
	}

	/**
	 * A time that splits the activity: every entry written so far is older, every later one
	 * (a new one, or an earlier one a later edit folds into) is not – even in the same millisecond.
	 */
	mark(): number {
		// entries so far may carry the last mark itself (written in the same millisecond)
		this.marked = this.now() + 1;
		return this.marked;
	}

	/** The entry for an edit; undefined if it is not worth one. */
	save({ doc, prev, next, origin, step, ts }: Edit): SavedEvent | undefined {
		if (next.kind === "people") return undefined;
		// the settings doc shows only with its rules for agents (the workspace's)
		if (next.kind === "settings" && (!prev || prev.rules === next.rules)) return undefined;
		const { kind, changes } = diffRecords(prev, next);
		if (kind === "updated" && !changes.length) return undefined;
		// blank drafts (created, then left empty) say nothing
		const blank = !next.title.trim() && !next.body.trim();
		if (blank && (kind === "created" || kind === "deleted")) return undefined;

		const hasVersion = isContentKind(next.kind) && bodyChanged(changes);
		const grown = hasVersion && prev ? changeSize(prev.body, next.body) : 0;
		const saved = (
			id: number,
			changes: FieldChange[],
			diff: boolean,
			step?: string,
		): ActivityEvent => ({
			id,
			ts,
			doc,
			title: next.title,
			type: typeTag(next),
			kind,
			origin,
			changes: diff ? markDiff(changes) : changes,
			step,
			...(step && this.steps.state(step)),
		});

		const last = this.db
			.query(
				"SELECT id, ts, grown, kind, origin, changes, step FROM events WHERE doc = ? ORDER BY id DESC LIMIT 1",
			)
			.get(doc) as (Foldable & { id: number; changes: string }) | null;
		const isUndo = (s: string) => !!this.steps.state(s).undoes;
		if (last && folds(last, { kind, origin, step: step ?? null, ts }, isUndo)) {
			const merged = mergeChanges(JSON.parse(last.changes || "[]"), changes);
			// an entry of several steps names none: undoing one of them would take back a part of it
			const same = last.step === (step ?? null) ? step : undefined;
			this.db
				.query("UPDATE events SET ts = ?, title = ?, changes = ?, step = ?, grown = ? WHERE id = ?")
				.run(ts, next.title, JSON.stringify(merged), same ?? null, last.grown + grown, last.id);
			const diff = hasVersion || this.versions.keptFor([last.id]).size > 0;
			return { event: saved(last.id, merged, diff, same), merged: true };
		}
		const { id } = this.db
			.query(
				"INSERT INTO events (ts, grown, doc, title, type, kind, origin, changes, step, area) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id",
			)
			.get(
				ts,
				grown,
				doc,
				next.title,
				typeTag(next),
				kind,
				origin,
				JSON.stringify(changes),
				step ?? null,
				next.area,
			) as { id: number };
		return { event: saved(id, changes, hasVersion, step), merged: false };
	}

	/** When an entry last changed (undefined if unknown). */
	time(id: number): number | undefined {
		const row = this.db.query("SELECT ts FROM events WHERE id = ?").get(id) as {
			ts: number;
		} | null;
		return row?.ts;
	}

	/** Newest first by id; with `after`, those changed after that position, oldest change first. */
	list({ since, doc, docs, limit = 50, before, after }: EventFilter = {}): ActivityEvent[] {
		// an entry whose folded changes ended where they began (typed, then taken back) says nothing
		const where = ["NOT (kind = 'updated' AND changes = '[]')"];
		const args: (string | number)[] = [];
		const filter = (cond: string, ...values: (string | number)[]) => {
			where.push(cond);
			args.push(...values);
		};
		if (since) filter("ts >= ?", since);
		if (before) filter("id < ?", before);
		if (doc) filter("doc = ?", doc);
		if (after) filter("(ts > ? OR (ts = ? AND id > ?))", after.ts, after.ts, after.id);
		if (docs) filter("doc IN (SELECT value FROM json_each(?))", JSON.stringify(docs));
		const rows = this.db
			.query(
				`SELECT id, ts, doc, title, type, kind, origin, changes, step FROM events WHERE ${where.join(" AND ")} ORDER BY ${after ? "ts, id" : "id DESC"} LIMIT ?`,
			)
			.all(...args, limit) as (Omit<ActivityEvent, "step" | "changes"> & {
			step: string | null;
			changes: string | null;
		})[];
		const entries = rows.map(
			(r): ActivityEvent => ({
				...r,
				step: r.step ?? undefined,
				changes: JSON.parse(r.changes || "[]"),
				...(r.step && this.steps.state(r.step)),
			}),
		);
		const texts = entries.filter((e) => bodyChanged(e.changes)).map((e) => e.id);
		const kept = this.versions.keptFor(texts);
		for (const e of entries) if (kept.has(e.id)) e.changes = markDiff(e.changes);
		return entries;
	}
}
