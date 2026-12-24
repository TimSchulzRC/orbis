// A device's full offline replica of the server's data. Platform-free: storage, the server
// connection and questions to the user come from the RepoHost.

import type { PurgeRequest, PurgeResult, UndoRequest } from "@orbis/core/api";
import { Index } from "@orbis/core/graph";
import {
	addParent,
	addRef,
	appendUpdate,
	areaOf,
	FORMAT,
	type FreeValue,
	type Item,
	type ItemInit,
	initItem,
	isContent,
	metaMap,
	moveRef,
	newId,
	PERSONAL,
	type PropDef,
	putBackUpdate,
	RECORD_VERSION,
	readItem,
	removeParent,
	removeUpdate,
	renameLinksIn,
	replaceBody,
	SETTINGS_ID,
	setExtra,
	setHome,
	setMember,
	setMeta,
	setParentSort,
	setProp,
	setRel,
	setRules,
	touch,
	type Value,
} from "@orbis/core/model";
import { type Person, personOrigin } from "@orbis/core/origin";
import { applyRelWrite, keepInInbox, planRelation, setPinned } from "@orbis/core/placement";
import {
	type ActivityEvent,
	type ClientMsg,
	fromB64,
	type PushItem,
	type ServerMsg,
	toB64,
} from "@orbis/core/protocol";
import { createIndex, indexRecord, searchIds } from "@orbis/core/search";
import type { Writer } from "@orbis/core/setup";
import { nextPinKey } from "@orbis/core/sortkey";
import { initialProps, template, writeProp } from "@orbis/core/traits";
import { deleteItem, resolveCascade, restoreItem } from "@orbis/core/trash";
import * as Y from "yjs";

const REMOTE = Symbol("remote");
/** One area until teams come; the single sync cursor belongs to it. */
const AREAS = [PERSONAL];
export type OutItem = PushItem & { a: string };

const LOAD = Symbol("load");
const TAB = Symbol("tab");
/**
 * How long typing collects before it goes to the server. It is one update per keystroke;
 * collected, a document's updates of one step go as one push item (one log row on the server)
 * instead of one each. Other changes go after the tick that made them, other tabs get every
 * update at once.
 */
export const PUSH_DELAY = 300;
/** At most this many updates are merged into one item (Y.mergeUpdates grows quadratically). */
const MERGE_MAX = 200;

const SEARCH_DEBOUNCE_MS = 400;
/** After a start the app shows its pages and syncs first, then the texts are indexed. */
const INDEX_START_MS = 1000;
/** Texts are indexed in the background, this long at a time: taps and drawing get in between. */
const INDEX_SLICE_MS = 8;
/** A search waits this long for texts not indexed yet, then answers with what is there. */
const INDEX_WAIT_MS = 50;
/** How often a search that ran too early hears of newly indexed texts. */
const INDEX_NEWS_MS = 500;
/** Typing into the same text continues its undo step while pauses stay shorter than this. */
const TYPING_STEP_GAP_MS = 120_000;
const PING_MS = 25_000;
const FIRST_RETRY_MS = 1000;
const MAX_RETRY_MS = 30_000;
const PUSH_BATCH = 200;
const MAX_EVENTS = 100;

/**
 * `key` is the storage's own, used for compaction. A compacted row carries readItem's result for
 * its state (`r`), so a start can skip decoding the document while it has no other rows. A storage
 * with `state` may leave out `u` in such a row.
 */
export interface StoredRow {
	key?: unknown;
	d: string;
	u?: Uint8Array;
	r?: { v: number; item: Item | null };
}

/** With `r`, `u` is the document's whole state and its only row. */
export type NewRow = Omit<StoredRow, "key" | "u"> & { u: Uint8Array };

/** Every write must be atomic, so a reload in between loses nothing. */
export interface ReplicaStorage {
	open(): Promise<void>;
	load(): Promise<{ rows: StoredRow[]; outbox: OutItem[]; lastSeq?: number; lastId?: string }>;
	compact(docs: { keys: unknown[]; row: Required<Omit<StoredRow, "key">> }[]): Promise<void>;
	/** The state of a document whose row load() gave without `u`. */
	state?(id: string): Uint8Array;
	/** Outbox puts happen before the deletes of `acked`. */
	write(w: {
		rows?: NewRow[];
		outbox?: OutItem[];
		acked?: string[];
		cursor?: { lastSeq: number; lastId?: string };
		serverId?: string;
	}): Promise<void>;
	outbox(): Promise<OutItem[]>;
	/** Removes the stored rows and outbox items of these documents. */
	drop(ids: string[]): Promise<void>;
	serverId(): Promise<string | undefined>;
	destroy(): Promise<void>;
}

/** A WebSocket to the server's /sync endpoint. */
export interface SyncSocket {
	readonly readyState: number;
	send(data: string): void;
	close(): void;
	onopen: (() => void) | null;
	onmessage: ((ev: { data: string }) => void) | null;
	onclose: (() => void) | null;
	onerror: (() => void) | null;
}
const CONNECTING = 0;
const OPEN = 1;

export type TabMsg = { d: string; u: Uint8Array };

export interface RepoHost {
	storage: ReplicaStorage;
	/** e.g. "Mac-x3f9"; recorded with its changes, never shown. */
	device: string;
	person?: Person;
	connect(): SyncSocket;
	/** null when the server cannot be reached. */
	post(
		path: string,
		body: unknown,
	): Promise<{ ok: boolean; statusText: string; body: unknown } | null>;
	/** Other windows of the app on this device that share the storage (browser tabs). */
	tabs?: { post(msg: TabMsg): void; listen(fn: (msg: TabMsg) => void): void };
	/** Calls fn when it is worth trying the server again (back online, app in front). */
	onWake?(fn: () => void): void;
	/** Browsers may evict stored data unless asked to persist it. */
	persist?(): void;
	/** This device knew another server. null means no answer. */
	askOtherServer(): Promise<"upload" | "replace" | null>;
	confirmDiscard(count: number): Promise<boolean>;
	/** The data are newer than this app; called once. */
	tooNew(): void;
	/** Called after the replica was replaced. */
	reload(): void;
}

export interface SyncStatus {
	loaded: boolean;
	online: boolean;
	synced: boolean; // initial catch-up done in this session
	pending: number; // local changes not yet acked
	lastSeq: number;
}

type Listener = () => void;

export class Repo {
	/** Decoded documents. The others wait in `stored` until first use (getDoc). */
	docs = new Map<string, Y.Doc>();
	/** undefined: only in the storage (ReplicaStorage.state). */
	private stored = new Map<string, Uint8Array | undefined>();
	records = new Map<string, Item>();
	version = 0;
	status: SyncStatus = { loaded: false, online: false, synced: false, pending: 0, lastSeq: 0 };
	searchIndex = createIndex();
	events: ActivityEvent[] = [];
	readonly device: string;

	private db: ReplicaStorage;
	private ws: SyncSocket | null = null;
	private listeners = new Set<Listener>();
	private eventListeners = new Set<(e: ActivityEvent) => void>();
	private dirty = new Set<string>();
	/** Not in the search index yet, in the order they get there. */
	private searchDirty = new Set<string>();
	/** A search ran before every text was indexed: its page wants to hear of the rest. */
	private searchedEarly = false;
	private indexNews = 0;
	private flushScheduled = false;
	private searchTimer: ReturnType<typeof setTimeout> | null = null;
	private outbox = new Map<string, OutItem>();
	private serverFormat = 0;
	private tooNewShown = false;
	private retry = 0;
	private persistFailed = false;
	private ix: { v: number; index: Index } | null = null;
	private blobListeners = new Set<(hash: string) => void>();
	private purgeListeners = new Set<(items: Item[]) => void>();
	/** Documents the server deleted for good: never applied or sent again. */
	private purged = new Set<string>();

	constructor(private host: RepoHost) {
		this.db = host.storage;
		this.device = host.device;
	}

	/** e.g. "web:Tim;u=…;d=Mac-x3f9" */
	get origin(): string {
		return this.host.person ? personOrigin(this.host.person, this.device) : `web:${this.device}`;
	}

	async init() {
		await this.db.open();
		this.host.persist?.();
		const { rows, outbox, lastSeq, lastId } = await this.db.load();
		const byDoc = new Map<string, { row: StoredRow; keys: unknown[]; updates: Uint8Array[] }>();
		for (const row of rows) {
			const e = byDoc.get(row.d) ?? { row, keys: [], updates: [] };
			e.keys.push(row.key);
			if (row.u) e.updates.push(row.u);
			byDoc.set(row.d, e);
		}
		const toCompact: [string, unknown[]][] = [];
		for (const [id, { row, keys, updates }] of byDoc) {
			if (keys.length === 1) this.stored.set(id, row.u);
			// one compacted row with a current record: no need to decode the document now
			if (keys.length === 1 && row.r?.v === RECORD_VERSION) {
				if (row.r.item) this.records.set(id, row.r.item);
				continue;
			}
			const doc = this.getDoc(id);
			if (keys.length > 1) Y.applyUpdate(doc, Y.mergeUpdates(updates), LOAD);
			this.dirty.add(id);
			toCompact.push([id, keys]);
		}
		for (const o of outbox) this.outbox.set(o.k, o);
		this.status.lastSeq = lastSeq ?? 0;
		this.lastId = lastId;
		this.status.pending = this.outbox.size;
		this.materialize();
		// Shown right away; the search index takes many times as long and follows in the background.
		// Notes come first, then the texts of files, each from the last changed on.
		const files = (i: Item) => Number(i.kind === "file");
		this.searchDirty = new Set(
			[...this.records.values()]
				.sort((a, b) => files(a) - files(b) || b.updated - a.updated)
				.map((i) => i.id),
		);
		this.indexSoon(INDEX_START_MS);
		this.status.loaded = true;
		this.emit();
		this.compact(toCompact).catch((e) => console.warn("compact failed", e));

		this.host.tabs?.listen((msg) => this.applyFromTab(msg));
		this.connect();
		this.host.onWake?.(() => {
			if (!this.status.online) this.connect();
		});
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
	getVersion = () => this.version;

	onEvent(l: (e: ActivityEvent) => void) {
		this.eventListeners.add(l);
		return () => this.eventListeners.delete(l);
	}

	private emit() {
		this.version++;
		for (const l of this.listeners) l();
	}

	/** Has this device any data? */
	get hasData(): boolean {
		return this.docs.size > 0 || this.stored.size > 0;
	}

	getDoc(id: string): Y.Doc {
		let doc = this.docs.get(id);
		if (doc) return doc;
		// read before anything changes: a state that cannot be read must not become an empty document
		const state = this.stored.has(id) ? (this.stored.get(id) ?? this.readState(id)) : undefined;
		doc = new Y.Doc({ guid: id });
		this.docs.set(id, doc);
		if (state) Y.applyUpdate(doc, state, LOAD);
		this.stored.delete(id);
		doc.on("update", (update: Uint8Array, origin: unknown, _doc: Y.Doc, tr: Y.Transaction) => {
			if (origin === LOAD) return;
			if (origin === TAB) {
				this.touch(id);
				return;
			}
			// remote updates are persisted in bulk by the sync handler
			if (origin !== REMOTE) this.local(id, update, this.stepFor(id, tr));
			this.touch(id);
		});
		return doc;
	}

	private readState(id: string): Uint8Array {
		try {
			return this.db.state!(id);
		} catch (e) {
			// what came for it from the server is lost here: fetch it again on the next connect
			this.persistFailed = true;
			throw e;
		}
	}

	private touch(id: string) {
		this.dirty.add(id);
		this.searchDirty.add(id);
		if (!this.flushScheduled) {
			this.flushScheduled = true;
			queueMicrotask(() => {
				this.flushScheduled = false;
				this.materialize();
				this.emit();
			});
		}
		this.indexSoon(SEARCH_DEBOUNCE_MS);
	}

	private materialize() {
		for (const id of this.dirty) {
			const rec = readItem(id, this.docs.get(id)!);
			if (rec) this.records.set(id, rec);
		}
		this.dirty.clear();
		// cascaded deletes follow their root; items that flip need a new search entry
		const before = new Map(
			[...this.records.values()].filter((r) => r.deletedVia).map((r) => [r.id, r]),
		);
		resolveCascade(this.records);
		for (const [id, r] of before) if (this.records.get(id) !== r) this.searchDirty.add(id);
	}

	/** Every text on this device is in the search index. */
	get searchReady(): boolean {
		return this.status.loaded && !this.searchDirty.size;
	}

	private indexSoon(delay: number) {
		this.searchTimer ??= setTimeout(() => {
			this.searchTimer = null;
			this.indexFor(INDEX_SLICE_MS);
			const now = Date.now();
			if (this.searchedEarly && (!this.searchDirty.size || now > this.indexNews + INDEX_NEWS_MS)) {
				this.searchedEarly = this.searchDirty.size > 0;
				this.indexNews = now;
				this.emit();
			}
			if (this.searchDirty.size) this.indexSoon(0);
		}, delay);
	}

	private indexFor(ms: number) {
		const end = Date.now() + ms;
		for (const id of this.searchDirty) {
			this.searchDirty.delete(id);
			const r = this.records.get(id);
			if (r) indexRecord(this.searchIndex, r);
			if (Date.now() >= end) return;
		}
	}

	// One user action is one step, the undo unit. Changes in the same tick belong together (a
	// delete with its cascade, a rename with its links).
	private curStep: { id: string; at: number; doc: string; typing: boolean } | null = null;
	private sameTick = false;

	private stepFor(docId: string, tr: Y.Transaction): string {
		const doc = tr.doc;
		const body: unknown = doc.getText("body");
		const meta: unknown = doc.getMap("meta");
		const typing = [...tr.changed].every(
			([t, keys]) => t === body || (t === meta && [...keys].every((k) => k === "updated")),
		);
		const now = Date.now();
		const prev = this.curStep;
		const keepsTyping =
			typing && prev?.typing && prev.doc === docId && now - prev.at < TYPING_STEP_GAP_MS;
		if (prev && (this.sameTick || keepsTyping)) prev.at = now;
		else this.curStep = { id: `s${newId()}`, at: now, doc: docId, typing };
		if (!this.sameTick) {
			this.sameTick = true;
			queueMicrotask(() => (this.sameTick = false));
		}
		if (this.curStep!.doc !== docId) this.curStep!.typing = false;
		return this.curStep!.id;
	}

	/**
	 * Run `fn` as a step of its own: not joined to typing just before, and typing right after
	 * starts a new one. Returns the step's id (to undo it), undefined if nothing changed.
	 */
	ownStep(fn: () => void): string | undefined {
		this.curStep = null;
		fn();
		const step = this.curStep as { id: string; typing: boolean } | null;
		if (!step) return undefined;
		step.typing = false;
		if (this.unsent.length) this.pushAfterTick(); // it waited as typing
		return step.id;
	}

	private local(docId: string, update: Uint8Array, step?: string) {
		const area = areaOf(this.docs.get(docId));
		const k = newId();
		const item: OutItem = { k, d: docId, u: toB64(update), s: step, a: area };
		this.outbox.set(k, item);
		this.unsent.push(k);
		this.status.pending = this.outbox.size;
		this.store({ rows: [{ d: docId, u: update }], outbox: [item] });
		this.host.tabs?.post({ d: docId, u: update });
		if (this.curStep?.typing) this.pushTimer ??= setTimeout(() => this.push(), PUSH_DELAY);
		else this.pushAfterTick();
	}

	private push() {
		void this.queuePush(() => this.send(...this.takeUnsent()));
	}

	private pushAfterTick() {
		if (this.pushSoon) return;
		this.pushSoon = true;
		queueMicrotask(() => {
			this.pushSoon = false;
			this.push();
		});
	}

	/** Outbox keys of this tab not pushed yet, in order. */
	private unsent: string[] = [];
	private pushTimer: ReturnType<typeof setTimeout> | null = null;
	private pushSoon = false;
	/** Pushes run one after the other: a flush reads the stored outbox, which a merge changes. */
	private pushing: Promise<void> = Promise.resolve();

	private queuePush(fn: () => void | Promise<void>): Promise<void> {
		const run = this.pushing.then(fn);
		this.pushing = run.catch((e) => console.error("push failed", e));
		return run;
	}

	/**
	 * Take the unsent outbox items, merging consecutive ones of the same document and step into
	 * one, in memory and in the storage (one transaction after their own: a reload finds either the
	 * single items or the merged one). Returns push messages per area.
	 */
	private takeUnsent(): ClientMsg[] {
		if (this.pushTimer) clearTimeout(this.pushTimer);
		this.pushTimer = null;
		const groups: OutItem[][] = [];
		const lastOf = new Map<string, OutItem[]>(); // the latest group of each document
		for (const k of this.unsent.splice(0)) {
			const o = this.outbox.get(k);
			if (!o) continue;
			const g = lastOf.get(o.d);
			if (g && o.s && g[0]!.s === o.s && g[0]!.a === o.a && g.length < MERGE_MAX) g.push(o);
			else {
				const group = [o];
				groups.push(group);
				lastOf.set(o.d, group);
			}
		}
		const items: OutItem[] = [];
		const merged: OutItem[] = [];
		const replaced: string[] = [];
		for (const g of groups) {
			if (g.length === 1) {
				items.push(g[0]!);
				continue;
			}
			// the first item's key keeps the merged one in its place, in memory and in the storage (keys
			// sort by time): a later step of the document may depend on it
			const m: OutItem = { ...g[0]!, u: toB64(Y.mergeUpdates(g.map((o) => fromB64(o.u)))) };
			for (const o of g.slice(1)) {
				this.outbox.delete(o.k);
				replaced.push(o.k);
			}
			this.outbox.set(m.k, m);
			items.push(m);
			merged.push(m);
		}
		if (merged.length) this.store({ outbox: merged, acked: replaced });
		this.status.pending = this.outbox.size;
		const byArea = new Map<string, OutItem[]>();
		for (const o of items) byArea.get(o.a)?.push(o) ?? byArea.set(o.a, [o]);
		return [...byArea].map(([area, items]) => ({ t: "push", area, items }));
	}

	// Everything one tick changed is stored in one transaction, so a reload right after a big
	// change (the setup writes dozens of documents) loses nothing. Writes keep their order: a
	// merged outbox item replaces items an earlier write stored.
	private toStore: { rows: NewRow[]; outbox: OutItem[]; acked: string[] }[] = [];
	private storing: Promise<void> | null = null;

	private store(w: { rows?: NewRow[]; outbox?: OutItem[]; acked?: string[] }) {
		this.toStore.push({ rows: w.rows ?? [], outbox: w.outbox ?? [], acked: w.acked ?? [] });
		this.storing ??= Promise.resolve().then(() => this.storeNow());
	}

	private async storeNow(): Promise<void> {
		const batch = this.toStore.splice(0);
		try {
			// puts before deletes (see ReplicaStorage.write), so items stored and replaced in one batch go
			await this.db.write({
				rows: batch.flatMap((b) => b.rows),
				outbox: batch.flatMap((b) => b.outbox),
				acked: batch.flatMap((b) => b.acked),
			});
		} catch (e) {
			// stop advancing lastSeq so the server resends this doc later
			this.persistFailed = true;
			console.error("persist failed", e);
		} finally {
			this.storing = this.toStore.length ? this.storeNow() : null;
		}
	}

	/** Resolves once every change so far is stored on this device. */
	async saved(): Promise<void> {
		while (this.storing) await this.storing;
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
			this.retry = 0;
			this.status.online = true;
			this.status.synced = false;
			this.emit();
			// the outbox is pushed only after the server's "welcome" was checked
			for (const area of AREAS)
				this.send({
					t: "hello",
					area,
					since: this.status.lastSeq,
					sinceId: this.lastId,
					device: this.device,
				});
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
			this.status.online = false;
			this.emit();
			const delay = Math.min(MAX_RETRY_MS, FIRST_RETRY_MS * 2 ** this.retry++);
			setTimeout(() => this.connect(), delay);
		};
		ws.onerror = () => ws.close();
	}

	/** Includes items that other (closed) tabs left in the storage. */
	private flushOutbox(): Promise<void> {
		return this.queuePush(async () => {
			this.takeUnsent(); // merged first; sent below with the rest
			await this.saved(); // the stored outbox has the merged items, not the ones they replace
			for (const o of await this.db.outbox()) this.outbox.set(o.k, o);
			this.status.pending = this.outbox.size;
			const later = new Set(this.unsent); // changed meanwhile: goes with the next push
			for (const area of AREAS) {
				const items = [...this.outbox.values()].filter((o) => o.a === area && !later.has(o.k));
				for (let i = 0; i < items.length; i += PUSH_BATCH)
					this.send({ t: "push", area, items: items.slice(i, i + PUSH_BATCH) });
			}
		});
	}

	/** Goes through the durable outbox, so it survives disconnects. */
	private async enqueueFullUpload() {
		for (const id of [...this.stored.keys()]) this.getDoc(id);
		const items: OutItem[] = [...this.docs].map(([d, doc]) => ({
			k: newId(),
			d,
			u: toB64(Y.encodeStateAsUpdate(doc)),
			a: areaOf(doc),
		}));
		await this.db.write({ outbox: items });
		for (const it of items) this.outbox.set(it.k, it);
		this.status.pending = this.outbox.size;
	}

	private send(...msgs: ClientMsg[]) {
		for (const msg of msgs) if (this.ws?.readyState === OPEN) this.ws.send(JSON.stringify(msg));
	}

	private serverId: string | undefined;
	/** Id of the server's log row at lastSeq: lets the server notice it was restored from an older backup. */
	private lastId: string | undefined;
	private inbox: Promise<void> = Promise.resolve();

	private async onMessage(msg: ServerMsg) {
		if (msg.t === "denied") return;
		if (msg.t === "welcome") {
			await this.onWelcome(msg);
			return;
		}
		if (msg.t === "updates") {
			await this.onUpdates(msg);
		} else if (msg.t === "ack") {
			await this.onAck(msg);
		} else if (msg.t === "purged") {
			await this.drop(msg.ids);
		} else if (msg.t === "blob") {
			for (const l of this.blobListeners) l(msg.hash);
		} else if (msg.t === "event") {
			// the server folds edits by the same author into one event, so replace by id
			this.events = [msg.event, ...this.events.filter((e) => e.id !== msg.event.id)].slice(
				0,
				MAX_EVENTS,
			);
			for (const l of this.eventListeners) l(msg.event);
			this.emit();
		}
	}

	private async onWelcome(msg: Extract<ServerMsg, { t: "welcome" }>) {
		this.serverFormat = msg.format;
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
			await this.enqueueFullUpload();
			// our sequence position belongs to the old server
			this.status.lastSeq = 0;
			this.lastId = undefined;
			await this.db.write({ cursor: { lastSeq: 0 } });
			this.send({ t: "hello", area: msg.area, since: 0, device: this.device });
		}
		this.serverId = msg.server;
		if (known !== msg.server) await this.db.write({ serverId: msg.server });
		await this.flushOutbox();
	}

	private async onUpdates(msg: Extract<ServerMsg, { t: "updates" }>) {
		if (msg.reset) {
			// the server lost data (restored from a backup?)
			await this.enqueueFullUpload();
			await this.flushOutbox();
		}
		const rows: NewRow[] = [];
		for (const it of msg.items) {
			if (this.purged.has(it.d)) continue;
			const u = fromB64(it.u);
			// new here: the server sent all of it, so the next start needs no decoding either
			const whole = msg.initial && !this.docs.has(it.d) && !this.stored.has(it.d);
			const doc = this.getDoc(it.d);
			Y.applyUpdate(doc, u, REMOTE);
			rows.push({
				d: it.d,
				u,
				r: whole ? { v: RECORD_VERSION, item: readItem(it.d, doc) } : undefined,
			});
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
		if (msg.done || !msg.initial) this.status.synced = true;
		this.emit();
	}

	private async onAck(msg: Extract<ServerMsg, { t: "ack" }>) {
		for (const k of msg.keys) this.outbox.delete(k);
		let cursor: { lastSeq: number; lastId?: string } | undefined;
		if (this.status.synced && !this.persistFailed && msg.last > this.status.lastSeq) {
			this.status.lastSeq = msg.last;
			this.lastId = msg.lastId;
			cursor = { lastSeq: msg.last, lastId: msg.lastId };
		}
		await this.saved(); // a merged item is stored before its ack removes it
		await this.db.write({ acked: msg.keys, cursor });
		this.status.pending = this.outbox.size;
		this.emit();
	}

	/** Runs on the server, which holds the history. Pushes local changes first; does nothing offline. */
	async undo(step: string): Promise<void> {
		await this.flushOutbox();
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
		await this.flushOutbox();
		const res = await this.host.post("/api/purge", req);
		if (!res?.ok) return false;
		await this.drop((res.body as PurgeResult).purged);
		return true;
	}

	/** Forgets documents the server deleted for good, here and in the storage. */
	private async drop(ids: string[]) {
		const gone = new Set(ids);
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
		for (const [k, o] of this.outbox) if (gone.has(o.d)) this.outbox.delete(k);
		this.status.pending = this.outbox.size;
		this.events = this.events.filter((e) => !gone.has(e.doc));
		resolveCascade(this.records);
		await this.db.drop(ids);
		for (const l of this.purgeListeners) l(items);
		this.emit();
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

	/** Rebuilt lazily when data changed. */
	index(): Index {
		if (this.ix?.v !== this.version) this.ix = { v: this.version, index: new Index(this.records) };
		return this.ix.index;
	}

	resolveTitle = (title: string) => this.index().resolveTitle(title);

	/** Right after a start some texts may be missing (searchReady); listeners hear when more are in. */
	search(q: string, limit = 30): Item[] {
		this.indexFor(INDEX_WAIT_MS);
		if (this.searchDirty.size) this.searchedEarly = true;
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
		const props = { ...initialProps(schema), ...(init.props ?? {}) };
		const tpl = template(schema)?.body;
		this.change(id, (doc) =>
			initItem(doc, {
				createdBy: this.origin,
				...init,
				props,
				body: init.body ?? (tpl || undefined),
			}),
		);
		return id;
	}

	setTitle(id: string, title: string) {
		const prev = this.records.get(id);
		const ownsTitle = !!prev && this.index().ownsTitle(prev);
		this.change(id, (doc) => setMeta(doc, { title }));
		if (ownsTitle && prev!.title !== title) this.renameLinks(prev!.title, title);
	}

	/** Applies the new type's initial values. Files have no type. An entry in the inbox stays there. */
	setType(id: string, type: string | null) {
		const item = this.records.get(id);
		if (item?.kind !== "note" || item.type === type) return;
		const schema = type ? this.records.get(type)?.schema : undefined;
		const ix = this.index();
		this.change(id, (doc) => {
			keepInInbox(doc, item, ix);
			setMeta(doc, { type });
			for (const [k, v] of Object.entries(initialProps(schema)))
				if (item.props[k] === undefined) setProp(doc, k, v);
		});
	}

	/** false if it would create a cycle. An entry in the inbox stays there. */
	addParent(id: string, parent: string, sort?: string): boolean {
		const ix = this.index();
		if (ix.wouldCycle(id, parent)) return false;
		this.changeAndTouch(id, (doc) => {
			keepInInbox(doc, this.records.get(id), ix);
			addParent(doc, parent, sort);
		});
		return true;
	}
	removeParent(id: string, parent: string) {
		this.changeAndTouch(id, (doc) => removeParent(doc, parent));
	}
	/** Replaces the parent the item was dragged from. */
	moveParent(id: string, from: string | null, to: string, sort?: string): boolean {
		const ix = this.index();
		if (ix.wouldCycle(id, to)) return false;
		this.change(id, (doc) => {
			keepInInbox(doc, this.records.get(id), ix);
			const wasHome = from && metaMap(doc).get("home") === from;
			addParent(doc, to, sort);
			if (from && from !== to) removeParent(doc, from);
			if (wasHome) setHome(doc, to);
			touch(doc);
		});
		return true;
	}
	setHome(id: string, parent: string) {
		this.change(id, (doc) => setHome(doc, parent));
	}
	/**
	 * Adds or removes a value of a relation, wherever it is stored: a place, the other side of a
	 * mirror (see planRelation). false if that fails. An entry placed that way stays in the inbox.
	 */
	setRelation(id: string, prop: PropDef, target: string, on: boolean): boolean {
		const ix = this.index();
		const writes = planRelation(ix, id, prop, target, on);
		if ("error" in writes) return false;
		for (const w of writes)
			this.changeAndTouch(w.id, (doc) => {
				if ("move" in w && w.move.home) keepInInbox(doc, this.records.get(w.id), ix);
				applyRelWrite(doc, w);
			});
		return true;
	}
	/** parent null: the position among pinned items (pinning one dragged there leaves the inbox). */
	setSort(id: string, parent: string | null, sort: string) {
		this.change(id, (doc) => {
			if (parent) setParentSort(doc, parent, sort);
			else if (metaMap(doc).get("pinned")) setMeta(doc, { pinned: sort });
			else setPinned(doc, sort);
		});
	}

	/** Pins after everything pinned so far, out of the inbox. */
	pin(id: string, on: boolean) {
		this.change(id, (doc) => setPinned(doc, on ? nextPinKey(this.live()) : null));
	}

	/** Into the inbox now (kept there until checked off; also one back tomorrow), or out of it ("Done"). */
	setInbox(id: string, on: boolean) {
		this.change(id, (doc) =>
			setMeta(doc, on ? { inbox: Date.now(), later: null } : { inbox: null }),
		);
	}

	setProp(id: string, propId: string, value: Value | null) {
		const schema = this.index().schemaOf(this.records.get(id));
		this.changeAndTouch(id, (doc) => writeProp(doc, schema, propId, value));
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
		this.change(id, (doc) => {
			setRules(doc, rules);
			touch(doc);
		});
	}
	/** `status.option` is an option id of the status property. */
	addUpdate(id: string, text: string, status?: { prop: string; option: string }) {
		const schema = this.index().schemaOf(this.records.get(id));
		const at = Date.now();
		this.change(id, (doc) => {
			appendUpdate(doc, { at, text, by: "you", status: status?.option });
			if (status) writeProp(doc, schema, status.prop, status.option, at);
			touch(doc);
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

	/** Children that hang only here go along, or with "inbox" stay, out of its place until it is restored. */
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
