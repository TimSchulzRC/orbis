import { existsSync, readdirSync } from "node:fs";
import { createServer } from "node:net";
import { join, resolve } from "node:path";
import { Blobs } from "@orbis/server/blobs";
import { setUp } from "@orbis/server/setup";
import { Store } from "@orbis/server/store";

export const MCP_ACCEPT = "application/json, text/event-stream";
let rpcId = 0;
export const rpcBody = (method: string, params?: unknown) =>
	JSON.stringify({ jsonrpc: "2.0", id: ++rpcId, method, params });
/** The parts of an MCP JSON-RPC answer the tests read. */
export interface RpcAnswer {
	result: {
		content?: { text: string }[];
		isError?: boolean;
		prompts?: { name: string }[];
		messages?: { content: { text: string } }[];
		instructions?: string;
	};
}
export const toolText = (r: RpcAnswer) => r.result.content!.map((c) => c.text).join("\n");

export const ROOT = resolve(import.meta.dir, "../..");

export function freePort(): Promise<number> {
	return new Promise((res) => {
		const s = createServer();
		s.listen(0, "127.0.0.1", () => {
			const port = (s.address() as { port: number }).port;
			s.close(() => res(port));
		});
	});
}

/** The workspace folders in a data folder (workspaces/<id>). */
export function workspaceDirs(dataDir: string): string[] {
	const root = join(dataDir, "workspaces");
	return existsSync(root) ? readdirSync(root).map((n) => join(root, n)) : [];
}

/** Fills the first workspace of a data folder with the German setup and its examples, while no server runs on it. */
export async function seedExamples(dataDir: string) {
	const [dir] = workspaceDirs(dataDir);
	if (!dir) throw new Error(`no workspace in ${dataDir}`);
	const store = new Store(dir);
	const blobs = new Blobs(join(dir, "blobs"), store);
	await setUp(store, blobs, "de", { examples: true, quiet: false });
	blobs.stop();
	store.db.close();
}

/** The server as a program on a free port (`env` may depend on it), answering once /api/info does. */
export async function bootServer(
	env: Record<string, string> | ((port: number) => Record<string, string>),
	stderr: "ignore" | "inherit" = "ignore",
) {
	const port = await freePort();
	const proc = Bun.spawn(["bun", "apps/server/src/index.ts"], {
		cwd: ROOT,
		env: {
			...process.env,
			PORT: String(port),
			HOST: "127.0.0.1",
			...(typeof env === "function" ? env(port) : env),
		},
		stdout: "ignore",
		stderr,
	});
	const url = `http://127.0.0.1:${port}`;
	// generous: beside the other checks on a CI runner, a boot can take over 10 s under load
	for (let i = 0; i < 400; i++) {
		if (
			await fetch(`${url}/api/info`).then(
				(r) => r.ok,
				() => false,
			)
		)
			return { url, proc };
		await Bun.sleep(50);
	}
	proc.kill();
	throw new Error("server did not start");
}

export const auth = (token?: string): Record<string, string> =>
	token ? { authorization: `Bearer ${token}` } : {};
export const json = async (res: Promise<Response>) => (await res).json();
export const status = async (res: Promise<Response>) => (await res).status;
export const post = (
	base: string,
	path: string,
	body: unknown,
	token?: string,
	headers: Record<string, string> = {},
) =>
	fetch(base + path, {
		method: "POST",
		headers: { "content-type": "application/json", ...auth(token), ...headers },
		body: JSON.stringify(body),
	});
export const get = (
	base: string,
	path: string,
	token?: string,
	headers: Record<string, string> = {},
) => fetch(base + path, { headers: { ...auth(token), ...headers } });
export const del = (base: string, path: string, token?: string, body?: unknown) =>
	fetch(base + path, {
		method: "DELETE",
		headers: {
			...auth(token),
			...(body === undefined ? {} : { "content-type": "application/json" }),
		},
		body: body === undefined ? undefined : JSON.stringify(body),
	});

/** A file's content as the body: POST makes a file, PUT replaces a content. */
export const send = (
	method: "POST" | "PUT",
	url: string,
	body: BodyInit,
	token?: string,
	headers: Record<string, string> = {},
) => fetch(url, { method, headers: { ...auth(token), ...headers }, body });

export interface Account {
	token: string;
	user: { id: string };
}
export const PASSWORD = "secret12345";
/** A new account, named after its address. */
export async function signUp(base: string, email: string, invite?: string): Promise<Account> {
	const name = email.split("@")[0];
	const res = await post(base, "/api/account/signup", { name, email, password: PASSWORD, invite });
	if (!res.ok) throw new Error(`${res.status} ${await res.text()}`);
	return res.json();
}
/** A new workspace of the account, as the app creates the first one after signing up. */
export const newWorkspace = (base: string, token: string, name = "Personal") =>
	json(post(base, "/api/workspaces", { name }, token));
/** The account's MCP token for a workspace; it ends the one before. */
export const mcpToken = async (base: string, workspace: string, token: string): Promise<string> =>
	(await json(post(base, `/api/workspaces/${workspace}/mcp-token`, {}, token))).token;

export const mcpPost = (
	base: string,
	path: string,
	token: string,
	method: string,
	params?: unknown,
) =>
	fetch(base + path, {
		method: "POST",
		headers: { ...auth(token), "content-type": "application/json", accept: MCP_ACCEPT },
		body: rpcBody(method, params),
	});
export async function mcpTool(
	base: string,
	token: string,
	name: string,
	args: unknown,
	path: string,
): Promise<string> {
	return toolText(
		await (await mcpPost(base, path, token, "tools/call", { name, arguments: args })).json(),
	);
}

/** Signs up the server's first account; with `workspace`, creates one if it has none, as the app would. */
export async function firstAccount(url: string, workspace = true) {
	const { token } = await json(
		post(url, "/api/account/signup", { name: "E2E", email: "e2e@example.org", password: PASSWORD }),
	);
	const account = (): Promise<{ user: unknown; workspaces: { id: string; name: string }[] }> =>
		json(get(url, "/api/account", token));
	let me = await account();
	if (workspace && !me.workspaces.length) {
		await newWorkspace(url, token, "Persönlich");
		me = await account();
	}
	return { token, me };
}
