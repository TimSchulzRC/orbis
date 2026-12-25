// Who else is where: the entry the other members have open and their selection in its text. Told
// live, never stored on a device and never in the outbox: offline nobody is there.

import type { Person } from "@orbis/core/origin";
import type { Presence, ServerMsg, TextSelection } from "@orbis/core/protocol";

/** This device's own moves go out at most this often. */
const SEND_MS = 100;

/** Another member and where they are. */
export interface Peer {
	who: Person;
	at: Presence;
}

export class Peers {
	/** By connection: somebody with two windows has two. */
	private conns = new Map<string, Peer>();
	private listeners = new Set<() => void>();

	private page: string | null = null;
	private text: { doc: string; selection: () => TextSelection } | null = null;
	/** What the server was last told, as text. */
	private told = "null";
	private toldAt = 0;
	private timer: ReturnType<typeof setTimeout> | null = null;

	constructor(private send: (at: Presence | null) => void) {}

	subscribe = (l: () => void) => {
		this.listeners.add(l);
		return () => this.listeners.delete(l);
	};

	/** Who else is at this entry, everybody once: with two windows, the one they write in. */
	on(doc: string): Peer[] {
		const found = new Map<string, Peer>();
		for (const peer of this.conns.values())
			if (peer.at.doc === doc && (peer.at.sel || !found.has(peer.who.id)))
				found.set(peer.who.id, peer);
		return [...found.values()];
	}

	/** This device shows the page of `doc`. */
	open(doc: string) {
		this.page = doc;
		this.tellSoon();
	}
	close(doc: string) {
		if (this.page !== doc) return;
		this.page = null;
		this.tellSoon();
	}

	/**
	 * The caret is in the text of `doc`, which counts before the open page. `selection` is asked for
	 * only when it goes out: finding a place in a long text takes a while, and typing calls this with
	 * every key.
	 */
	write(doc: string, selection: () => TextSelection) {
		this.text = { doc, selection };
		this.tellSoon();
	}
	stopWriting(doc: string) {
		if (this.text?.doc !== doc) return;
		this.text = null;
		this.tellSoon();
	}

	private tellSoon() {
		this.timer ??= setTimeout(() => this.tell(), Math.max(0, this.toldAt + SEND_MS - Date.now()));
	}

	private tell() {
		if (this.timer) clearTimeout(this.timer);
		this.timer = null;
		const at = this.text
			? { doc: this.text.doc, sel: this.text.selection() }
			: this.page
				? { doc: this.page }
				: null;
		const told = JSON.stringify(at);
		if (told === this.told) return;
		this.told = told;
		this.toldAt = Date.now();
		this.send(at);
	}

	/** A new connection, which the server knows nothing about yet. */
	connected() {
		this.disconnected();
		this.told = "null";
		this.tell();
	}

	disconnected() {
		if (!this.conns.size) return;
		this.conns.clear();
		this.changed();
	}

	receive({ conn, who, at }: Extract<ServerMsg, { t: "presence" }>) {
		if (at) this.conns.set(conn, { who, at });
		else this.conns.delete(conn);
		this.changed();
	}

	private changed() {
		for (const l of this.listeners) l();
	}
}
