import { join } from "node:path";
import { replaceBody, touch } from "@orbis/core/model";
import { agentOrigin, personOrigin } from "@orbis/core/origin";
import { runSetup } from "@orbis/core/setup";
import { Blobs } from "@orbis/server/blobs";
import { handleMcp } from "@orbis/server/mcp";
import { Ops } from "@orbis/server/ops";
import { storeWriter } from "@orbis/server/setup";
import { Store } from "@orbis/server/store";
import type * as Y from "yjs";
import { tempDir } from "./helpers";
import { MCP_ACCEPT, type RpcAnswer, rpcBody, toolText } from "./server";

/** A server store in a fresh data directory, set up in German, with the agent's operations on it. */
export function setupStore(prefix: string, cacheSize?: number) {
	const dir = tempDir(prefix);
	const s = new Store(dir, cacheSize);
	runSetup(storeWriter(s, "system:setup"), "de");
	s.flush();
	return { dir, s, ops: opsOn(s) };
}

const FILES_URL = "http://127.0.0.1/api/files";
const blobsOf = (s: Store) => new Blobs(join(s.dir, "blobs"), s);
export const opsOn = (s: Store) => new Ops(s, blobsOf(s), FILES_URL);

export const AG = agentOrigin("claude-code", { id: "u1", name: "Tim" });
export const TIM = personOrigin({ id: "u1", name: "Tim" }, "Mac");
export const ANNA = personOrigin({ id: "u2", name: "Anna" }, "Phone");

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

/** The step id in an agent call's answer ("… (step s… – undo it …)"). */
export const stepOf = (out: string) => /\(step (s\w+)/.exec(out)![1]!;

/** An agent call body (`ops.call`) that runs `fn` and answers "ok". */
export const ok = (fn: () => unknown) => (): string => {
	fn();
	return "ok";
};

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
