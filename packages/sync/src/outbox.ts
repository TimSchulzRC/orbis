import { newId } from "@orbis/core/model";
import { type ClientMsg, fromB64, toB64 } from "@orbis/core/protocol";
import * as Y from "yjs";
import type { OutItem, ReplicaStorage, StoredRow } from "./host";

/**
 * How long typing collects before it goes to the server. It is one update per keystroke;
 * collected, a document's updates of one step go as one push item (one log row on the server)
 * instead of one each. Other changes go after the tick that made them, other tabs get every
 * update at once.
 */
export const PUSH_DELAY = 300;
/** At most this many updates are merged into one item (Y.mergeUpdates grows quadratically). */
const MERGE_MAX = 200;
const PUSH_BATCH = 200;

/**
 * Local changes on their way to the server. Each is stored on the device at once and stays here
 * until the server has acked it, so neither a reload nor a lost connection loses any.
 */
export class Outbox {
	private items = new Map<string, OutItem>();
	/** Keys of this tab not pushed yet, in order. */
	private unsent: string[] = [];
	private pushTimer: ReturnType<typeof setTimeout> | null = null;
	private pushSoon = false;
	/** Pushes run one after the other: a flush reads the stored outbox, which a merge changes. */
	private pushing: Promise<void> = Promise.resolve();
	private toStore: { rows?: StoredRow[]; outbox: OutItem[]; acked?: string[] }[] = [];
	private storing: Promise<void> | null = null;

	constructor(
		private db: ReplicaStorage,
		private send: (msg: ClientMsg) => void,
		private onStoreFailed: () => void,
	) {}

	/** Changes the server has not acked yet. */
	get size(): number {
		return this.items.size;
	}

	/** Items the storage already has. */
	load(items: OutItem[]) {
		for (const o of items) this.items.set(o.k, o);
	}

	/** `typing` waits for more of it, anything else goes to the server after this tick. */
	add(change: Pick<OutItem, "d" | "s" | "a">, update: Uint8Array, typing: boolean) {
		const item: OutItem = { ...change, k: newId(), u: toB64(update) };
		this.items.set(item.k, item);
		this.unsent.push(item.k);
		this.store({ rows: [{ d: item.d, u: update }], outbox: [item] });
		if (typing) this.pushTimer ??= setTimeout(() => this.push(), PUSH_DELAY);
		else this.pushAfterTick();
	}

	/** Whole documents, for a server that lost them. They go with the next flush. */
	async addDocs(docs: Pick<OutItem, "d" | "u" | "a">[]) {
		const items = docs.map((d) => ({ ...d, k: newId() }));
		await this.db.write({ outbox: items });
		this.load(items);
	}

	/** The server has these. Their storage entries are the caller's to remove, after `saved`. */
	acked(keys: string[]) {
		for (const k of keys) this.items.delete(k);
	}

	/** Forgets the changes of documents that are gone. */
	drop(docs: Set<string>) {
		for (const [k, o] of this.items) if (docs.has(o.d)) this.items.delete(k);
	}

	pushAfterTick() {
		if (this.pushSoon) return;
		this.pushSoon = true;
		queueMicrotask(() => {
			this.pushSoon = false;
			this.push();
		});
	}

	private push() {
		void this.queue(() => {
			const byArea = new Map<string, OutItem[]>();
			for (const o of this.takeUnsent()) byArea.get(o.a)?.push(o) ?? byArea.set(o.a, [o]);
			for (const [area, items] of byArea) this.send({ t: "push", area, items });
		});
	}

	/** Pushes everything, also items that other (closed) tabs left in the storage. */
	flush(areas: string[]): Promise<void> {
		return this.queue(async () => {
			this.takeUnsent(); // merged first; sent below with the rest
			await this.saved(); // the stored outbox has the merged items, not the ones they replace
			this.load(await this.db.outbox());
			const later = new Set(this.unsent); // changed meanwhile: goes with the next push
			for (const area of areas) {
				const items = [...this.items.values()].filter((o) => o.a === area && !later.has(o.k));
				for (let i = 0; i < items.length; i += PUSH_BATCH)
					this.send({ t: "push", area, items: items.slice(i, i + PUSH_BATCH) });
			}
		});
	}

	private queue(fn: () => void | Promise<void>): Promise<void> {
		const run = this.pushing.then(fn);
		this.pushing = run.catch((e) => console.error("push failed", e));
		return run;
	}

	/**
	 * Takes the unsent items, merging consecutive ones of the same document and step into one, in
	 * memory and in the storage (one transaction after their own: a reload finds either the single
	 * items or the merged one).
	 */
	private takeUnsent(): OutItem[] {
		if (this.pushTimer) clearTimeout(this.pushTimer);
		this.pushTimer = null;
		const groups: OutItem[][] = [];
		const lastOf = new Map<string, OutItem[]>(); // the latest group of each document
		for (const k of this.unsent.splice(0)) {
			const o = this.items.get(k);
			if (!o) continue;
			const g = lastOf.get(o.d);
			if (g && o.s && g[0]!.s === o.s && g[0]!.a === o.a && g.length < MERGE_MAX) g.push(o);
			else {
				const group = [o];
				groups.push(group);
				lastOf.set(o.d, group);
			}
		}
		const merged: OutItem[] = [];
		const replaced: string[] = [];
		const items = groups.map((g) => {
			if (g.length === 1) return g[0]!;
			// the first item's key keeps the merged one in its place, in memory and in the storage (keys
			// sort by time): a later step of the document may depend on it
			const m: OutItem = { ...g[0]!, u: toB64(Y.mergeUpdates(g.map((o) => fromB64(o.u)))) };
			replaced.push(...g.slice(1).map((o) => o.k));
			merged.push(m);
			return m;
		});
		if (merged.length) {
			this.load(merged);
			this.acked(replaced);
			this.store({ outbox: merged, acked: replaced });
		}
		return items;
	}

	/**
	 * Everything one tick changed is stored in one transaction, so a reload right after a big
	 * change (the setup writes dozens of documents) loses nothing. Writes keep their order: a
	 * merged item replaces items an earlier write stored.
	 */
	private store(w: (typeof this.toStore)[number]) {
		this.toStore.push(w);
		this.storing ??= Promise.resolve().then(() => this.storeNow());
	}

	private async storeNow(): Promise<void> {
		const batch = this.toStore.splice(0);
		try {
			// puts before deletes (see ReplicaStorage.write), so items stored and replaced in one batch go
			await this.db.write({
				rows: batch.flatMap((b) => b.rows ?? []),
				outbox: batch.flatMap((b) => b.outbox),
				acked: batch.flatMap((b) => b.acked ?? []),
			});
		} catch (e) {
			console.error("persist failed", e);
			this.onStoreFailed();
		} finally {
			this.storing = this.toStore.length ? this.storeNow() : null;
		}
	}

	/** Resolves once every change so far is stored on this device. */
	async saved(): Promise<void> {
		while (this.storing) await this.storing;
	}
}
