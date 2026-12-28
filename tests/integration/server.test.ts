// The server as a program: accounts and workspaces (who sees what), with and without the web app,
// and the sync per workspace. Starts real servers.

import { Database } from "bun:sqlite";
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from "bun:test";
import { chmodSync, existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DAY_MS } from "@orbis/core/date";
import { FORMAT, PERSONAL } from "@orbis/core/model";
import { type ServerMsg, toB64 } from "@orbis/core/protocol";
import { docUpdate, removeTempDirs, tempDir } from "../support/helpers";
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
	signUp,
	status,
} from "../support/server";
import { register } from "../support/webauthn";

// Booting a server can exceed bun's 5 s default on a cold cache in CI. A timeout also kills every
// spawned server, failing all later tests, so tests get more than bootServer's 20 s.
setDefaultTimeout(30_000);

/** Another site. */
const EVIL = "https://evil.example.org";

const procs: ReturnType<typeof Bun.spawn>[] = [];
async function start(env: Record<string, string>): Promise<string> {
	const { url, proc } = await bootServer(env);
	procs.push(proc);
	return url;
}

let plain = "";
let bare = "";
let bareDir = "";
/** A file of the web app that can't be read at first. */
let script = "";
beforeAll(async () => {
	// a built web app of its own: the test does not depend on `bun run build`
	const dist = tempDir("orbis-dist-");
	writeFileSync(join(dist, "index.html"), "<!doctype html><title>Orbis under test</title>");
	mkdirSync(join(dist, "icons/dev"), { recursive: true });
	writeFileSync(join(dist, "icons/dev/icon.svg"), "<svg>dev</svg>");
	script = join(dist, "app.js");
	writeFileSync(script, "run()", { mode: 0o000 });
	bareDir = tempDir("orbis-server-");
	[plain, bare] = await Promise.all([
		start({ ORBIS_DATA: tempDir("orbis-server-"), ORBIS_WEB_DIST: dist }),
		start({ ORBIS_DATA: bareDir, ORBIS_WEB_APP: "off", ORBIS_SIGNUP: "open" }),
	]);
});
afterAll(async () => {
	for (const p of procs) {
		p.kill();
		await p.exited;
	}
	removeTempDirs();
});

const account = (base: string, token: string) => json(get(base, "/api/account", token));
/** The code of a new invite link. */
const invite = async (base: string, workspace: string, token: string, body = {}): Promise<string> =>
	(await json(post(base, `/api/workspaces/${workspace}/invites`, body, token))).code;
const signIn = (base: string, email: string, origin?: string) =>
	post(base, "/api/auth/sign-in/email", { email, password: PASSWORD }, undefined, {
		...(origin && { origin }),
	});
const setRole = (base: string, workspace: string, user: Account, role: string, token: string) =>
	fetch(`${base}/api/workspaces/${workspace}/members/${user.user.id}`, {
		method: "PATCH",
		headers: { "content-type": "application/json", ...auth(token) },
		body: JSON.stringify({ role }),
	});

/** A sync connection to a workspace that collects what the server sends; the token goes as subprotocol, as in browsers. */
async function connect(base: string, workspace: string, token: string) {
	const ws = new WebSocket(`${base.replace("http", "ws")}/w/${workspace}/sync`, [
		"orbis",
		`auth.${token}`,
	]);
	const msgs: ServerMsg[] = [];
	ws.onmessage = (e) => msgs.push(JSON.parse(String(e.data)));
	await new Promise((r, j) => {
		ws.onopen = r;
		ws.onerror = j;
		ws.onclose = j;
	});
	const until = async <T>(find: () => T | undefined, what: string): Promise<T> => {
		for (let i = 0; i < 150; i++) {
			const found = find();
			if (found !== undefined) return found;
			await Bun.sleep(20);
		}
		throw new Error(`${what}: ${JSON.stringify(msgs)}`);
	};
	let code: number | undefined;
	ws.onclose = (e) => {
		code = e.code;
	};
	return {
		ws,
		send: (msg: object) => ws.send(JSON.stringify(msg)),
		got: (pred: (m: ServerMsg) => boolean) => until(() => msgs.find(pred), "no such message"),
		/** The code the server closed the connection with. */
		closed: () => until(() => code, "the connection stayed open"),
	};
}

test("the first account is the admin, without a workspace until it creates one; then only with an invite (default)", async () => {
	expect(await json(get(plain, "/api/info"))).toMatchObject({
		signup: "invite",
		firstAccount: true,
	});
	const ada = await signUp(plain, "ada@example.org");
	expect(await account(plain, ada.token)).toMatchObject({
		admin: true,
		user: { email: "ada@example.org" },
		workspaces: [],
	});
	const { id: ws } = await newWorkspace(plain, ada.token);
	expect((await account(plain, ada.token)).workspaces).toEqual([
		{ id: ws, name: "Personal", role: "owner" },
	]);
	await expect(signUp(plain, "eve@example.org")).rejects.toThrow("403");
	expect(await status(get(plain, "/api/account"))).toBe(401);

	// an invite link: Bob joins Ada's workspace
	const code = await invite(plain, ws, ada.token);
	expect(await json(get(plain, `/api/invites/${code}`))).toEqual({
		workspace: "Personal",
		by: "ada",
		role: "member",
		signup: true,
	});
	const bob = await signUp(plain, "bob@example.org", code);
	expect(await account(plain, bob.token)).toMatchObject({
		admin: false,
		workspaces: [{ id: ws, name: "Personal", role: "member" }],
	});
	const roles = async () =>
		(await json(get(plain, `/api/workspaces/${ws}/members`, ada.token))).map(
			(m: { role: string }) => m.role,
		);
	expect(await roles()).toEqual(["owner", "member"]);
	// the last owner cannot leave; a member can
	const leave = ({ user, token }: Account) =>
		status(del(plain, `/api/workspaces/${ws}/members/${user.id}`, token));
	expect(await leave(ada)).toBe(409);
	expect(await leave(bob)).toBe(200);
	expect((await account(plain, bob.token)).workspaces).toEqual([]);
	expect(await roles()).toEqual(["owner"]);
});

test("a workspace is only open to its members – sync, activity, text history, MCP", async () => {
	const carla = await signUp(bare, "carla@example.org"); // open signup on this server
	const dan = await signUp(bare, "dan@example.org");
	const { id: ws } = await newWorkspace(bare, carla.token);
	const { id: other } = await newWorkspace(bare, dan.token);
	const activity = (query = "") => `/w/${ws}/api/activity${query}`;
	expect(await status(get(bare, activity(), carla.token))).toBe(200);
	expect(await status(get(bare, activity(), dan.token))).toBe(403);
	expect(await status(get(bare, activity()))).toBe(401);
	await expect(connect(bare, ws, dan.token)).rejects.toThrow();
	// MCP: a member's token for one workspace opens that one only
	const { token, mcpUrl } = await json(
		post(bare, `/api/workspaces/${ws}/mcp-token`, {}, carla.token),
	);
	expect(mcpUrl).toEndWith(`/w/${ws}/mcp`);
	const list = (w: string, t: string) => status(mcpPost(bare, `/w/${w}/mcp`, t, "tools/list"));
	expect(await list(ws, token)).toBe(200);
	expect(await list(other, token)).toBe(401);
	expect(await list(ws, carla.token)).toBe(401); // a session is no MCP token
	// what the agent changes names it and the member whose token it uses
	const tool = (name: string, args: unknown) => mcpTool(bare, token, name, args, `/w/${ws}/mcp`);
	const ref = "From the agent";
	await tool("create", { items: [{ title: ref }] });
	const events: { origin: string; title: string; doc: string }[] = await json(
		get(bare, activity("?limit=5"), carla.token),
	);
	const { origin, doc } = events.find((e) => e.title === ref)!;
	expect(origin).toBe(`agent:mcp;u=${carla.user.id};n=carla`);
	// what an entry changed in a text: for members only
	for (const body of ["First draft", "Second draft"]) {
		const base_version = JSON.parse(await tool("get", { ref })).version;
		await tool("update", { ref, body, base_version });
	}
	const [latest] = await json(get(bare, activity(`?doc=${doc}&limit=1`), carla.token));
	expect(latest.changes.find((c: { field: string }) => c.field === "body")).toMatchObject({
		diff: true,
	});
	for (const limit of ["-1", "0", "1.5", "NaN", "1e9"])
		expect(await status(get(bare, activity(`?limit=${limit}`), carla.token))).toBe(400);
	const history = (event: number, t: string) => get(bare, `/w/${ws}/api/history?event=${event}`, t);
	expect(await status(history(latest.id, dan.token))).toBe(403);
	expect(await json(history(latest.id, carla.token))).toEqual({
		doc,
		before: "First draft",
		after: "Second draft",
		from: 1,
		to: 2,
	});
	expect(await status(history(0, carla.token))).toBe(404);
	// under: an entry and everything below it, also in the trash; nothing beside it
	await tool("create", { items: [{ title: "Child", parent: ref }, { title: "Beside" }] });
	await tool("create", { items: [{ title: "Grandchild", parent: "Child" }] });
	await tool("delete", { ref: "Grandchild" });
	const below = await json(get(bare, activity(`?under=${doc}`), carla.token));
	expect(new Set(below.map((e: { title: string }) => e.title))).toEqual(
		new Set([ref, "Child", "Grandchild"]),
	);
});

test("a workspace made through the API gets the default types with setup (else the agent's setup tool); never twice", async () => {
	const eve = await signUp(bare, "agnes@example.org");
	const agentToken = async (ws: string) =>
		(await post(bare, `/api/workspaces/${ws}/mcp-token`, {}, eve.token).then((r) => r.json()))
			.token as string;
	const schema = async (ws: string) =>
		JSON.parse(await mcpTool(bare, await agentToken(ws), "schema", {}, `/w/${ws}/mcp`));
	// setup: true – in the language the client asks for
	const en = await post(
		bare,
		"/api/workspaces",
		{ name: "Agent project", setup: true },
		eve.token,
		{ "accept-language": "en-US,en;q=0.9,de;q=0.5" },
	).then((r) => r.json());
	expect(en).toMatchObject({ name: "Agent project", role: "owner", setup: "en" });
	expect((await schema(en.id)).types.map((t: { name: string }) => t.name)).toEqual([
		"Project",
		"Task",
	]);
	// a language named outright; without any: German
	const de = await post(bare, "/api/workspaces", { name: "Project DE", setup: "de" }, eve.token, {
		"accept-language": "en",
	}).then((r) => r.json());
	expect((await schema(de.id)).types.map((t: { name: string }) => t.name)).toEqual([
		"Projekt",
		"Task",
	]);
	expect(
		(
			await post(bare, "/api/workspaces", { name: "None", setup: true }, eve.token).then((r) =>
				r.json(),
			)
		).setup,
	).toBe("de");
	// types named: those; an empty list: none
	for (const [types, names] of [
		[["book"], ["Buch"]],
		[[], []],
	]) {
		const w = await post(
			bare,
			"/api/workspaces",
			{ name: "Named", setup: "de", types },
			eve.token,
		).then((r) => r.json());
		expect((await schema(w.id)).types.map((t: { name: string }) => t.name)).toEqual(names);
	}
	for (const wrong of [{ setup: "fr" }, { setup: true, types: ["x"] }, { types: [] }])
		expect(
			(await post(bare, "/api/workspaces", { name: "Wrong", ...wrong }, eve.token)).status,
		).toBe(400);
	// as the app creates them (no setup): nothing is set up on the server, the agent can do it once
	const plainWs = await newWorkspace(bare, eve.token, "Like the app");
	expect(plainWs.setup).toBeUndefined();
	const token = await agentToken(plainWs.id);
	const before = JSON.parse(await mcpTool(bare, token, "schema", {}, `/w/${plainWs.id}/mcp`));
	expect(before).toMatchObject({ types: [], not_set_up: expect.stringContaining("setup") });
	expect(await mcpTool(bare, token, "setup", { language: "de" }, `/w/${plainWs.id}/mcp`)).toMatch(
		/^Set up in German/,
	);
	expect(await mcpTool(bare, token, "setup", {}, `/w/${plainWs.id}/mcp`)).toMatch(/set up already/);
	expect(await mcpTool(bare, await agentToken(en.id), "setup", {}, `/w/${en.id}/mcp`)).toMatch(
		/set up already \(language en\)/,
	);
});

test("the sign-in only from the server's own page; other sites get no CORS answer", async () => {
	const email = "eve@example.org";
	const eve = await signUp(bare, email);
	const w = await newWorkspace(bare, eve.token);
	const res = await get(bare, `/w/${w.id}/api/activity`, eve.token, {
		origin: "https://app.example.org",
	});
	expect(res.headers.get("access-control-allow-origin")).toBeNull();
	expect(await status(signIn(bare, email, EVIL))).toBe(403);
	const own = await signIn(bare, email, bare);
	expect(own.status).toBe(200);
	expect(await account(bare, (await own.json()).token)).toMatchObject({ user: { email } });
});

test("the desktop app (orbis://app) and ORBIS_APP_ORIGINS sign in and call the API from their origin", async () => {
	const app = "orbis://app";
	const cors = (res: Response) => res.headers.get("access-control-allow-origin");
	const signup = (base: string, email: string, origin: string) =>
		post(base, "/api/account/signup", { email, password: PASSWORD }, undefined, { origin });
	const signedIn = await signIn(bare, "eve@example.org", app);
	expect(signedIn.status).toBe(200);
	expect(cors(signedIn)).toBe(app);
	expect(signedIn.headers.get("set-cookie")).toBeNull();
	const { token } = await signedIn.json();
	// only signing in: the rest of Better Auth (here: ending every session) stays with the own page
	const end = post(bare, "/api/auth/revoke-sessions", {}, undefined, { origin: app });
	expect(await status(end)).toBe(403);
	const [w] = (await account(bare, token)).workspaces;
	const preflight = await fetch(`${bare}/w/${w.id}/api/blobs/${"0".repeat(64)}`, {
		method: "OPTIONS",
		headers: {
			origin: app,
			"access-control-request-method": "PUT",
			"access-control-request-headers": "authorization",
		},
	});
	expect(preflight.status).toBe(204);
	expect(cors(preflight)).toBe(app);
	expect(preflight.headers.get("access-control-allow-headers")).toContain("authorization");
	expect(cors(await get(bare, `/w/${w.id}/api/activity`, token, { origin: app }))).toBe(app);
	// an app's sign-up needs no token either; other sites still get nothing
	expect(await status(signup(bare, "ida@example.org", app))).toBe(200);
	expect(await status(signup(bare, "gil@example.org", EVIL))).toBe(403);
	const evil = await fetch(`${bare}/api/info`, { method: "OPTIONS", headers: { origin: EVIL } });
	expect(cors(evil)).toBeNull();

	const web = "https://notes.example.org";
	const other = await start({
		ORBIS_DATA: tempDir("orbis-server-"),
		ORBIS_WEB_APP: "off",
		ORBIS_APP_ORIGINS: `${web}/`,
	});
	const first = await signup(other, "hal@example.org", web);
	expect(first.status).toBe(200);
	expect(cors(first)).toBe(web);
});

// The iPhone app (apps/mobile) calls like this: native requests carry no Origin and the app sends no
// cookies, the token goes in the header and, on the WebSocket, as the subprotocol. Servers without
// any setting for the app must keep taking it.
test("a native app without Origin and cookies signs in, reads its account, syncs and signs out", async () => {
	const ivy = await signUp(bare, "ivy@example.org");
	const w = await newWorkspace(bare, ivy.token);
	const signIn = await post(bare, "/api/auth/sign-in/email", {
		email: "ivy@example.org",
		password: "secret12345",
	});
	expect(signIn.status).toBe(200);
	const { token } = await signIn.json();
	expect(await account(bare, token)).toMatchObject({ workspaces: [{ id: w.id }] });
	// it writes an entry, and a fresh start of it gets the entry back
	const app = await connect(bare, w.id, token);
	app.send({ t: "hello", area: PERSONAL, since: 0, device: "iPhone-test" });
	expect(await app.got((m) => m.t === "welcome")).toMatchObject({ area: PERSONAL });
	const u = toB64(docUpdate({ id: "from-iphone", title: "Vom iPhone" }));
	app.send({ t: "push", area: PERSONAL, items: [{ k: "k1", d: "from-iphone", u }] });
	expect(await app.got((m) => m.t === "ack")).toMatchObject({ keys: ["k1"] });
	app.ws.close();
	const again = await connect(bare, w.id, token);
	again.send({ t: "hello", area: PERSONAL, since: 0, device: "iPhone-test" });
	await again.got((m) => m.t === "updates" && m.items.some((i) => i.d === "from-iphone"));
	again.ws.close();
	expect((await post(bare, "/api/account/signout", {}, token)).status).toBe(200);
	expect((await get(bare, "/api/account", token)).status).toBe(401);
});

test("without settings only passwords; the passkey routes stay shut; the OAuth cookie is traded only from the own page", async () => {
	const { login } = await json(get(bare, "/api/info"));
	expect(login).toEqual({ password: true, emailCode: false, passkey: false, oauth: [] });
	expect(await status(get(bare, "/api/auth/passkey/generate-authenticate-options"))).toBe(404);
	const claim = (origin: string) =>
		status(post(bare, "/api/account/claim", {}, undefined, { origin }));
	expect(await claim(EVIL)).toBe(403);
	expect(await claim("orbis://app")).toBe(403); // OAuth runs on the server's own page
	expect(await claim(bare)).toBe(401);
	// the way back from an OAuth provider comes from its site (Better Auth checks the state); nothing else does
	const crossSite = (path: string) =>
		fetch(bare + path, { headers: { "sec-fetch-site": "cross-site" }, redirect: "manual" });
	const callback = "/api/auth/callback/github";
	expect(await status(crossSite(`${callback}?code=x&state=y`))).not.toBe(403);
	expect(await status(crossSite("/api/auth/list-accounts"))).toBe(403);
	expect(await status(post(bare, callback, {}, undefined, { origin: EVIL }))).toBe(403);
	const pw = await signUp(bare, "pw@example.org");
	expect(await account(bare, pw.token)).toMatchObject({ password: true });
});

test("linking a provider (its address may differ) needs a sign-in of the last minutes", async () => {
	const kim = await signUp(bare, "kim@example.org");
	const link = (headers: Record<string, string>) =>
		post(bare, "/api/auth/link-social", { provider: "github", callbackURL: "/" }, undefined, {
			origin: bare,
			...headers,
		});
	// fresh: on to Better Auth (no GitHub on this server)
	expect(await status(link(auth(kim.token)))).not.toBe(403);
	const db = new Database(join(bareDir, "accounts.db"));
	db.query("UPDATE session SET createdAt = ? WHERE userId = ?").run(
		new Date(Date.now() - 11 * 60_000).toISOString(),
		kim.user.id,
	);
	db.close();
	const stale = await link(auth(kim.token));
	expect(stale.status).toBe(403);
	expect(await stale.json()).toMatchObject({ error: "sign in again" });
	// however the token is written (Better Auth also takes "bearer"), and without one
	expect(await status(link({ authorization: `bearer ${kim.token}` }))).toBe(403);
	expect(await status(link({}))).toBe(403);
	// a fresh token on the side (the WebSocket way) does not vouch for the stale one Better Auth would use
	const fresh = await signUp(bare, "kim2@example.org");
	const mixed = { ...auth(kim.token), "sec-websocket-protocol": `auth.${fresh.token}` };
	expect(await status(link(mixed))).toBe(403);
});

test("with passkeys alone: one makes the account, adding another needs a sign-in of the last minutes, the last one stays", async () => {
	const dir = tempDir("orbis-server-");
	const origin = "http://localhost:9"; // the passkeys' address; the test calls the server by its own
	const url = await start({
		ORBIS_DATA: dir,
		ORBIS_WEB_APP: "off",
		ORBIS_LOGIN: "passkey",
		ORBIS_PUBLIC_URL: origin,
	});
	const signup = (passkey: unknown) =>
		post(url, "/api/account/signup", { name: "Pia", email: "pia@example.org", passkey });
	const { options, challenge } = await json(signup(true));
	const [response] = register(options, origin);
	const { token, user } = await json(signup({ challenge, response }));
	expect(await account(url, token)).toMatchObject({ user: { name: "Pia" }, password: false });

	const optionsPath = "/api/auth/passkey/generate-register-options";
	const add = async (headers: Record<string, string>) => {
		const asked = await fetch(url + optionsPath, { headers });
		if (!asked.ok) return asked.status;
		const [response] = register(await asked.json(), origin);
		const cookie = asked.headers.getSetCookie()[0]!.split(";")[0]!;
		const path = "/api/auth/passkey/verify-registration";
		return status(post(url, path, { response }, undefined, { ...headers, cookie }));
	};
	expect(await add(auth(token))).toBe(200);
	// nobody signed in: only the signup above makes a passkey, whatever the request says
	expect(await add({})).toBe(403);
	const context = encodeURIComponent(JSON.stringify({ email: "eve@example.org", name: "Eve" }));
	expect(await status(get(url, `${optionsPath}?context=${context}`))).toBe(403);
	const db = new Database(join(dir, "accounts.db"));
	db.query("UPDATE session SET createdAt = ?").run(
		new Date(Date.now() - 11 * 60_000).toISOString(),
	);
	expect(await add(auth(token))).toBe(403);

	const keys = db.query<{ id: string }, [string]>("SELECT id FROM passkey WHERE userId = ?");
	const [first, second] = keys.all(user.id);
	const remove = (id: string) => status(del(url, `/api/account/passkeys/${id}`, token));
	expect((await Promise.all([remove(first!.id), remove(second!.id)])).sort()).toEqual([200, 409]);
	expect(keys.all(user.id)).toHaveLength(1);
	// not past the check either
	const direct = post(url, "/api/auth/passkey/delete-passkey", { id: second!.id }, token);
	expect(await status(direct)).toBe(404);
	const unlink = post(url, "/api/auth/unlink-account", { providerId: "credential" }, token);
	expect(await status(unlink)).toBe(404);
	db.close();
});

test("every server brings the web app; ORBIS_WEB_APP=off leaves sync, API and MCP", async () => {
	const app = await fetch(`${plain}/`);
	expect(app.status).toBe(200);
	expect(await app.text()).toContain("Orbis under test");
	// without a build version the server is dev and shows the dev icon
	expect(await (await fetch(`${plain}/icon.svg`)).text()).toBe("<svg>dev</svg>");
	const none = await fetch(`${bare}/`);
	expect(none.status).toBe(404);
	expect(await none.text()).toContain("ORBIS_WEB_APP=off");
	expect((await fetch(`${bare}/api/info`)).status).toBe(200);
	expect((await fetch(`${bare}/w/x/mcp`, { method: "POST" })).status).toBe(401); // there, asks for its token
});

test("the app's files come packed the way the browser takes them", async () => {
	for (const [accept, encoding] of [
		["gzip, deflate, br, zstd", "br"],
		["gzip, deflate", "gzip"],
		["br;q=0, gzip;q=0.5", "gzip"],
		["identity", null],
	] as const) {
		const app = await fetch(`${plain}/`, { headers: { "accept-encoding": accept } });
		expect(app.headers.get("content-encoding")).toBe(encoding);
		expect(app.headers.get("content-type")).toContain("text/html");
		expect(await app.text()).toContain("Orbis under test"); // fetch unpacks it
	}
	// a file that could not be read is read again, not refused until a restart
	const read = () => fetch(`${plain}/app.js`).then((r) => r.text());
	await read();
	chmodSync(script, 0o644);
	expect(await read()).toBe("run()");
});

test("sync per workspace: members get each other's changes", async () => {
	const fay = await signUp(bare, "fay@example.org");
	const w = await newWorkspace(bare, fay.token);
	const gus = await signUp(bare, "gus@example.org", await invite(bare, w.id, fay.token));
	const a = await connect(bare, w.id, fay.token);
	const b = await connect(bare, w.id, gus.token);
	a.send({ t: "hello", area: PERSONAL, since: 0, device: "a" });
	b.send({ t: "hello", area: PERSONAL, since: 0 });
	expect(await a.got((m) => m.t === "welcome")).toMatchObject({ area: PERSONAL, format: FORMAT });
	expect(await b.got((m) => m.t === "welcome")).toMatchObject({ area: PERSONAL });
	await b.got((m) => m.t === "updates" && !!m.done);

	const u = toB64(docUpdate({ id: "n1", title: "From the test" }));
	a.send({ t: "push", area: PERSONAL, items: [{ k: "k1", d: "n1", u }] });
	expect(await a.got((m) => m.t === "ack")).toMatchObject({ area: PERSONAL, keys: ["k1"] });
	const relayed = await b.got((m) => m.t === "updates" && m.items.some((i) => i.d === "n1"));
	expect(relayed).toMatchObject({ items: [{ d: "n1", o: `web:fay;u=${fay.user.id};d=a` }] });

	// another area inside the workspace: refused, the connection stays
	a.send({ t: "hello", area: "team-x", since: 0 });
	expect(await a.got((m) => m.t === "denied")).toEqual({ t: "denied", area: "team-x" });
	for (const c of [a, b]) c.ws.close();
});

test("an owner deletes a workspace for everyone, with its folder; a member cannot", async () => {
	const data = tempDir("orbis-server-");
	const base = await start({ ORBIS_DATA: data, ORBIS_SIGNUP: "open" });
	const owner = await signUp(base, "olga@example.org");
	const { id } = await newWorkspace(base, owner.token);
	const member = await signUp(base, "max@example.org", await invite(base, id, owner.token));
	const sync = await connect(base, id, owner.token); // open, with a connection
	const folder = join(data, "workspaces", id);
	expect(existsSync(folder)).toBe(true);

	const remove = (token: string) => status(del(base, `/api/workspaces/${id}`, token));
	expect(await remove(member.token)).toBe(403);
	expect(await remove(owner.token)).toBe(200);
	expect(await sync.closed()).toBe(4404); // the server shut it: its timers stopped, its database closed
	expect(existsSync(folder)).toBe(false);
	for (const { token } of [owner, member])
		expect((await account(base, token)).workspaces).toEqual([]);
	// nothing opens it again into its folder: not the API, not MCP, not a device reconnecting
	expect(await status(get(base, `/w/${id}/api/activity`, owner.token))).toBe(403);
	expect(await status(mcpPost(base, `/w/${id}/mcp`, owner.token, "tools/list"))).toBe(401);
	await expect(connect(base, id, owner.token)).rejects.toThrow();
	expect(existsSync(folder)).toBe(false);
});

test("account deletion requires a password and leaves last-owner workspaces intact", async () => {
	const email = "delete-owner@example.org";
	const { token, user } = await signUp(bare, email);
	const workspace = await newWorkspace(bare, token);
	const remove = (body: unknown, t = token) => status(del(bare, "/api/account", t, body));
	expect(await remove({ password: PASSWORD }, "invalid")).toBe(401);
	expect(await remove({})).toBe(400);
	expect(await remove({ password: "wrong" })).toBe(403);
	expect(await remove({ password: PASSWORD })).toBe(409);
	expect((await account(bare, token)).workspaces).toHaveLength(1);
	expect(await status(del(bare, `/api/workspaces/${workspace.id}`, token))).toBe(200);
	expect(await remove({ password: PASSWORD })).toBe(200);
	expect(await status(get(bare, "/api/account", token))).toBe(401);
	expect((await signIn(bare, email)).ok).toBe(false);
	// Credentials are gone too: the same email can register again.
	expect((await signUp(bare, email)).user.id).not.toBe(user.id);
});

test("deleting a member revokes sessions, invites, MCP tokens and live sync without deleting shared data", async () => {
	const owner = await signUp(bare, "delete-shared-owner@example.org");
	const { id } = await newWorkspace(bare, owner.token);
	const email = "delete-member@example.org";
	const member = await signUp(bare, email, await invite(bare, id, owner.token));
	const second = await json(signIn(bare, email));
	// only owners invite: the member becomes one first
	expect(await status(setRole(bare, id, member, "owner", owner.token))).toBe(200);
	const code = await invite(bare, id, member.token);
	const agent = await mcpToken(bare, id, member.token);
	const live = await connect(bare, id, member.token);
	expect(await status(del(bare, "/api/account", member.token, { password: PASSWORD }))).toBe(200);
	expect(await live.closed()).toBe(4401);
	for (const token of [member.token, second.token])
		expect(await status(get(bare, "/api/account", token))).toBe(401);
	expect(await status(get(bare, `/api/invites/${code}`))).toBe(404);
	expect(await status(mcpPost(bare, `/w/${id}/mcp`, agent, "tools/list"))).toBe(401);
	expect(await status(get(bare, `/w/${id}/api/activity`, owner.token))).toBe(200);
	expect(await json(get(bare, `/api/workspaces/${id}/members`, owner.token))).toHaveLength(1);
});

test("owners manage members and invite links: list, revoke, roles, remove; members cannot; the last owner stays", async () => {
	const olga = await signUp(bare, "manage-olga@example.org");
	const { id } = await newWorkspace(bare, olga.token);
	const api = `/api/workspaces/${id}`;
	const max = await signUp(bare, "manage-max@example.org", await invite(bare, id, olga.token));
	const role = (user: Account, r: string, by: Account) =>
		status(setRole(bare, id, user, r, by.token));
	const remove = (user: Account, by: Account) =>
		status(del(bare, `${api}/members/${user.user.id}`, by.token));
	const revoke = (code: string, by: Account) =>
		status(del(bare, `${api}/invites/${code}`, by.token));
	const open = (code: string) => status(get(bare, `/api/invites/${code}`));
	const first = await invite(bare, id, olga.token);

	// a member neither invites nor sees the links, changes roles or removes anyone
	expect(await status(post(bare, `${api}/invites`, {}, max.token))).toBe(403);
	expect(await status(get(bare, `${api}/invites`, max.token))).toBe(403);
	expect(await revoke(first, max)).toBe(403);
	expect(await role(olga, "member", max)).toBe(403);
	expect(await remove(olga, max)).toBe(403);

	// the owner sees every open link (newest first, who made it, until when) and revokes one
	const second = await invite(bare, id, olga.token);
	const links = () => json(get(bare, `${api}/invites`, olga.token));
	const [newest, ...older] = await links();
	expect(older.map((l: { code: string }) => l.code)).toEqual([first]);
	expect(newest).toEqual({
		code: second,
		by: "manage-olga",
		created: expect.any(Number),
		expires: expect.any(Number),
		role: "member",
	});
	expect(Math.round((newest.expires - newest.created) / DAY_MS)).toBe(14);
	expect(await revoke(first, olga)).toBe(200);
	expect(await revoke(first, olga)).toBe(404);
	expect(await open(first)).toBe(404);
	const late = await signUp(bare, "manage-late@example.org");
	expect(await status(post(bare, `/api/invites/${first}`, {}, late.token))).toBe(404);
	expect(await links()).toEqual([newest]);

	// roles: only "owner" or "member"; a new owner may invite
	expect(await role(max, "admin", olga)).toBe(400);
	expect(await role(max, "owner", olga)).toBe(200);
	expect((await account(bare, max.token)).workspaces[0].role).toBe("owner");
	const maxLink = await invite(bare, id, max.token);
	expect(maxLink).toEqual(expect.any(String));
	// two owners: one may step back; then the other is the last and stays
	expect(await role(olga, "member", max)).toBe(200);
	expect(await role(max, "member", max)).toBe(409);
	expect(await remove(max, max)).toBe(409);
	expect(await role(olga, "owner", max)).toBe(200);

	// removing someone: their connection ends, their agent token and their links go, the data stays
	const agent = await mcpToken(bare, id, max.token);
	const live = await connect(bare, id, max.token);
	expect(await remove(max, olga)).toBe(200);
	expect(await live.closed()).toBe(4401);
	expect((await account(bare, max.token)).workspaces).toEqual([]);
	expect(await status(mcpPost(bare, `/w/${id}/mcp`, agent, "tools/list"))).toBe(401);
	expect(await open(maxLink)).toBe(404);
	expect(await open(second)).toBe(200);
	expect(await status(get(bare, `/w/${id}/api/activity`, max.token))).toBe(403);
	expect(await remove(max, olga)).toBe(404);
	expect(await json(get(bare, `${api}/members`, olga.token))).toMatchObject([{ role: "owner" }]);
	expect(await role(olga, "member", olga)).toBe(409);
});

test("invite links give their role and work for one person, also when two sign up at once", async () => {
	const otto = await signUp(bare, "links-otto@example.org");
	const { id } = await newWorkspace(bare, otto.token);
	const api = `/api/workspaces/${id}/invites`;
	const link = (body = {}) => invite(bare, id, otto.token, body);
	const listed = (code: string) =>
		json(get(bare, api, otto.token)).then((all: { code: string }[]) =>
			all.find((l) => l.code === code),
		);
	const join = (code: string, { token }: Account) =>
		status(post(bare, `/api/invites/${code}`, {}, token));
	const roleIn = async ({ token }: Account) =>
		(await account(bare, token)).workspaces.find((x: { id: string }) => x.id === id)?.role;

	// only "owner" or "member"
	expect(await status(post(bare, api, { role: "admin" }, otto.token))).toBe(400);

	// a link for an owner: the new account is one at once, and the link is used up
	const forOwner = await link({ role: "owner" });
	expect(await json(get(bare, `/api/invites/${forOwner}`))).toMatchObject({ role: "owner" });
	const pia = await signUp(bare, "links-pia@example.org", forOwner);
	expect(await roleIn(pia)).toBe("owner");
	expect(await status(get(bare, `/api/invites/${forOwner}`))).toBe(404);

	// a link for a member (the default): someone already in keeps their role and does not use it up;
	// the first one new gets in, nobody after
	const once = await link();
	expect(await listed(once)).toMatchObject({ role: "member" });
	expect(await join(once, pia)).toBe(200);
	expect(await roleIn(pia)).toBe("owner");
	const quinn = await signUp(bare, "links-quinn@example.org");
	const rosa = await signUp(bare, "links-rosa@example.org");
	expect(await join(once, quinn)).toBe(200);
	expect(await roleIn(quinn)).toBe("member");
	expect(await join(once, rosa)).toBe(404);
	expect(await roleIn(rosa)).toBeUndefined();
	expect(await listed(once)).toBeUndefined();

	// two people at the same moment with one link: one gets in
	const race = await link();
	const both = await Promise.all(
		["links-race-a@example.org", "links-race-b@example.org"].map((e) =>
			signUp(bare, e, race).catch(() => null),
		),
	);
	const roles = await Promise.all(both.map((x) => x && roleIn(x)));
	expect(roles.filter(Boolean)).toEqual(["member"]);
});

test("where only invites let people sign up, a link makes one account, also when two try at once", async () => {
	const ada = await json(signIn(plain, "ada@example.org"));
	const { id } = await newWorkspace(plain, ada.token);
	const code = await invite(plain, id, ada.token);
	const attempt = (email: string) =>
		status(post(plain, "/api/account/signup", { email, password: PASSWORD, invite: code }));
	const both = await Promise.all(["once-a@example.org", "once-b@example.org"].map(attempt));
	expect(both.sort()).toEqual([200, 403]);
	expect(await attempt("once-c@example.org")).toBe(403);
	expect(await json(get(plain, `/api/workspaces/${id}/members`, ada.token))).toHaveLength(2);
});
