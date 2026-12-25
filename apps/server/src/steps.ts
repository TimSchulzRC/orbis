// The steps a workspace knows: one user action or tool call each, its id on every row of the log it
// wrote. An undo is a step of its own that names the step it takes back.

import type { Database } from "bun:sqlite";

const MAX_UNDO_CHAIN = 20;
/** How many of an actor's latest steps are searched for the one to undo or redo. */
const RECENT = 50;

export class Steps {
	constructor(private db: Database) {}

	add(id: string, actor: string, undoes?: string) {
		this.db
			.query("INSERT OR IGNORE INTO steps (id, actor, ts, undoes) VALUES (?, ?, ?, ?)")
			.run(id, actor, Date.now(), undoes ?? null);
	}

	/** The documents it wrote; none when it is unknown or its rows are folded. */
	docs(id: string): string[] {
		const rows = this.db.query("SELECT DISTINCT doc FROM updates WHERE step = ?").all(id) as {
			doc: string;
		}[];
		return rows.map((r) => r.doc);
	}

	private undoes(id: string): string | undefined {
		const row = this.db.query("SELECT undoes FROM steps WHERE id = ?").get(id) as {
			undoes: string | null;
		} | null;
		return row?.undoes ?? undefined;
	}

	/** `redo` marks an undo of an undo. */
	state(id: string): { undoes?: string; redo?: boolean } {
		const undoes = this.undoes(id);
		return { undoes, redo: (undoes && !!this.undoes(undoes)) || undefined };
	}

	/** The undo that currently takes this step back, itself not undone. */
	activeUndo(id: string, depth = 0): string | undefined {
		if (depth > MAX_UNDO_CHAIN) return undefined;
		const undos = this.db
			.query("SELECT id FROM steps WHERE undoes = ? ORDER BY ts DESC, rowid DESC")
			.all(id) as { id: string }[];
		return undos.find((u) => !this.activeUndo(u.id, depth + 1))?.id;
	}

	/** The actor's last step that is not undone. */
	last(actor: string): string | undefined {
		const rows = this.db
			.query(
				"SELECT id FROM steps WHERE actor = ? AND undoes IS NULL ORDER BY ts DESC, rowid DESC LIMIT ?",
			)
			.all(actor, RECENT) as { id: string }[];
		return rows.find((s) => !this.activeUndo(s.id))?.id;
	}

	/** The actor's step that was undone last. */
	lastUndone(actor: string): string | undefined {
		const rows = this.db
			.query(
				"SELECT s.id, s.undoes FROM steps s JOIN steps t ON t.id = s.undoes WHERE t.actor = ? AND t.undoes IS NULL ORDER BY s.ts DESC, s.rowid DESC LIMIT ?",
			)
			.all(actor, RECENT) as { id: string; undoes: string }[];
		return rows.find((u) => this.activeUndo(u.undoes) === u.id)?.undoes;
	}

	/** Forgets the steps that no row of the log names any more. */
	dropUnused() {
		this.db
			.query("DELETE FROM steps WHERE id NOT IN (SELECT step FROM updates WHERE step IS NOT NULL)")
			.run();
	}
}
