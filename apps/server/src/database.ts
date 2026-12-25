// The SQLite file of a workspace: its tables and how it is opened.

import { Database } from "bun:sqlite";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { foldStoredEvents } from "./fold";
import { migrate } from "./migrate";

const SCHEMA = `CREATE TABLE IF NOT EXISTS updates (seq INTEGER PRIMARY KEY AUTOINCREMENT, doc TEXT NOT NULL, data BLOB NOT NULL, origin TEXT NOT NULL, ts INTEGER NOT NULL, uid TEXT NOT NULL, step TEXT, area TEXT NOT NULL);
  CREATE INDEX IF NOT EXISTS updates_doc ON updates(doc, seq);
  CREATE INDEX IF NOT EXISTS updates_step ON updates(step);
  CREATE INDEX IF NOT EXISTS updates_area ON updates(area, seq);
  CREATE TABLE IF NOT EXISTS docstate (id TEXT PRIMARY KEY, state BLOB NOT NULL, seq INTEGER NOT NULL);
  CREATE TABLE IF NOT EXISTS records (id TEXT PRIMARY KEY, area TEXT, data TEXT);
  CREATE TABLE IF NOT EXISTS events (id INTEGER PRIMARY KEY AUTOINCREMENT, ts INTEGER NOT NULL, doc TEXT NOT NULL, title TEXT, type TEXT, kind TEXT, origin TEXT, changes TEXT, step TEXT, area TEXT NOT NULL);
  CREATE INDEX IF NOT EXISTS events_doc ON events(doc, id);
  CREATE TABLE IF NOT EXISTS kv (key TEXT PRIMARY KEY, value TEXT);
  CREATE TABLE IF NOT EXISTS steps (id TEXT PRIMARY KEY, actor TEXT, ts INTEGER, undoes TEXT);
  CREATE INDEX IF NOT EXISTS steps_undoes ON steps(undoes);
  CREATE TABLE IF NOT EXISTS versions (id INTEGER PRIMARY KEY AUTOINCREMENT, doc TEXT NOT NULL, ts INTEGER NOT NULL, origin TEXT NOT NULL, step TEXT, event INTEGER, len INTEGER NOT NULL, data BLOB NOT NULL);
  CREATE INDEX IF NOT EXISTS versions_doc ON versions(doc, id);
  CREATE INDEX IF NOT EXISTS versions_event ON versions(event);
  CREATE TABLE IF NOT EXISTS purged (id TEXT PRIMARY KEY, area TEXT NOT NULL, seq INTEGER NOT NULL);
  CREATE TABLE IF NOT EXISTS purged_rows (uid TEXT PRIMARY KEY);`;

/** `grown`: the characters of text an entry's edits changed (fold.ts). Entries from before fold as new ones do. */
function EVENT_GROWN(db: Database) {
	db.exec("ALTER TABLE events ADD grown INTEGER NOT NULL DEFAULT 0");
	foldStoredEvents(db);
}

export function openDatabase(dir: string): Database {
	mkdirSync(dir, { recursive: true });
	const db = new Database(join(dir, "orbis.db"));
	// A checkpoint restarts the WAL but keeps the file as large as the largest write (an import,
	// a rebuild of all records). The limit cuts it back at the next commit. 8 MB is twice what the
	// automatic checkpoint (1000 pages) lets the WAL reach, so everyday writes never shrink it.
	db.exec(
		`PRAGMA journal_mode = WAL; PRAGMA journal_size_limit = ${8 * 1024 * 1024}; PRAGMA synchronous = NORMAL; PRAGMA secure_delete = ON;`,
	);
	migrate(db, [SCHEMA, EVENT_GROWN]);
	return db;
}
