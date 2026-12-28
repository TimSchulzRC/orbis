// The server's replica of a workspace: Y.Docs loaded on use, and a plain record of every document
// for queries, search, activity and the mirror. A change goes to the log (log.ts) at once and to
// the devices from there. A moment later flush() saves the document's snapshot and record and notes
// the edit in the activity (events.ts) and the versions of its text (versions.ts). Only the records
// stay in memory for all documents; a start reads them without decoding any Y.Doc.

import type { Database } from "bun:sqlite";
import { Index } from "@orbis/core/graph";
import { LANGS, type Lang } from "@orbis/core/i18n";
import {
	areaOf,
	type FileMeta,
	type Item,
	type ItemInit,
	initItem,
	isContent,
	META_TYPE,
	metaMap,
	newId,
	PERSONAL,
	RECORD_VERSION,
	readItem,
	SETTINGS_ID,
} from "@orbis/core/model";
import type { ActivityEvent } from "@orbis/core/protocol";
import { createIndex, indexRecord, type SearchIndex } from "@orbis/core/search";
import { resolveCascade } from "@orbis/core/trash";
import * as Y from "yjs";
import { capFuture } from "./clock";
import { openDatabase } from "./database";
import { Events } from "./events";
import { Log, type LogRow } from "./log";
import { Steps } from "./steps";
import { Versions } from "./versions";

/** A change for a document of another area than the one it was sent for. */
export class AreaError extends Error {}

type Listener = {
	update?: (row: LogRow, conn?: unknown) => void;
	event?: (e: ActivityEvent) => void;
	record?: (r: Item) => void;
	purge?: (ids: string[], area: string) => void;
};

interface Change {
	doc: string;
	data: Uint8Array;
	origin: string;
	step?: string;
	area?: string;
	/** not worth an activity entry */
	quiet?: boolean;
}

/** What the next flush saves for a document. */
interface Pending {
	/** its record before the changes */
	prev?: Item;
	origins: Set<string>;
	quiet: boolean;
	step?: string;
}

/** While an atomic call runs: its changes, and the records it changed as they were before. */
interface Held {
	changes: Change[];
	before: Map<string, Item | undefined>;
}

/** How many documents stay in memory when not in use (least recently used go first). */
const CACHE_SIZE = 200;
const FLUSH_DELAY_MS = 250;
/** Until a flush that failed is tried again. */
const FLUSH_RETRY_MS = 5000;
/** Rows appended between two compactions: no timer, a server that writes nothing needs none. */
export const COMPACT_AFTER_ROWS = 10_000;

export class Store {
	readonly db: Database;
	readonly log: Log;
	readonly steps: Steps;
	readonly versions: Versions;
	readonly events: Events;
	/** LRU order, oldest first. Not every document is here. */
	readonly loaded = new Map<string, Y.Doc>();
	/** Also for documents not in memory, since sync's area check needs it. */
	private areas = new Map<string, string>();
	readonly records = new Map<string, Item>();
	/** A file's whole text where it is kept apart from its facts (Blobs.text); the search reads that. */
	fileText?: (f: FileMeta) => string | undefined;
	private listeners = new Set<Listener>();
	/** Documents changed since the last flush that worked. */
	private pending = new Map<string, Pending>();
	private stepCtx: { id: string; actor: string; undoes?: string } | null = null;
	private timer: ReturnType<typeof setTimeout> | null = null;
	private trimTimer: ReturnType<typeof setTimeout> | null = null;
	private appended = 0;
	private _ix?: Index;
	/** The records changed since `_ix` was made. */
	private stale = false;
	private _search?: SearchIndex;
	private held: Held | null = null;

	constructor(
		readonly dir: string,
		private cacheSize = CACHE_SIZE,
	) {
		this.db = openDatabase(dir);
		this.log = new Log(this.db);
		this.steps = new Steps(this.db);
		this.versions = new Versions(this.db);
		this.events = new Events(this.db, this.steps, this.versions);
		this.load();
		if (!this.kvGet("serverId")) this.kvSet("serverId", newId());
	}

	/** A device seeing a different id knows it met a new server. */
	get serverId(): string {
		return this.kvGet("serverId")!;
	}

	/**
	 * Records come from the records table. Only documents whose record may miss changes are read as
	 * Y.Docs: those without a record (new database, RECORD_VERSION changed) and those with log rows
	 * after the last complete flush (the server stopped before it).
	 */
	private load() {
		if (this.kvGet("recordVersion") !== String(RECORD_VERSION)) {
			this.db.exec("DELETE FROM records");
			this.kvSet("recordVersion", String(RECORD_VERSION));
		}
		for (const r of this.db.query("SELECT id, area, data FROM records").all() as {
			id: string;
			area: string | null;
			data: string | null;
		}[]) {
			if (r.area) this.areas.set(r.id, r.area);
			if (r.data) this.records.set(r.id, JSON.parse(r.data) as Item);
		}
		const stale = this.db
			.query(
				"SELECT id FROM docstate WHERE id NOT IN (SELECT id FROM records) UNION SELECT doc FROM updates WHERE seq > ?",
			)
			.all(Number(this.kvGet("flushed") ?? 0)) as { id: string }[];
		if (stale.length)
			this.db.transaction(() => {
				for (const { id } of stale) {
					const doc = this.read(id)!;
					this.noteArea(id, doc);
					const rec = readItem(id, doc);
					if (rec) this.records.set(id, rec);
					this.save(id, doc, rec);
				}
				this.kvSet("flushed", String(this.log.seq));
			})();
		resolveCascade(this.records);
	}

	/** A document's snapshot and record; `rec` as readItem returned it, before resolveCascade. */
	private save(id: string, doc: Y.Doc, rec: Item | null) {
		this.db
			.query("INSERT OR REPLACE INTO docstate (id, state, seq) VALUES (?, ?, ?)")
			.run(id, Y.encodeStateAsUpdate(doc), this.log.seq);
		this.db
			.query("INSERT OR REPLACE INTO records (id, area, data) VALUES (?, ?, ?)")
			.run(id, this.areas.get(id) ?? null, rec && JSON.stringify(rec));
	}

	/** Drops a document from memory. */
	private forget(id: string) {
		this.pending.delete(id);
		this.loaded.delete(id);
		this.areas.delete(id);
		this.records.delete(id);
		if (this._search?.has(id)) this._search.discard(id);
	}

	/** Built by the first search: only agents search here, the app searches its own copy. */
	get searchIndex(): SearchIndex {
		if (!this._search) {
			const index = createIndex();
			for (const rec of this.records.values()) this.indexForSearch(rec, index);
			this._search = index; // only once it is whole: a file's text may fail to read
		}
		return this._search;
	}

	private indexForSearch(rec: Item, index = this._search) {
		if (!index) return;
		const text = rec.file && this.fileText?.(rec.file);
		indexRecord(index, text ? { ...rec, file: { ...rec.file!, text } } : rec);
	}

	// ---------- documents ----------

	/** The snapshot and the log rows after it: those exist only after a crash before a flush. */
	private stored(id: string): Uint8Array[] {
		const snap = this.db.query("SELECT state, seq FROM docstate WHERE id = ?").get(id) as {
			state: Uint8Array;
			seq: number;
		} | null;
		const rows = this.log.of(id, snap?.seq ?? 0);
		return snap ? [snap.state, ...rows] : rows;
	}

	private read(id: string): Y.Doc | null {
		const parts = this.stored(id);
		if (!parts.length) return null;
		const doc = new Y.Doc({ guid: id, gc: true });
		for (const u of parts) Y.applyUpdate(doc, u);
		return doc;
	}

	/** Unknown ids get a new, empty doc. */
	getDoc(id: string): Y.Doc {
		let doc = this.loaded.get(id);
		if (doc) {
			this.loaded.delete(id); // re-insert to mark it most recently used
			this.loaded.set(id, doc);
			return doc;
		}
		doc = this.read(id) ?? new Y.Doc({ guid: id, gc: true });
		this.loaded.set(id, doc);
		this.scheduleTrim();
		return doc;
	}

	/** Not right away: whoever is running may still hold documents it got in the same call. */
	private scheduleTrim() {
		if (this.loaded.size > this.cacheSize && !this.trimTimer)
			this.trimTimer = setTimeout(() => this.trim(), 0);
	}

	/**
	 * Never drops a doc with changes not yet in its snapshot or during an atomic call, so reloading
	 * it from the database gives exactly the state it had.
	 */
	trim() {
		if (this.trimTimer) clearTimeout(this.trimTimer);
		this.trimTimer = null;
		if (this.held) return;
		let over = this.loaded.size - this.cacheSize;
		for (const id of this.loaded.keys()) {
			if (over <= 0) break;
			if (this.pending.has(id)) continue;
			this.loaded.delete(id);
			over--;
		}
	}

	/** Does not load the document into memory. */
	stateOf(id: string): Uint8Array {
		const doc = this.loaded.get(id);
		if (doc) return Y.encodeStateAsUpdate(doc);
		const parts = this.stored(id);
		if (parts.length === 1) return parts[0]!;
		if (parts.length) return Y.mergeUpdates(parts);
		return Y.encodeStateAsUpdate(new Y.Doc());
	}

	private noteArea(id: string, doc: Y.Doc) {
		const area = metaMap(doc).has("area") ? areaOf(doc) : undefined;
		if (area) this.areas.set(id, area);
		else this.areas.delete(id);
	}

	/** Undefined if unknown. */
	areaOf(id: string): string | undefined {
		return this.areas.get(id);
	}

	// ---------- changes ----------

	on(l: Listener) {
		this.listeners.add(l);
		return () => this.listeners.delete(l);
	}

	/** An update a device sent. Throws AreaError for a document of another area: areas never mix through sync. */
	applyRemote(
		id: string,
		data: Uint8Array,
		origin: string,
		conn?: unknown,
		step?: string,
		area = PERSONAL,
	) {
		if (this.log.purged.has(id)) return; // a device that missed the purge
		const known = this.areaOf(id);
		if (known && known !== area)
			throw new AreaError(`${id} belongs to the area ${known}, not ${area}`);
		const doc = this.getDoc(id);
		const before = Y.encodeStateVector(doc);
		Y.applyUpdate(doc, data);
		this.noteArea(id, doc);
		// Skip log rows only for true duplicates (re-sent outbox items). An update whose
		// dependencies are missing is parked by Yjs without changing the state vector –
		// it must still be logged and relayed, or it would be acked and then lost.
		const parked = doc.store.pendingStructs !== null || doc.store.pendingDs !== null;
		const same = Buffer.compare(before, Y.encodeStateVector(doc)) === 0;
		if (!parked && same && !deletes(data)) return;
		this.write([{ doc: id, data, origin, step, area }], conn);
		capFuture(this, id);
	}

	/** Every change `fn` makes carries one step id, so one undo takes it all back. Nested calls join the outer step. */
	step<T>(actor: string, fn: (step: string) => T, opts: { undoes?: string } = {}): T {
		if (this.stepCtx) return fn(this.stepCtx.id);
		this.stepCtx = { id: `s${newId()}`, actor, undoes: opts.undoes };
		try {
			return fn(this.stepCtx.id);
		} finally {
			this.stepCtx = null;
		}
	}

	/** For changes made on the server itself (tools, imports). */
	change(
		id: string,
		origin: string,
		fn: (doc: Y.Doc) => void,
		{ quiet }: { quiet?: boolean } = {},
	) {
		if (this.log.purged.has(id)) return;
		const doc = this.getDoc(id);
		const before = Y.encodeStateVector(doc);
		doc.transact(() => fn(doc));
		this.noteArea(id, doc);
		const data = Y.encodeStateAsUpdate(doc, before);
		if (data.length <= 2) return; // an empty Yjs update is 2 bytes
		const change = { doc: id, data, origin, step: this.stepCtx?.id, quiet };
		if (this.held) this.hold(change);
		else this.write([change]);
	}

	create(init: ItemInit, origin: string, opts: { id?: string; quiet?: boolean } = {}): string {
		const id = opts.id ?? newId();
		this.change(id, origin, (doc) => initItem(doc, { createdBy: origin, ...init }), opts);
		this.flush();
		return id;
	}

	/**
	 * All or nothing. Changes are visible to reads at once but reach the log, devices and activity
	 * only if `fn` returns. On a throw every touched document is reloaded from the database.
	 */
	atomic<T>(fn: () => T): T {
		if (this.held) return fn(); // nested: part of the outer call
		const { changes, before }: Held = { changes: [], before: new Map() };
		this.held = { changes, before };
		const end = () => {
			this.held = null;
			// records as before the call, so the activity sees what really changed
			for (const [id, prev] of before) {
				if (prev) this.records.set(id, prev);
				else this.records.delete(id);
			}
			resolveCascade(this.records);
		};
		let res: T;
		try {
			res = fn();
		} catch (e) {
			end();
			this.reload(before.keys());
			throw e;
		}
		end();
		this.write(changes);
		this.flush();
		return res;
	}

	/** Inside an atomic call: reads see the change (records, index), the log does not. */
	private hold(change: Change) {
		const { changes, before } = this.held!;
		const id = change.doc;
		changes.push(change);
		if (!before.has(id)) before.set(id, this.records.get(id));
		const rec = readItem(id, this.getDoc(id));
		if (rec) this.records.set(id, rec);
		resolveCascade(this.records);
		this.stale = true;
	}

	/**
	 * Drops changes that never reached the log: the next use reads the documents from the database.
	 * Their records are already those from before.
	 */
	private reload(ids: Iterable<string>) {
		for (const id of ids) {
			this.loaded.delete(id);
			const doc = this.read(id);
			if (doc) this.noteArea(id, doc);
			else this.areas.delete(id);
			const rec = this.records.get(id);
			if (rec) this.indexForSearch(rec);
			else if (this._search?.has(id)) this._search.discard(id);
		}
		this.stale = true;
	}

	/**
	 * Logs changes, all or none, sends them to the devices and marks the documents for the next
	 * flush. Throws if the log can't take them (a full disk), and the documents are as before.
	 */
	private write(changes: Change[], conn?: unknown) {
		let rows: LogRow[];
		try {
			rows = this.db.transaction(() =>
				changes.map(({ doc, data, origin, step, area = this.areaOf(doc) ?? PERSONAL }) => {
					if (step)
						this.steps.add(
							step,
							origin,
							this.stepCtx?.id === step ? this.stepCtx.undoes : undefined,
						);
					return this.log.append({ doc, area, data, origin, step });
				}),
			)();
		} catch (e) {
			this.reload(changes.map((c) => c.doc));
			throw e;
		}
		for (const [i, row] of rows.entries()) {
			const { doc, origin, step, quiet = false } = changes[i]!;
			this.log.seq = row.seq;
			// on the next tick: not inside the caller's step or transaction
			if (++this.appended === COMPACT_AFTER_ROWS) setTimeout(() => this.compact(), 0);
			const p = this.pending.get(doc) ?? {
				prev: this.records.get(doc),
				origins: new Set<string>(),
				quiet,
			};
			p.origins.add(origin);
			if (step) p.step = step;
			p.quiet = p.quiet && quiet;
			this.pending.set(doc, p);
			for (const l of this.listeners) l.update?.(row, conn);
		}
		if (rows.length) this.flushIn(FLUSH_DELAY_MS);
	}

	private flushIn(ms: number) {
		this.timer ??= setTimeout(() => this.flush(), ms);
	}

	/**
	 * Saves the changed documents: snapshot, record, search index, activity, versions. If the
	 * database can't take them now, it tries again later. Nobody who made a change needs to know:
	 * the log has it, and a start without the flush reads it from there.
	 */
	flush() {
		if (this.held) return; // saved when the atomic call ends
		if (this.timer) clearTimeout(this.timer);
		this.timer = null;
		if (!this.pending.size) return;
		const pending = [...this.pending].map(([id, p]) => ({
			...p,
			id,
			rec: readItem(id, this.getDoc(id)),
		}));
		for (const { id, rec } of pending) if (rec) this.records.set(id, rec);
		// deleted with their root, or back with it: they change without an edit of their own
		const changed = new Set(resolveCascade(this.records));
		for (const { id, rec } of pending) if (rec) changed.add(id);
		const save = this.db.transaction(() => {
			const events: ActivityEvent[] = [];
			for (const { id, rec, prev, origins, step, quiet } of pending) {
				this.save(id, this.getDoc(id), rec);
				if (!rec) continue;
				const next = this.records.get(id)!;
				const origin = [...origins].join(", ");
				const edit = { doc: id, prev, next, origin, step, ts: this.events.now() };
				const saved = quiet ? undefined : this.events.save(edit);
				if (saved) events.push(saved.event);
				this.versions.save(edit, saved);
			}
			// every log row so far is in a snapshot and a record: write() marks the document pending
			this.kvSet("flushed", String(this.log.seq));
			return events;
		});
		let events: ActivityEvent[] = [];
		try {
			events = save();
			this.pending.clear();
		} catch (e) {
			console.error("[store] could not save, trying again:", e);
			this.flushIn(FLUSH_RETRY_MS);
		}
		this.stale = true;
		this.scheduleTrim();
		const records = [...changed].map((id) => this.records.get(id)!);
		for (const r of records) this.indexForSearch(r);
		for (const r of records) for (const l of this.listeners) l.record?.(r);
		for (const e of events) for (const l of this.listeners) l.event?.(e);
	}

	/**
	 * Deletes documents for good, with everything the database holds about them. Devices are told
	 * to drop theirs. The database overwrites freed pages (secure_delete), and the WAL is emptied.
	 */
	purge(ids: string[]) {
		if (this.held) throw new Error("purge inside an atomic call");
		this.flush();
		const byArea = Map.groupBy(ids, (id) => this.areaOf(id) ?? PERSONAL);
		this.db.transaction(() => {
			for (const [area, of] of byArea) this.log.purge(area, of);
			for (const [table, key] of [
				["events", "doc"],
				["versions", "doc"],
				["docstate", "id"],
				["records", "id"],
			])
				this.db
					.query(`DELETE FROM ${table} WHERE ${key} IN (SELECT value FROM json_each(?))`)
					.run(JSON.stringify(ids));
			this.steps.dropUnused();
		})();
		// not before the commit: a purge that failed must leave the documents as they were
		for (const id of ids) {
			this.log.purged.add(id);
			this.forget(id);
		}
		resolveCascade(this.records);
		this.stale = true;
		for (const [area, of] of byArea) for (const l of this.listeners) l.purge?.(of, area);
		this.db.exec("PRAGMA wal_checkpoint(TRUNCATE)");
	}

	/** Folds the log's old rows and forgets their steps. Runs by itself after every COMPACT_AFTER_ROWS rows. Returns the rows removed. */
	compact(): number {
		this.appended = 0;
		if (this.held) return 0;
		this.flush();
		return this.db.transaction(() => {
			const removed = this.log.fold();
			this.steps.dropUnused();
			return removed;
		})();
	}

	// ---------- reading ----------

	/**
	 * The documents a replica of the area needs when it has the log up to `since`. A new device gets
	 * all of them, in the order it can use them: settings and types, the notes from the last changed
	 * on, then files with their long texts.
	 */
	docsSince(area: string, since: number): string[] {
		if (since > 0) return this.log.docsSince(area, since);
		const rank = (r?: Item) =>
			r?.kind === "settings" || r?.type === META_TYPE ? 0 : r?.kind === "file" ? 2 : 1;
		return [...this.areas]
			.filter(([, a]) => a === area)
			.map(([id]) => ({ id, r: this.records.get(id) }))
			.sort((a, b) => rank(a.r) - rank(b.r) || (b.r?.updated ?? 0) - (a.r?.updated ?? 0))
			.map(({ id }) => id);
	}

	live(): Item[] {
		return [...this.records.values()].filter(isContent);
	}

	/** Made anew when it is asked for after a change, from the last one where that still holds. */
	index(): Index {
		if (!this._ix || this.stale) this._ix = new Index(this.records, this._ix);
		this.stale = false;
		return this._ix;
	}

	/** The language of the setup. */
	lang(): Lang {
		const lang = this.records.get(SETTINGS_ID)?.settings?.setupLang;
		return LANGS.find((l) => l === lang) ?? "de";
	}

	/** What still waits for a flush is in the log. */
	close() {
		if (this.timer) clearTimeout(this.timer);
		this.db.close();
	}

	private kvGet(key: string): string | undefined {
		const row = this.db.query("SELECT value FROM kv WHERE key = ?").get(key) as {
			value: string;
		} | null;
		return row?.value;
	}

	private kvSet(key: string, value: string) {
		this.db.query("INSERT OR REPLACE INTO kv (key, value) VALUES (?, ?)").run(key, value);
	}
}

/** Whether an update deletes something: deleting alone does not advance the state vector. */
function deletes(update: Uint8Array): boolean {
	try {
		return Y.decodeUpdate(update).ds.clients.size > 0;
	} catch {
		return true;
	}
}
