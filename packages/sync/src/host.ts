// What the platform (browser, tests) gives the replica: storage, the server connection and
// questions to the user.

import type { Item } from "@orbis/core/model";
import type { Person } from "@orbis/core/origin";
import type { PushItem } from "@orbis/core/protocol";

export type OutItem = PushItem & { a: string };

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

export interface Cursor {
	lastSeq: number;
	/** Id of the server's log row at lastSeq: lets the server notice it was restored from an older backup. */
	lastId?: string;
}

/** Every write must be atomic, so a reload in between loses nothing. */
export interface ReplicaStorage {
	open(): Promise<void>;
	load(): Promise<{ rows: StoredRow[]; outbox: OutItem[] } & Partial<Cursor>>;
	compact(docs: { keys: unknown[]; row: Required<Omit<StoredRow, "key">> }[]): Promise<void>;
	/** The state of a document whose row load() gave without `u`. */
	state?(id: string): Uint8Array;
	/** Outbox puts happen before the deletes of `acked`. */
	write(w: {
		rows?: NewRow[];
		outbox?: OutItem[];
		acked?: string[];
		cursor?: Cursor;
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
