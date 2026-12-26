// A device's full offline replica of the server's data. Platform-free: storage, the server
// connection and questions to the user come from the RepoHost.

import type { PurgeRequest, PurgeResult, UndoRequest } from "@orbis/core/api";
import {
	addComment,
	closeThread,
	deleteComment,
	type NewComment,
	putBackComments,
	tell,
} from "@orbis/core/comments";
import { MINUTE_MS, quarterHour } from "@orbis/core/date";
import { Index } from "@orbis/core/graph";
import { inboxMark } from "@orbis/core/inbox";
import { renameLinksIn } from "@orbis/core/links";
import {
	addRef,
	appendUpdate,
	areaOf,
	FORMAT,
	type FreeValue,
	type InboxMark,
	type Item,
	type ItemInit,
	isContent,
	moveRef,
	newId,
	PERSONAL,
	type PropDef,
	putBackUpdate,
	RECORD_VERSION,
	readItem,
	removeUpdate,
	replaceBody,
	SETTINGS_ID,
	setExtra,
	setInboxMark,
	setMember,
	setMeta,
	setPlace,
	setRel,
	setRules,
	touch,
	type Value,
} from "@orbis/core/model";
import { personOrigin } from "@orbis/core/origin";
import {
	applyRelWrite,
	checkOff,
	keepInInbox,
	planRelation,
	setPinned,
} from "@orbis/core/placement";
import {
	type ActivityEvent,
	type ClientMsg,
	fromB64,
	type ServerMsg,
	toB64,
} from "@orbis/core/protocol";
import { createIndex, indexRecord, searchIds } from "@orbis/core/search";
import type { Writer } from "@orbis/core/setup";
import { nextPinKey } from "@orbis/core/sortkey";
import { initEntry, putBack, startWith, template, writeProp, writeProps } from "@orbis/core/traits";
import { deleteItem, resolveCascade, restoreItem } from "@orbis/core/trash";
import * as Y from "yjs";
import type { Cursor, RepoHost, StoredRow, SyncSocket, TabMsg } from "./host";
import { Outbox } from "./outbox";
import { Peers } from "./presence";
import { Steps } from "./steps";

export type * from "./host";
export { PUSH_DELAY } from "./outbox";
export type { Peer, Peers } from "./presence";

// where an update comes from, when not from a change made here
const REMOTE = Symbol("remote");
const LOAD = Symbol("load");
const TAB = Symbol("tab");

/** One area until teams come; the single sync cursor belongs to it. */
const AREAS = [PERSONAL];

/** What typing changes elsewhere on the page (links, lists) shows once it pauses this long. */
const TYPING_PAUSE_MS = 300;
/** How often the app shows what has come in while the device catches up. */
const CATCH_UP_MS = 300;
const SEARCH_DEBOUNCE_MS = 400;
/** The search index is built in slices of this length, so it never holds up the app. */
const SEARCH_SLICE_MS = 8;
const PING_MS = 25_000;
const FIRST_RETRY_MS = 1000;
const MAX_RETRY_MS = 30_000;
const MAX_EVENTS = 100;

// SyncSocket.readyState
const CONNECTING = 0;
const OPEN = 1;

export interface SyncStatus {
	loaded: boolean;
	online: boolean;
	synced: boolean; // initial catch-up done in this session
	readonly pending: number; // local changes not yet acked
	lastSeq: number;
}

type Listener = () => void;

export class Repo {
	/** Decoded documents. The others wait in `stored` until first use (getDoc). */
	docs = new Map<string, Y.Doc>();
	private stored = new Map<string, Uint8Array>();
	records = new Map<string, Item>();
	/** Counts the changes of `records`. */
	version = 0;
	/** The version the app was last told of. */
	private toldVersion = 0;
	/** Counts the changes of `status` and `events`. */
	private statusVersion = 0;
	readonly status: SyncStatus;
	events: ActivityEvent[] = [];
	readonly device: string;
	/** Who else is where in this workspace, and where this device is. */
	readonly peers = new Peers((at) => {
		for (const area of AREAS) this.send({ t: "presence", area, at });
	});

	private db: RepoHost["storage"];
	private outbox: Outbox;
	private steps = new Steps();
	private searchIndex = createIndex();
	private ix: { v: number; index: Index } | null = null;
	/** The quarter of an hour the app last showed the data in. */
	private quarter = quarterHour();

	private dirty = new Set<string>();
	private searchDirty = new Set<string>();
	private flushScheduled = false;
	/** All changes since the last flush were typed into a text, here or in another tab. */
	private onlyTyped = true;
	private catchingUp = false;
	private tellTimer: ReturnType<typeof setTimeout> | null = null;
	private searchTimer: ReturnType<typeof setTimeout> | null = null;
	/** Documents the server deleted for good: never applied or sent again. */
	private purged = new Set<string>();

	private ws: SyncSocket | null = null;
	private retry = 0;
	private inbox: Promise<void> = Promise.resolve();
	private serverId: string | undefined;
	private serverFormat = 0;
	private lastId: Cursor["lastId"];
	/** Something could not be stored: lastSeq stops, so the server sends it again later. */
	private persistFailed = false;
	private tooNewShown = false;

	private listeners = new Set<Listener>();
	private eventListeners = new Set<(e: ActivityEvent) => void>();
	private blobListeners = new Set<(hash: string) => void>();
	private purgeListeners = new Set<(items: Item[]) => void>();

	constructor(private host: RepoHost) {
		this.db = host.storage;
		this.device = host.device;
		const outbox = new Outbox(
			this.db,
			(msg) => this.send(msg),
			() => {
				this.persistFailed = true;
			},
		);
		this.outbox = outbox;
		this.status = {
			loaded: false,
			online: false,
			synced: false,
			lastSeq: 0,
			get pending() {
				return outbox.size;
			},
		};
	}

	/** The account that works here; none in a workspace on this device alone. */
	private get me(): string | undefined {
		return this.host.person?.id;
	}

	/** Who writes and who can be assigned. The members are read only when a status sets somebody. */
	private get team(): Pick<Index, "me" | "members"> {
		return { me: this.me, members: () => this.index().members() };
	}

	/** e.g. "web:Tim;u=…;d=Mac-x3f9" */
	get origin(): string {
		return this.host.person ? personOrigin(this.host.person, this.device) : `web:${this.device}`;
	}

	/** Whom updates and comments name as their writer. */
	private get author(): string {
		return this.host.person ? this.origin : "you";
	}

	async init() {
		await this.db.open();
		this.host.persist?.();
		const { rows, outbox, lastSeq, lastId } = await this.db.load();
		const byDoc = new Map<string, { keys: unknown[]; updates: Uint8Array[]; r?: StoredRow["r"] }>();
		for (const row of rows) {
			const e = byDoc.get(row.d) ?? { keys: [], updates: [] };
			e.keys.push(row.key);
			e.updates.push(row.u);
			e.r = row.r;
			byDoc.set(row.d, e);
		}
		const toCompact: [string, unknown[]][] = [];
		for (const [id, e] of byDoc) {
			// one compacted row with a current record: no need to decode the document now
			if (e.updates.length === 1 && e.r?.v === RECORD_VERSION) {
				this.stored.set(id, e.updates[0]!);
				if (e.r.item) this.records.set(id, e.r.item);
				this.searchDirty.add(id);
				continue;
			}
			const doc = this.getDoc(id);
			Y.applyUpdate(doc, e.updates.length === 1 ? e.updates[0]! : Y.mergeUpdates(e.updates), LOAD);
			this.dirty.add(id);
			this.searchDirty.add(id);
			toCompact.push([id, e.keys]);
		}
		this.outbox.load(outbox);
		this.status.lastSeq = lastSeq ?? 0;
		this.lastId = lastId;
		this.materialize();
		this.reindexSoon();
		this.status.loaded = true;
		this.statusVersion++;
		this.tell();
		this.compact(toCompact).catch((e) => console.warn("compact failed", e));

		this.host.tabs?.listen((msg) => this.applyFromTab(msg));
		this.connect();
		this.host.onWake?.(() => {
			this.timePassed();
			if (!this.status.online) this.connect();
		});
		// not one timer up to the next quarter: timers stand still while the computer sleeps
		setInterval(() => this.timePassed(), MINUTE_MS);
	}

	/**
	 * The app shows the data anew each quarter of an hour, also offline and with no change: what is
	 * due or overdue and what is back in the inbox depends on the day.
	 */
	private timePassed() {
		const now = quarterHour();
		if (now === this.quarter) return;
		this.quarter = now;
		this.recordsChanged();
	}

	/** Replaces the stored rows of each decoded document by one row with its record. */
	private async compact(docs: [string, unknown[]][]) {
		if (!docs.length) return;
		await this.db.compact(
			docs.map(([id, keys]) => {
				const doc = this.docs.get(id)!;
				return {
					keys,
					row: {
						d: id,
						u: Y.encodeStateAsUpdate(doc),
						r: { v: RECORD_VERSION, item: readItem(id, doc) },
					},
				};
			}),
		);
	}

	subscribe = (l: Listener) => {
		this.listeners.add(l);
		return () => this.listeners.delete(l);
	};
	getVersion = () => this.toldVersion;
	getStatusVersion = () => this.statusVersion;

	onEvent(l: (e: ActivityEvent) => void) {
		this.eventListeners.add(l);
		return () => this.eventListeners.delete(l);
	}

	/** Tells the app that the data changed. */
	private tell() {
		if (this.tellTimer) clearTimeout(this.tellTimer);
		this.tellTimer = null;
		this.toldVersion = this.version;
		for (const l of this.listeners) l();
	}

	private recordsChanged() {
		this.version++;
		this.tell();
	}

	private statusChanged() {
		this.statusVersion++;
		for (const l of this.listeners) l();
	}

	/** Has this device any data? */
	get hasData(): boolean {
		return this.docs.size > 0 || this.stored.size > 0;
	}

	getDoc(id: string): Y.Doc {
		let doc = this.docs.get(id);
		if (doc) return doc;
		doc = new Y.Doc({ guid: id });
		this.docs.set(id, doc);
		const stored = this.stored.get(id);
		if (stored) {
			this.stored.delete(id);
			Y.applyUpdate(doc, stored, LOAD);
		}
		doc.on("update", (update: Uint8Array, origin: unknown, _doc: Y.Doc, tr: Y.Transaction) => {
			if (origin === LOAD) return;
			// remote updates are persisted in bulk by the sync handler
			if (origin !== REMOTE && origin !== TAB) this.local(id, update, tr);
			// change() gives no origin, an open editor does
			this.touch(id, origin !== REMOTE && origin !== null);
		});
		return doc;
	}

	private touch(id: string, typed: boolean) {
		this.dirty.add(id);
		this.searchDirty.add(id);
		this.onlyTyped &&= typed;
		this.reindexSoon();
		if (this.flushScheduled) return;
		this.flushScheduled = true;
		queueMicrotask(() => {
			this.flushScheduled = false;
			this.materialize();
			if (this.onlyTyped) {
				if (this.tellTimer) clearTimeout(this.tellTimer);
				this.tellTimer = setTimeout(() => this.tell(), TYPING_PAUSE_MS);
			} else if (this.catchingUp) this.tellTimer ??= setTimeout(() => this.tell(), CATCH_UP_MS);
			else this.tell();
			this.onlyTyped = true;
		});
	}

	private materialize() {
		this.version++;
		for (const id of this.dirty) {
			const rec = readItem(id, this.docs.get(id)!);
			if (rec) this.records.set(id, rec);
		}
		this.dirty.clear();
		for (const id of resolveCascade(this.records)) this.searchDirty.add(id);
	}

	private reindexSoon(wait = SEARCH_DEBOUNCE_MS) {
		this.searchTimer ??= setTimeout(() => {
			this.searchTimer = null;
			this.reindex(SEARCH_SLICE_MS);
			if (this.searchDirty.size) this.reindexSoon(0);
		}, wait);
	}

	/** Brings the search index up to date, or as far as it gets in `ms`. */
	private reindex(ms = Number.POSITIVE_INFINITY) {
		const end = Date.now() + ms;
		for (const id of this.searchDirty) {
			const r = this.records.get(id);
			if (r) indexRecord(this.searchIndex, r);
			this.searchDirty.delete(id);
			if (Date.now() > end) return;
		}
	}

	/** A change made here: stored, sent to the server and to the other tabs. */
	private local(id: string, update: Uint8Array, tr: Y.Transaction) {
		const step = this.steps.of(id, tr);
		this.outbox.add({ d: id, s: step, a: areaOf(tr.doc) }, update, this.steps.typing);
		this.host.tabs?.post({ d: id, u: update });
	}

	/**
	 * Runs `fn` as a step of its own: not joined to typing just before, and typing right after
	 * starts a new one. Returns the step's id (to undo it), undefined if nothing changed.
	 */
	ownStep(fn: () => void): string | undefined {
		const step = this.steps.own(fn);
		if (step) this.outbox.pushAfterTick(); // it waited as typing
		return step;
	}

	/** Resolves once every change so far is stored on this device. */
	saved(): Promise<void> {
		return this.outbox.saved();
	}

	private applyFromTab(msg: TabMsg) {
		if (this.purged.has(msg.d)) return;
		Y.applyUpdate(this.getDoc(msg.d), msg.u, TAB);
	}

	connect() {
		if (this.ws && (this.ws.readyState === OPEN || this.ws.readyState === CONNECTING)) return;
		const ws = this.host.connect();
		this.ws = ws;
		let ping: ReturnType<typeof setInterval> | undefined;
		ws.onopen = () => {
			this.status.online = true;
			this.status.synced = false;
			this.statusChanged();
			// the outbox is pushed only after the server's "welcome" was checked
			for (const area of AREAS)
				this.send({
					t: "hello",
					area,
					since: this.status.lastSeq,
					sinceId: this.lastId,
					device: this.device,
				});
			this.peers.connected();
			ping = setInterval(() => this.send({ t: "ping" }), PING_MS);
		};
		// strictly in order: the server identity check must finish before updates apply
		ws.onmessage = (ev) => {
			const msg = JSON.parse(ev.data) as ServerMsg;
			this.inbox = this.inbox
				.then(() => (this.ws === ws ? this.onMessage(msg) : undefined))
				.catch((e) => console.error("sync message failed", e));
		};
		ws.onclose = () => {
			clearInterval(ping);
			if (this.ws === ws) this.ws = null;
			this.catchingUp = false; // the next connection starts it again
			this.status.online = false;
			this.statusChanged();
			if (!this.ws) this.peers.disconnected();
			const delay = Math.min(MAX_RETRY_MS, FIRST_RETRY_MS * 2 ** this.retry++);
			setTimeout(() => this.connect(), delay);
		};
		ws.onerror = () => ws.close();
	}

	/** Every document goes through the durable outbox, so the upload survives disconnects. */
	private async uploadAll() {
		for (const id of [...this.stored.keys()]) this.getDoc(id);
		await this.outbox.addDocs(
			[...this.docs].map(([d, doc]) => ({
				d,
				u: toB64(Y.encodeStateAsUpdate(doc)),
				a: areaOf(doc),
			})),
		);
	}

	private send(msg: ClientMsg) {
		if (this.ws?.readyState === OPEN) this.ws.send(JSON.stringify(msg));
	}

	private onMessage(msg: ServerMsg): void | Promise<void> {
		switch (msg.t) {
			case "welcome":
				return this.onWelcome(msg);
			case "updates":
				return this.onUpdates(msg);
			case "ack":
				return this.onAck(msg);
			case "purged":
				return this.drop(msg.ids);
			case "blob":
				for (const l of this.blobListeners) l(msg.hash);
				return;
			case "event":
				return this.onActivity(msg.event);
			case "presence":
				return this.peers.receive(msg);
		}
	}

	private onActivity(event: ActivityEvent) {
		// the server folds edits by the same author into one event, so replace by id
		this.events = [event, ...this.events.filter((e) => e.id !== event.id)].slice(0, MAX_EVENTS);
		for (const l of this.eventListeners) l(event);
		this.statusChanged();
	}

	private async onWelcome(msg: Extract<ServerMsg, { t: "welcome" }>) {
		this.serverFormat = msg.format;
		if (msg.format > FORMAT) this.recordsChanged(); // read-only from now on
		const known = this.serverId ?? (await this.db.serverId());
		if (known && known !== msg.server && this.hasData) {
			// Usually the server was set up anew and this copy is stale (replace, recommended); rarely it
			// was restored from a backup and misses what only this device has (upload). Only the user knows.
			const answer = await this.host.askOtherServer();
			// no answer: nothing is lost, ask again on the next connection
			if (answer === null) {
				const old = this.ws;
				this.ws = null; // makes onmessage drop what this connection still sends
				old?.close();
				return;
			}
			if (answer !== "upload") {
				await this.db.write({ serverId: msg.server });
				await this.resetLocal(true);
				return;
			}
			await this.uploadAll();
			// our sequence position belongs to the old server
			this.status.lastSeq = 0;
			this.lastId = undefined;
			await this.db.write({ cursor: { lastSeq: 0 } });
			this.send({ t: "hello", area: msg.area, since: 0, device: this.device });
		}
		this.serverId = msg.server;
		if (known !== msg.server) await this.db.write({ serverId: msg.server });
		await this.outbox.flush(AREAS);
	}

	private async onUpdates(msg: Extract<ServerMsg, { t: "updates" }>) {
		const more = !!msg.initial && !msg.done;
		this.catchingUp = more; // before the first wait: the socket may close meanwhile
		if (msg.reset) {
			// the server lost data (restored from a backup?)
			await this.uploadAll();
			await this.outbox.flush(AREAS);
		}
		const rows: StoredRow[] = [];
		for (const it of msg.items) {
			if (this.purged.has(it.d)) continue;
			const u = fromB64(it.u);
			Y.applyUpdate(this.getDoc(it.d), u, REMOTE);
			rows.push({ d: it.d, u });
		}
		try {
			await this.db.write({
				rows,
				cursor:
					msg.last > 0 && !this.persistFailed
						? { lastSeq: msg.last, lastId: msg.lastId }
						: undefined,
			});
		} catch (e) {
			// never advance past updates we could not store; the next connect re-fetches them
			this.persistFailed = true;
			console.error("could not store updates", e);
		}
		if (msg.last > 0 && !this.persistFailed) {
			this.status.lastSeq = msg.last;
			this.lastId = msg.lastId;
		}
		if (!more) {
			if (!this.outbox.size) this.retry = 0;
			this.status.synced = true;
			this.tell();
		}
		this.statusChanged();
	}

	private async onAck(msg: Extract<ServerMsg, { t: "ack" }>) {
		this.outbox.acked(msg.keys);
		// not when it opens: a server that can't store closes each connection again
		if (msg.keys.length) this.retry = 0;
		let cursor: Cursor | undefined;
		if (this.status.synced && !this.persistFailed && msg.last > this.status.lastSeq) {
			this.status.lastSeq = msg.last;
			this.lastId = msg.lastId;
			cursor = { lastSeq: msg.last, lastId: msg.lastId };
		}
		await this.saved(); // a merged item is stored before its ack removes it
		await this.db.write({ acked: msg.keys, cursor });
		this.statusChanged();
	}

	/** Runs on the server, which holds the history. Pushes local changes first; does nothing offline. */
	async undo(step: string): Promise<void> {
		await this.outbox.flush(AREAS);
		await this.host.post("/api/undo", { step, device: this.device } satisfies UndoRequest);
	}

	/** Data from a newer format is read but never written: changes this app doesn't understand could damage it. */
	get readOnly(): boolean {
		return (
			(this.records.get(SETTINGS_ID)?.settings?.format ?? 0) > FORMAT || this.serverFormat > FORMAT
		);
	}

	async resetLocal(force = false) {
		if (!force && this.outbox.size && !(await this.host.confirmDiscard(this.outbox.size))) return;
		await this.db.destroy();
		this.host.reload();
	}

	/** Deletes an item in the trash for good on the server (with what was deleted with it), or with `all` everything in the trash. False offline or on refusal. */
	async purge(req: PurgeRequest): Promise<boolean> {
		await this.outbox.flush(AREAS);
		const res = await this.host.post("/api/purge", req);
		if (!res?.ok) return false;
		await this.drop((res.body as PurgeResult).purged);
		return true;
	}

	/** Forgets documents the server deleted for good, here and in the storage. */
	private async drop(ids: string[]) {
		const items = ids.flatMap((id) => this.records.get(id) ?? []);
		for (const id of ids) {
			this.purged.add(id);
			this.docs.get(id)?.destroy();
			this.docs.delete(id);
			this.stored.delete(id);
			this.records.delete(id);
			this.dirty.delete(id);
			this.searchDirty.delete(id);
			if (this.searchIndex.has(id)) this.searchIndex.discard(id);
		}
		const gone = new Set(ids);
		this.outbox.drop(gone);
		this.events = this.events.filter((e) => !gone.has(e.doc));
		resolveCascade(this.records);
		await this.db.drop(ids);
		for (const l of this.purgeListeners) l(items);
		this.recordsChanged();
	}

	/** After documents were purged (their last records), e.g. to drop file contents only they used. */
	onPurge(l: (items: Item[]) => void) {
		this.purgeListeners.add(l);
		return () => this.purgeListeners.delete(l);
	}

	onBlob(l: (hash: string) => void) {
		this.blobListeners.add(l);
		return () => this.blobListeners.delete(l);
	}

	get(id?: string | null): Item | undefined {
		return id ? this.records.get(id) : undefined;
	}

	/** The index's own array: sort a copy. */
	live(): readonly Item[] {
		return this.index().live;
	}

	/** Brought up to date lazily when data changed. */
	index(): Index {
		if (this.ix?.v !== this.version)
			this.ix = {
				v: this.version,
				index: new Index(this.records, this.ix?.index, this.me),
			};
		return this.ix.index;
	}

	resolveTitle = (title: string) => this.index().resolveTitle(title);

	search(q: string, limit = 30): Item[] {
		this.reindex();
		return searchIds(this.searchIndex, q, limit)
			.map((id) => this.records.get(id)!)
			.filter((r) => r && isContent(r));
	}

	change(id: string, fn: (doc: Y.Doc) => void) {
		if (this.purged.has(id)) return;
		if (this.readOnly) {
			if (!this.tooNewShown) this.host.tooNew();
			this.tooNewShown = true;
			return;
		}
		const doc = this.getDoc(id);
		doc.transact(() => fn(doc));
	}

	/** Also sets the item's "updated". */
	private changeAndTouch(id: string, fn: (doc: Y.Doc) => void) {
		this.change(id, (doc) => {
			fn(doc);
			touch(doc);
		});
	}

	writer: Writer = {
		change: (id, fn) => this.change(id, fn),
		get: (id) => this.records.get(id),
	};

	create(init: ItemInit, id = newId()): string {
		const schema = init.type ? this.records.get(init.type)?.schema : undefined;
		const tpl = template(schema)?.body;
		const all = { createdBy: this.origin, ...init, body: init.body ?? (tpl || undefined) };
		this.change(id, (doc) => initEntry(doc, schema, all, this.team));
		return id;
	}

	setTitle(id: string, title: string) {
		const prev = this.records.get(id);
		const ownsTitle = !!prev && this.index().ownsTitle(prev);
		this.change(id, (doc) => setMeta(doc, { title }));
		if (ownsTitle && prev!.title !== title) this.renameLinks(prev!.title, title);
	}

	/**
	 * Applies the new type's initial values, and `given` ones. Files have no type. An entry in the
	 * inbox stays there.
	 */
	setType(id: string, type: string | null, given: Record<string, Value> = {}) {
		const item = this.records.get(id);
		if (item?.kind !== "note" || item.type === type) return;
		const schema = type ? this.records.get(type)?.schema : undefined;
		const ix = this.index();
		this.change(id, (doc) => {
			keepInInbox(doc, item, ix);
			setMeta(doc, { type });
			startWith(doc, schema, item, this.team, given);
		});
	}

	/**
	 * Puts the entry below `parent` instead of where it lies, or with null nowhere. false if it would
	 * create a cycle. An entry in the inbox stays there.
	 */
	place(id: string, parent: string | null, sort?: string): boolean {
		const ix = this.index();
		if (parent && ix.wouldCycle(id, parent)) return false;
		this.changeAndTouch(id, (doc) => {
			if (parent) keepInInbox(doc, this.records.get(id), ix);
			setPlace(doc, parent, sort);
		});
		return true;
	}
	/**
	 * Adds or removes a value of a relation, wherever it is stored: a place, the other side of a
	 * mirror (see planRelation). false if that fails.
	 */
	setRelation(id: string, prop: PropDef, target: string, on: boolean): boolean {
		const ix = this.index();
		const writes = planRelation(ix, id, prop, target, on);
		if ("error" in writes) return false;
		for (const w of writes) this.changeAndTouch(w.id, (doc) => applyRelWrite(doc, w));
		return true;
	}
	/** parent null: the position among pinned items (pinning one dragged there leaves the inbox). */
	setSort(id: string, parent: string | null, sort: string) {
		const item = this.records.get(id);
		this.change(id, (doc) => {
			if (parent) setPlace(doc, parent, sort);
			else if (item?.pinned) setMeta(doc, { pinned: sort });
			else if (item) setPinned(doc, item, sort, this.index());
		});
	}

	/** Pins after everything pinned so far, out of the inbox. */
	pin(id: string, on: boolean) {
		const item = this.records.get(id);
		if (!item) return;
		const key = on ? nextPinKey(this.live()) : null;
		this.change(id, (doc) => setPinned(doc, item, key, this.index()));
	}

	/** Into the inbox now (kept there until checked off; also one back tomorrow), or out of it ("Done"). */
	setInbox(id: string, on: boolean) {
		const item = this.records.get(id);
		if (!item) return;
		this.change(id, (doc) =>
			on ? setInboxMark(doc, this.me, { since: Date.now() }) : checkOff(doc, item, this.index()),
		);
	}
	/** Out of the inbox until then ("Back tomorrow"); null: back now. */
	setLater(id: string, later: number | null) {
		const item = this.records.get(id);
		if (!item) return;
		// back now also where it was set aside for everybody
		const back = this.me && item.later ? 0 : undefined;
		const mark = { ...inboxMark(item, this.me), later: later ?? back };
		this.change(id, (doc) => setInboxMark(doc, this.me, mark));
	}
	/** What the entry is to one's own inbox, as it was before (undo). */
	setInboxMark(id: string, mark: InboxMark | null) {
		this.change(id, (doc) => setInboxMark(doc, this.me, mark));
	}

	setProp(id: string, propId: string, value: Value | null) {
		const schema = this.index().schemaOf(this.records.get(id));
		this.changeAndTouch(id, (doc) => writeProp(doc, schema, propId, value, this.team));
	}
	/** Several at once. */
	setProps(id: string, values: Record<string, Value | null>) {
		const schema = this.index().schemaOf(this.records.get(id));
		this.changeAndTouch(id, (doc) => writeProps(doc, schema, values, this.team));
	}
	/** Undo: what was `set` is again as in `was` (see putBack in traits.ts). */
	putBack(was: Item, set: Record<string, Value>) {
		const schema = this.index().schemaOf(this.records.get(was.id));
		this.changeAndTouch(was.id, (doc) => putBack(doc, schema, was, set, this.team));
	}
	setExtra(id: string, name: string, value: FreeValue | null) {
		this.changeAndTouch(id, (doc) => setExtra(doc, name, value));
	}
	setRel(id: string, propId: string, target: string, on: boolean) {
		this.changeAndTouch(id, (doc) => setRel(doc, propId, target, on));
	}
	setMember(id: string, set: "tags" | "refs", key: string, on: boolean) {
		this.changeAndTouch(id, (doc) => setMember(doc, set, key, on));
	}
	/** A link from the text pinned to the head: in front of the other refs. */
	pinRef(id: string, target: string) {
		this.changeAndTouch(id, (doc) => addRef(doc, target, true));
	}
	/** Moves a ref in front of `before`, or to the end. */
	moveRef(id: string, target: string, before: string | null) {
		this.changeAndTouch(id, (doc) => moveRef(doc, target, before));
	}
	setBody(id: string, body: string) {
		this.change(id, (doc) => replaceBody(doc, body));
	}
	/** "Rules for agents" of an item, or of the workspace (the settings doc). */
	setRules(id: string, rules: string) {
		this.changeAndTouch(id, (doc) => setRules(doc, rules));
	}
	/** `status.option` is an option id of the status property. */
	addUpdate(id: string, text: string, status?: { prop: string; option: string }) {
		const schema = this.index().schemaOf(this.records.get(id));
		const at = Date.now();
		this.changeAndTouch(id, (doc) => {
			appendUpdate(doc, { at, text, by: this.author, status: status?.option });
			if (status) writeProp(doc, schema, status.prop, status.option, this.team, at);
		});
	}

	/** Deletes an update; the activity log keeps that it was there. Returns a way to put it back. */
	removeUpdate(id: string, updateId: string): (() => void) | undefined {
		let gone: ReturnType<typeof removeUpdate>;
		this.change(id, (doc) => {
			gone = removeUpdate(doc, updateId);
		});
		if (!gone) return undefined;
		const { entry, at } = gone;
		return () => this.change(id, (doc) => putBackUpdate(doc, entry, at));
	}

	/** Says something about an entry; no change of the entry itself. */
	addComment(id: string, comment: Omit<NewComment, "by">) {
		this.change(id, (doc) => addComment(doc, { ...comment, by: this.author }));
	}
	closeThread(id: string, thread: string, closed: boolean) {
		this.change(id, (doc) => closeThread(doc, thread, closed));
	}
	/** Returns a way to put it back. */
	deleteComment(id: string, comment: string): () => void {
		let was: ReturnType<typeof deleteComment> = {};
		this.change(id, (doc) => {
			was = deleteComment(doc, comment);
		});
		return () => this.change(id, (doc) => putBackComments(doc, was));
	}
	/** `person` was named in the entry's text: it goes into their inbox. */
	mention(id: string, person: string) {
		this.change(id, (doc) => tell(doc, person, this.author));
	}

	/** What lies below goes along, or with "inbox" stay, out of its place until it is restored. */
	remove(id: string, children: "trash" | "inbox" = "trash") {
		deleteItem(this.writer, this.index(), id, children);
	}
	/** Restores exactly what was deleted with it. */
	restore(id: string) {
		restoreItem(this.writer, this.records, id);
	}

	renameLinks(oldTitle: string, newTitle: string) {
		for (const r of this.live()) {
			const body = renameLinksIn(r.body, oldTitle, newTitle);
			if (body !== null) this.setBody(r.id, body);
		}
	}
}
