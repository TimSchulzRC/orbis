// Everything below a Workspace sees only its own folder, so workspaces cannot reach each other's data.
import { SQLiteError } from "bun:sqlite";
import { join } from "node:path";
import type { EventText, PurgeResult } from "@orbis/core/api";
import { FORMAT, PEOPLE_ID, PERSONAL, setPeople } from "@orbis/core/model";
import { type Person, personOrigin } from "@orbis/core/origin";
import {
	type ClientMsg,
	fromB64,
	type Presence,
	type ServerMsg,
	toB64,
	type WireUpdate,
} from "@orbis/core/protocol";
import type { ServerWebSocket } from "bun";
import { z } from "zod";
import { Blobs } from "./blobs";
import { blobApi, fileApi, textApi } from "./file-api";
import { body, fail, json } from "./http";
import { handleMcp } from "./mcp";
import { Mirror } from "./mirror";
import { OpError, Ops } from "./ops";
import { subtree } from "./ops/activity";
import { purge } from "./ops/items";
import { AreaError, Store } from "./store";
import { UndoError, undoStep } from "./undo";

export interface Conn {
	id: string;
	userId: string;
	session?: string; // a password change closes connections of the other sessions
	workspace: string;
	areas: Set<string>; // only areas it said hello for are sent and accepted
	origin: string;
	user: Person;
	/** The user's whole name, for the others. */
	name: string;
	/** Where it is, as last told. */
	presence?: { area: string; at: Presence };
}

// The workspace is the unit of rights now; inside it only the personal area syncs.
const AREAS = new Set([PERSONAL]);
/** Documents per message of a first sync. */
const SYNC_BATCH = 150;
/** Activity entries per request at most. */
const MAX_ACTIVITY = 500;

// it goes to everybody else as it is: no longer than an id and a Yjs position ever are
const short = z.string().max(100);
const presence: z.ZodType<Presence> = z.object({
	doc: short,
	sel: z.object({ anchor: short, head: short }).optional(),
});

const clientMsg: z.ZodType<ClientMsg> = z.discriminatedUnion("t", [
	z.object({
		t: z.literal("hello"),
		area: z.string(),
		since: z.number(),
		sinceId: z.string().optional(),
		device: z.string().optional(),
	}),
	z.object({
		t: z.literal("push"),
		area: z.string(),
		items: z.array(
			z.object({ k: z.string(), d: z.string(), u: z.string(), s: z.string().optional() }),
		),
	}),
	z.object({ t: z.literal("presence"), area: z.string(), at: presence.nullable() }),
	z.object({ t: z.literal("ping") }),
]);

export function parseClientMsg(raw: string): ClientMsg | null {
	try {
		const parsed = clientMsg.safeParse(JSON.parse(raw));
		return parsed.success ? parsed.data : null;
	} catch {
		return null;
	}
}

export class Workspace {
	store: Store;
	blobs: Blobs;
	conns = new Set<ServerWebSocket<Conn>>();
	private mirror: Mirror;

	/** `members`: who they are now, by full name. */
	constructor(
		dir: string,
		private members: () => Person[],
	) {
		this.store = new Store(dir);
		this.blobs = new Blobs(join(dir, "blobs"), this.store);
		this.store.fileText = (f) => this.blobs.text(f);
		this.mirror = new Mirror(this.store, join(dir, "vault"), this.blobs);
		this.store.on({
			update: (u, from) => {
				const { area, seq: last, uid: lastId } = u;
				const item: WireUpdate = { s: last, d: u.doc, u: toB64(u.data), o: u.origin };
				this.broadcast(area, { t: "updates", area, items: [item], last, lastId }, from);
			},
			event: (event) =>
				this.broadcast(this.store.areaOf(event.doc) ?? PERSONAL, { t: "event", event }),
			record: (r) => {
				if (r.file && this.blobs.needsWork(r)) this.blobs.schedule(r.id);
				if (r.id === PEOPLE_ID) this.syncPeople(); // a device may have written into it
			},
			purge: (ids, area) => this.broadcast(area, { t: "purged", area, ids }),
		});
		this.blobs.onStored = (hash) => {
			for (const ws of this.conns) if (ws.data.areas.size) send(ws, { t: "blob", hash });
		};
		this.blobs.scan();
		this.syncPeople();
		this.mirror.start();
	}

	/** Brings the list of people the devices have in line with the members. */
	syncPeople() {
		this.store.change(PEOPLE_ID, "system:members", (doc) => setPeople(doc, this.members()), {
			quiet: true,
		});
	}

	/** To every connection that said hello for the area, but not back to `from`. */
	private broadcast(area: string, msg: ServerMsg, from?: unknown) {
		for (const ws of this.conns) if (ws !== from && ws.data.areas.has(area)) send(ws, msg);
	}

	close() {
		this.mirror.stop();
		this.store.flush();
	}

	/** For a deleted workspace: nothing may write into its folder afterwards. */
	shut() {
		for (const ws of this.conns) ws.close(4404, "workspace deleted");
		this.close();
		this.blobs.stop();
		this.store.close();
	}

	hello(ws: ServerWebSocket<Conn>, msg: Extract<ClientMsg, { t: "hello" }>) {
		const area = msg.area;
		if (!AREAS.has(area)) return send(ws, { t: "denied", area });
		if (msg.device) ws.data.origin = personOrigin(ws.data.user, msg.device);
		const store = this.store;
		const last = store.log.last(area);
		send(ws, { t: "welcome", server: store.serverId, area, seq: last.seq, format: FORMAT });
		const reset = !store.log.knowsCursor(area, msg.since, msg.sinceId); // server restored from an older backup; replica must merge everything
		const since = reset ? 0 : msg.since;
		const purged = store.log.purgedSince(area, since);
		if (purged.length) send(ws, { t: "purged", area, ids: purged });
		const ids = store.docsSince(area, since);
		// at least one message, also without documents: it says the sync is done
		for (let i = 0; i === 0 || i < ids.length; i += SYNC_BATCH) {
			const items = ids.slice(i, i + SYNC_BATCH).map((d) => ({ d, u: toB64(store.stateOf(d)) }));
			const done = i + SYNC_BATCH >= ids.length;
			// Only the final batch carries the real position, so an interrupted first sync is retried.
			send(ws, {
				t: "updates",
				area,
				items,
				last: done ? last.seq : 0,
				lastId: done ? last.uid || undefined : undefined,
				initial: true,
				done,
				reset: reset && i === 0,
			});
		}
		ws.data.areas.add(area);
		for (const other of this.conns)
			if (other.data.presence?.area === area && other.data.userId !== ws.data.userId)
				send(ws, presenceOf(other.data, area));
	}

	/** Tells the other members where this connection is now; a user's own devices are not told. */
	private moved(conn: Conn, area: string, at: Presence | null) {
		conn.presence = at ? { area, at } : undefined;
		for (const ws of this.conns)
			if (ws.data.areas.has(area) && ws.data.userId !== conn.userId)
				send(ws, presenceOf(conn, area));
	}

	/** Its connection closed. */
	left(ws: ServerWebSocket<Conn>) {
		this.conns.delete(ws);
		if (ws.data.presence) this.moved(ws.data, ws.data.presence.area, null);
	}

	message(ws: ServerWebSocket<Conn>, msg: ClientMsg) {
		if (msg.t === "hello") this.hello(ws, msg);
		else if (msg.t === "ping") send(ws, { t: "pong" });
		else if (msg.t === "presence") {
			if (ws.data.areas.has(msg.area)) this.moved(ws.data, msg.area, msg.at);
		} else if (msg.t === "push") {
			// before the welcome the client has not checked the server id. No ack, so its outbox
			// resends after the next hello.
			const area = msg.area;
			if (!ws.data.areas.has(area)) return;
			const keys: string[] = [];
			let failed = false;
			for (const it of msg.items) {
				try {
					const step = it.s && /^[\w-]{1,40}$/.test(it.s) ? it.s : undefined;
					this.store.applyRemote(it.d, fromB64(it.u), ws.data.origin, ws, step, area);
				} catch (e) {
					if (e instanceof SQLiteError) {
						console.error("[sync] not stored", it.d, e);
						failed = true;
						break; // what follows may build on it
					}
					if (e instanceof AreaError) console.error(`[sync] refused: ${e.message}`);
					else console.error("[sync] bad update", it.d, e);
				}
				keys.push(it.k); // also malformed or misplaced updates: dropped instead of retried forever
			}
			const last = this.store.log.last(area);
			send(ws, { t: "ack", area, keys, last: last.seq, lastId: last.uid || undefined });
			// no ack for the rest: its outbox resends it after the next hello
			if (failed) ws.close(1013, "not stored");
		}
	}

	/** `rest` is the path after /w/<id>. */
	async handle(
		req: Request,
		rest: string,
		ctx: { user: Person; origin?: string; filesUrl: string },
	): Promise<Response> {
		const url = new URL(req.url);
		const store = this.store;
		const ops = new Ops(store, this.blobs, ctx.filesUrl, ctx.user.id);

		if (rest === "/api/activity") {
			const before = Number(url.searchParams.get("before") ?? 0) || undefined;
			const doc = url.searchParams.get("doc") ?? undefined;
			const limit = Number(url.searchParams.get("limit") ?? 60);
			if (!Number.isInteger(limit) || limit < 1 || limit > MAX_ACTIVITY)
				return fail(400, `limit must be a whole number from 1 to ${MAX_ACTIVITY}`);
			const under = url.searchParams.get("under");
			const docs = under ? [...subtree(ops, under)] : undefined;
			return json(store.events.list({ before, doc, docs, limit }));
		}

		// what an activity entry did to an item's text, from the kept versions
		if (rest === "/api/history") {
			store.flush();
			const t = store.versions.ofEvent(Number(url.searchParams.get("event")));
			return t ? json<EventText>(t) : fail(404, "no versions for this entry");
		}

		if (rest === "/api/undo" && req.method === "POST") {
			if (!(req.headers.get("content-type") ?? "").includes("application/json"))
				return fail(415, "JSON required");
			const b = await body<{ step?: unknown; device?: unknown }>(req);
			if (typeof b?.step !== "string") return fail(400, "step required");
			const device = typeof b.device === "string" ? b.device : undefined;
			try {
				return json(undoStep(store, b.step, personOrigin(ctx.user, device)));
			} catch (e) {
				if (e instanceof UndoError) return fail(409, e.message);
				throw e;
			}
		}

		if (rest === "/api/purge" && req.method === "POST") {
			const b = await body<{ id?: unknown; all?: unknown }>(req);
			if (typeof b?.id !== "string" && b?.all !== true)
				return fail(400, "id or all: true required");
			try {
				return json<PurgeResult>({
					purged: purge(ops, typeof b.id === "string" ? b.id : undefined),
				});
			} catch (e) {
				if (e instanceof OpError) return fail(404, e.message);
				throw e;
			}
		}

		const [, kind, key = ""] = /^\/api\/(blobs|texts|files)\/(.*)$/.exec(rest) ?? [];
		if (kind === "blobs") return blobApi(ops, req, url, key);
		if (kind === "texts" && req.method === "GET") return textApi(this.blobs, key);
		if (kind === "files" || rest === "/api/files") {
			const device = req.headers.get("x-orbis-device") ?? undefined;
			return fileApi(ops, req, url, key, ctx.origin ?? personOrigin(ctx.user, device));
		}
		return fail(404, "not found");
	}

	/** `filesUrl`: the file API, named to agents. */
	mcp(req: Request, person: Person, filesUrl: string): Promise<Response> {
		return handleMcp(this.store, req, this.blobs, person, filesUrl);
	}
}

const presenceOf = (conn: Conn, area: string): ServerMsg => ({
	t: "presence",
	area,
	conn: conn.id,
	who: { id: conn.userId, name: conn.name },
	at: conn.presence?.at ?? null,
});

/** From this length on a message goes out packed. */
const PACK_FROM = 1024;

function send(ws: ServerWebSocket<Conn>, msg: ServerMsg) {
	const text = JSON.stringify(msg);
	ws.send(text, text.length >= PACK_FROM);
}
