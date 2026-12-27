import { join } from "node:path";
import { replaceBody, touch } from "@orbis/core/model";
import { agentOrigin, personOrigin } from "@orbis/core/origin";
import { runSetup } from "@orbis/core/setup";
import { Blobs } from "@orbis/server/blobs";
import { handleMcp } from "@orbis/server/mcp";
import { Ops } from "@orbis/server/ops";
import { comment } from "@orbis/server/ops/comments";
import {
	addUpdate,
	create,
	place,
	remove,
	restore,
	setStatusGroup,
	suggest,
	update,
} from "@orbis/server/ops/items";
import { defineType, updateType } from "@orbis/server/ops/types";
import { storeWriter } from "@orbis/server/setup";
import { Store } from "@orbis/server/store";
import * as Y from "yjs";
import { tempDir } from "./helpers";
import { MCP_ACCEPT, type RpcAnswer, rpcBody, toolText } from "./server";

/** A server store in a fresh data directory, set up in German, with the operations on it. */
export function setupStore(prefix: string, cacheSize?: number) {
	const dir = tempDir(prefix);
	const s = new Store(dir, cacheSize);
	runSetup(storeWriter(s, "system:setup"), "de");
	s.flush();
	const ops = opsOn(s);
	return { dir, s, ops, agent: agentOn(ops) };
}

const FILES_URL = "http://127.0.0.1/api/files";
const blobsOf = (s: Store) => new Blobs(join(s.dir, "blobs"), s);
export const opsOn = (s: Store) => new Ops(s, blobsOf(s), FILES_URL, "u1");

export const AG = agentOrigin("claude-code", { id: "u1", name: "Tim" });
export const TIM = personOrigin({ id: "u1", name: "Tim" }, "Mac");
export const ANNA = personOrigin({ id: "u2", name: "Anna" }, "Phone");

/** The changing operations as the agent `AG` calls them: `agent.create({ title: "Idea" })`. */
export type Agent = ReturnType<typeof agentOn>;
function agentOn(ops: Ops) {
	const as =
		<A extends unknown[], R>(fn: (ops: Ops, ...args: [...A, origin: string]) => R) =>
		(...args: A) =>
			fn(ops, ...args, AG);
	return {
		/** Runs `fn` as one agent call, so its changes are one step. Returns the step. */
		step: (fn: () => unknown) => {
			const answer = ops.call(AG, () => {
				fn();
				return "ok";
			});
			return stepOf(answer);
		},
		create: as(create),
		update: as(update),
		place: as(place),
		addUpdate: as(addUpdate),
		comment: as(comment),
		suggest: (ref: string, input: Parameters<typeof suggest>[2]) =>
			suggest(ops, ref, input, AG, AG),
		remove: as(remove),
		restore: as(restore),
		setStatusGroup: as(setStatusGroup),
		defineType: as(defineType),
		updateType: as(updateType),
	};
}

/** A person's edit in the app: one step of its own. Returns the step. */
export function edit(s: Store, origin: string, id: string, fn: (doc: Y.Doc) => void): string {
	const step = s.step(origin, (step) => {
		s.change(id, origin, (d) => {
			fn(d);
			touch(d);
		});
		return step;
	});
	s.flush();
	return step;
}
export const write = (s: Store, origin: string, id: string, body: string) =>
	edit(s, origin, id, (d) => replaceBody(d, body));

/** What a device sends after `fn` changed its own copy of the document. */
export function deviceUpdate(s: Store, id: string, fn: (doc: Y.Doc) => void): Uint8Array {
	const d = new Y.Doc({ guid: id });
	Y.applyUpdate(d, s.stateOf(id));
	const before = Y.encodeStateVector(d);
	d.transact(() => fn(d));
	return Y.encodeStateAsUpdate(d, before);
}

/** The step id in an agent call's answer ("… (step s… – undo it …)"). */
export const stepOf = (out: string) => /\(step (s\w+)/.exec(out)![1]!;

/** One MCP request straight into the store's handler, no server in between. */
export async function rpc(s: Store, method: string, params?: unknown): Promise<RpcAnswer> {
	const req = new Request("http://127.0.0.1/mcp", {
		method: "POST",
		headers: { "content-type": "application/json", accept: MCP_ACCEPT },
		body: rpcBody(method, params),
	});
	return (await handleMcp(s, req, blobsOf(s), { id: "u0", name: "Kai" }, FILES_URL)).json();
}
export async function tool(
	s: Store,
	name: string,
	args: unknown,
): Promise<{ text: string; error: boolean }> {
	const r = await rpc(s, "tools/call", { name, arguments: args });
	return { text: toolText(r), error: !!r.result.isError };
}
