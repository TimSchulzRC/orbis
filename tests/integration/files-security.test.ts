// Who may read and write file contents, and how much a request may carry: every way in needs a
// token in the header, never a session or MCP token in the URL. Starts a real server.
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from "bun:test";
import { sha256 } from "@orbis/server/blobs";
import { removeTempDirs, tempDir } from "../support/helpers";
import {
	type Account,
	auth,
	bootServer,
	del,
	get,
	json,
	mcpPost,
	mcpToken,
	mcpTool,
	newWorkspace,
	PASSWORD,
	post,
	send,
	signUp,
	status,
} from "../support/server";

setDefaultTimeout(60_000);

let base = "";
let proc: ReturnType<typeof Bun.spawn>;
let owner: Account;
let ws = "";
let agent = "";
/** Another account with its own workspace and MCP token. */
let stranger: Account;
let strangerWs = "";
let strangerAgent = "";

beforeAll(async () => {
	({ url: base, proc } = await bootServer({
		ORBIS_DATA: tempDir("orbis-filesec-"),
		ORBIS_WEB_APP: "off",
		ORBIS_SIGNUP: "open",
	}));
	const account = async (email: string) => {
		const a = await signUp(base, email);
		const { id } = await newWorkspace(base, a.token);
		return [a, id, await mcpToken(base, id, a.token)] as const;
	};
	[owner, ws, agent] = await account("owner@example.org");
	[stranger, strangerWs, strangerAgent] = await account("stranger@example.org");
});
afterAll(async () => {
	proc?.kill();
	await proc?.exited;
	removeTempDirs();
});

const files = () => `${base}/w/${ws}/api/files`;
const blob = (hash: string, w = ws) => `${base}/w/${w}/api/blobs/${hash}`;
interface Uploaded {
	id: string;
	hash: string;
}
async function uploaded(name: string, content: string, token = agent): Promise<Uploaded> {
	const res = await send("POST", `${files()}?name=${name}`, content, token);
	expect(res.status).toBe(201);
	return res.json();
}
/** A body sent in chunks, without Content-Length. */
const chunked = (bytes: number) =>
	new ReadableStream<Uint8Array>({
		start(c) {
			for (let left = bytes; left > 0; left -= 64 * 1024)
				c.enqueue(new Uint8Array(Math.min(left, 64 * 1024)).fill(0x7b));
			c.close();
		},
	});

test("routes without a file take small bodies only: 413 by Content-Length and when chunked", async () => {
	const MB = 1024 * 1024;
	const signup = (body: BodyInit) =>
		status(
			send("POST", `${base}/api/account/signup`, body, undefined, {
				"content-type": "application/json",
			}),
		);
	const account = { email: "small@example.org", password: PASSWORD, name: "Small" };
	expect(await signup(JSON.stringify({ ...account, name: "x".repeat(2 * MB) }))).toBe(413);
	expect(await signup(chunked(2 * MB))).toBe(413);
	// a small chunked body still arrives
	expect(await signup(new Blob([JSON.stringify(account)]).stream())).toBe(200);
	// a workspace route as well, with a valid token
	const undo = send("POST", `${base}/w/${ws}/api/undo`, chunked(2 * MB), owner.token, {
		"content-type": "application/json",
	});
	expect(await status(undo)).toBe(413);
	// the file routes take more than that
	expect(await status(send("POST", `${files()}?name=big.bin`, chunked(3 * MB), agent))).toBe(201);
});

test("the app's upload by hash streams and checks the hash: a wrong one is 400 and leaves nothing", async () => {
	const content = "Content by hash";
	const hash = sha256(content);
	const wrong = sha256("something else");
	const read = (h: string) => fetch(blob(h), { headers: auth(owner.token) });
	expect(await status(send("PUT", blob(wrong), content, owner.token))).toBe(400);
	for (const h of [wrong, hash]) expect(await status(read(h))).toBe(404);
	const stream = new Blob([content]).stream();
	expect(await status(send("PUT", blob(hash), stream, owner.token))).toBe(200);
	expect(await (await read(hash)).text()).toBe(content);
});

/** Every way to read or write the content of `f`. */
const WAYS: Record<string, (f: Uploaded) => [method: string, url: string, body?: string]> = {
	"GET file": (f) => ["GET", `${files()}/${f.id}`],
	"HEAD file": (f) => ["HEAD", `${files()}/${f.id}`],
	"POST file": () => ["POST", `${files()}?name=new.txt`, "new"],
	"PUT file": (f) => ["PUT", `${files()}/${f.id}`, "replaced"],
	"GET blob": (f) => ["GET", blob(f.hash)],
	"PUT blob": () => ["PUT", blob(sha256("written")), "written"],
	"GET text": (f) => ["GET", `${base}/w/${ws}/api/texts/${f.hash}`],
};
/** 401 or 403, and nothing of the content in the answer. */
async function refused(
	f: Uploaded,
	content: string,
	headers: Record<string, string>,
	{ query = "", ways = Object.keys(WAYS) } = {},
) {
	for (const way of ways) {
		const [method, url, body] = WAYS[way]!(f);
		const full = query && `${url}${url.includes("?") ? "&" : "?"}${query}`;
		const res = await fetch(full || url, { method, headers, body });
		const text = await res.text();
		if (![401, 403].includes(res.status)) throw new Error(`${way} ${query}: ${res.status} ${text}`);
		expect(text).not.toContain(content);
		expect(res.headers.get("x-orbis-hash")).toBeNull();
	}
}

test("without a token, with a wrong one, with the token in the query: 401, no data", async () => {
	const secret = "Secret content 1";
	const f = await uploaded("secret.txt", secret);
	await refused(f, secret, {});
	await refused(f, secret, auth("obt_wrong"));
	await refused(f, secret, auth(`${owner.token.slice(0, -2)}xx`));
	await refused(f, secret, { authorization: owner.token }); // without "Bearer"
	// tokens never count in the URL, neither the session nor the MCP token, under any name
	for (const name of ["t", "token", "access_token", "s", "auth"])
		for (const token of [owner.token, agent])
			await refused(f, secret, {}, { query: `${name}=${encodeURIComponent(token)}` });
});

test("the MCP token of another workspace, or a session of a non-member: 401/403, no data", async () => {
	const secret = "Secret content 2";
	const f = await uploaded("secret2.txt", secret);
	await refused(f, secret, auth(strangerAgent));
	await refused(f, secret, auth(stranger.token));
	// the MCP token opens the file API and /mcp only, not the app's routes
	await refused(f, secret, auth(agent), { ways: ["GET blob", "PUT blob", "GET text"] });
	expect(await status(get(base, `/w/${ws}/api/activity`, agent))).toBe(401);
	expect(await status(mcpPost(base, `/w/${ws}/mcp`, strangerAgent, "tools/list"))).toBe(401);
});

test("a former member: session and MCP token refused at once", async () => {
	const { code } = await json(post(base, `/api/workspaces/${ws}/invites`, {}, owner.token));
	const member = await signUp(base, "member@example.org", code);
	const memberAgent = await mcpToken(base, ws, member.token);
	const secret = "Secret content 3";
	const f = await uploaded("secret3.txt", secret, memberAgent);
	const read = await fetch(blob(f.hash), { headers: auth(member.token) });
	expect(await read.text()).toBe(secret);

	const membership = `/api/workspaces/${ws}/members/${member.user.id}`;
	expect(await status(del(base, membership, owner.token))).toBe(200);
	await refused(f, secret, auth(member.token));
	await refused(f, secret, auth(memberAgent));
	expect(await status(mcpPost(base, `/w/${ws}/mcp`, memberAgent, "tools/list"))).toBe(401);
});

test("a new MCP token ends the one before, a revoked one is refused at once; the app learns only whether one is active", async () => {
	const { token } = await signUp(base, "tokens@example.org");
	const { id } = await newWorkspace(base, token);
	const route = `/api/workspaces/${id}/mcp-token`;
	const upload = (t: string) =>
		status(send("POST", `${base}/w/${id}/api/files?name=x.txt`, "x", t));
	const info = () => json(get(base, route, token));
	const before = Date.now();
	const first = await mcpToken(base, id, token);
	const second = await mcpToken(base, id, token);
	expect(await upload(first)).toBe(401);
	expect(await upload(second)).toBe(201);
	const active = await info();
	expect(active).toEqual({ created: expect.any(Number) }); // never the token itself
	expect(active.created).toBeGreaterThanOrEqual(before);
	// only one's own token: both routes need membership
	expect(await status(get(base, route, stranger.token))).toBe(403);
	expect(await status(del(base, route, stranger.token))).toBe(403);
	expect(await status(del(base, route, token))).toBe(200);
	expect(await info()).toEqual({ created: null });
	expect(await upload(second)).toBe(401);
	expect(await status(mcpPost(base, `/w/${id}/mcp`, second, "tools/list"))).toBe(401);
});

test("contents by hash: no reading across workspaces, no foreign content under a hash", async () => {
	const secret = "Secret content 5";
	const f = await uploaded("secret5.txt", secret);
	// the hash is known (X-Orbis-Hash, ETag, get): still nothing from another workspace
	for (const token of [stranger.token, strangerAgent])
		for (const query of ["", "?check=1"]) {
			const res = await fetch(blob(f.hash, strangerWs) + query, {
				headers: { ...auth(token), "x-orbis-probe": "1" },
			});
			expect(res.status === 401 || res.headers.get("x-orbis-missing") === "1").toBe(true);
			expect(await res.text()).not.toContain(secret);
		}
	// writing another content under that hash fails, here and there
	expect(await status(send("PUT", blob(f.hash), "slipped in", owner.token))).toBe(400);
	const there = blob(f.hash, strangerWs);
	expect(await status(send("PUT", there, "slipped in", stranger.token))).toBe(400);
	expect(await status(fetch(there, { headers: auth(stranger.token) }))).toBe(404);
	const own = await fetch(blob(f.hash), { headers: auth(owner.token) });
	expect(await own.text()).toBe(secret);
});

test("CSRF and CORS: no way in without the header, no CORS answer for foreign sites", async () => {
	const f = await uploaded("csrf.txt", "csrf");
	const file = `${files()}/${f.id}`;
	const cookie = `better-auth.session_token=${owner.token}`;
	const origin = "https://evil.example";
	const evil = { origin, "sec-fetch-site": "cross-site", cookie };
	for (const way of ["POST file", "PUT file", "PUT blob"]) {
		const [method, url, body] = WAYS[way]!(f);
		expect(await status(fetch(url, { method, headers: evil, body }))).toBe(403);
	}
	// even from this site, a cookie alone is no token
	expect(await status(fetch(file, { headers: { cookie } }))).toBe(401);
	const preflight = await fetch(file, {
		method: "OPTIONS",
		headers: {
			origin,
			"access-control-request-method": "PUT",
			"access-control-request-headers": "authorization",
		},
	});
	const read = await fetch(file, { headers: { ...auth(agent), origin } });
	for (const { headers } of [preflight, read]) {
		expect(headers.get("access-control-allow-origin")).toBeNull();
		expect(headers.get("access-control-allow-credentials")).toBeNull();
	}
});

test("every file type is accepted; none runs in the app's origin: images show sandboxed, the rest downloads", async () => {
	const html = "<html><script>alert(1)</script></html>";
	const svg = '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>';
	for (const name of ["x.html", "x.htm", "x.xhtml", "x.js", "x.svg", "x.jar", "x.seexsd", "none"]) {
		// a content of its own for each: files with the same one share a hash
		const f = await uploaded(name, `${name === "x.svg" ? svg : html}<!-- ${name} -->`);
		const down = (await fetch(`${files()}/${f.id}`, { headers: auth(agent) })).headers;
		const shown = (await fetch(blob(f.hash), { headers: auth(owner.token) })).headers;
		for (const h of [down, shown]) {
			expect(h.get("x-content-type-options")).toBe("nosniff");
			expect(h.get("content-security-policy")).toBe("sandbox");
			expect(h.get("referrer-policy")).toBe("no-referrer");
		}
		// through the file API always a download, by hash an SVG is an image
		expect(down.get("content-disposition")).toStartWith("attachment;");
		if (name === "x.svg") {
			expect(shown.get("content-type")).toBe("image/svg+xml");
			expect(shown.get("content-disposition")).toBeNull();
		} else {
			expect(shown.get("content-type")).toBe("application/octet-stream");
			expect(shown.get("content-disposition")).toStartWith("attachment;");
		}
	}
});

test("answers and instructions carry no token, neither in a command nor in a link", async () => {
	const f = await uploaded("Report.txt", "Report");
	const mcp = `/w/${ws}/mcp`;
	const params = {
		protocolVersion: "2025-06-18",
		capabilities: {},
		clientInfo: { name: "t", version: "1" },
	};
	for (const text of [
		JSON.stringify(f),
		await mcpTool(base, agent, "get", { ref: f.id }, mcp),
		await (await mcpPost(base, mcp, agent, "initialize", params)).text(),
		await (await mcpPost(base, mcp, agent, "tools/list")).text(),
	]) {
		for (const token of [agent, owner.token]) expect(text).not.toContain(token);
		expect(text).not.toMatch(/[?&](t|s|token)=/);
	}
});

test("attach with a url fetches public addresses only", async () => {
	for (const url of [`${base}/api/info`, "http://169.254.169.254/latest/", "file:///etc/passwd"])
		expect(await mcpTool(base, agent, "attach", { name: "x.txt", url }, `/w/${ws}/mcp`)).toMatch(
			/not a public address|Only http\(s\)/,
		);
});
