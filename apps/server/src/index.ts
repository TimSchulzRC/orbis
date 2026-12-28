// Workspace routes under /w/<id>/ need a member's token in the Authorization header. Besides the
// server's own page, only the apps in APP_ORIGINS (the desktop app, a web app served elsewhere) may
// call the server from a browser (CORS). ORBIS_WEB_APP=off serves no web app (headless).
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type {
	AccountInfo,
	InviteCode,
	InviteInfo,
	InviteLink,
	McpConnect,
	McpTokenInfo,
	Ok,
	Role,
	ServerInfo,
	SignedIn,
	SignupPolicy,
	SignupRequest,
	User,
} from "@orbis/core/api";
import { acceptLang, LANGS, type Lang } from "@orbis/core/i18n";
import { newId } from "@orbis/core/model";
import { agentOrigin, firstName, type Person, personOrigin } from "@orbis/core/origin";
import { isPreset, PRESETS } from "@orbis/core/presets";
import { upgradeSetup } from "@orbis/core/setup";
import type { Server, ServerWebSocket } from "bun";
import { AccountError, Accounts, randomToken } from "./accounts";
import { FRESH_SECONDS, SIGNUP_COOKIE } from "./auth";
import { DATA, MAX_ATTACH, MAX_BLOB, MAX_WS_MESSAGE, PORT } from "./config";
import { body, fail, json } from "./http";
import { loginConfig, loginMethods } from "./login";
import { agentName } from "./mcp";
import { SETUP_ORIGIN, setUp, storeWriter } from "./setup";
import { allowedHosts, appOrigins } from "./trust";
import { serveWebApp } from "./web-app";
import { type Conn, parseClientMsg, Workspace } from "./workspace";

const HOST = process.env.HOST ?? "127.0.0.1";
const PUBLIC_URL = process.env.ORBIS_PUBLIC_URL ?? "";
/** Every server brings the web app; ORBIS_WEB_APP=off makes it a server for sync, API and MCP only (headless). */
const WEB_APP = !/^(off|0|false|no)$/i.test(process.env.ORBIS_WEB_APP ?? "on");
/** The first account may always sign up. */
const SIGNUP = (
	["open", "invite", "off"].includes(process.env.ORBIS_SIGNUP ?? "")
		? process.env.ORBIS_SIGNUP
		: "invite"
) as SignupPolicy;
/** Set by the Dockerfile, e.g. 0.0.2-nightly.20261030.41. */
const VERSION = process.env.ORBIS_BUILD_VERSION || "dev";
const COMMIT = (process.env.ORBIS_BUILD_COMMIT ?? "").slice(0, 7);

mkdirSync(DATA, { recursive: true });
const configPath = join(DATA, "config.json");
const config: { authSecret?: string } = existsSync(configPath)
	? JSON.parse(readFileSync(configPath, "utf8"))
	: {};
if (!config.authSecret) {
	config.authSecret = randomToken() + randomToken();
	writeFileSync(configPath, JSON.stringify(config, null, 2), { mode: 0o600 });
}

const login = (() => {
	try {
		return loginConfig(process.env, PUBLIC_URL);
	} catch (e) {
		console.error(`[orbis] ${e instanceof Error ? e.message : e}`);
		process.exit(1);
	}
})();
if (!WEB_APP && !login.password && !login.sendCode)
	console.warn(
		"[orbis] ORBIS_WEB_APP=off, and ORBIS_LOGIN has neither password nor code: the desktop app and web apps served elsewhere can't sign in here",
	);
const accounts = new Accounts(DATA, {
	secret: config.authSecret,
	baseURL: PUBLIC_URL || `http://${HOST}:${PORT}`,
	policy: SIGNUP,
	login,
	// someone else proved the address this user signed up with
	onRevoke: (user) => closeConnsOf(user, "signed out"),
});

await accounts.init();

const open = new Map<string, Workspace>();
function workspace(id: string): Workspace | undefined {
	const known = open.get(id);
	if (known || !accounts.exists(id)) return known;
	const opened = new Workspace(accounts.dir(id));
	upgradeSetup(storeWriter(opened.store, SETUP_ORIGIN));
	open.set(id, opened);
	return opened;
}

/** `keep` spares connections, e.g. of the session that made the change. */
function closeConnsOf(userId: string, reason: string, keep?: (conn: Conn) => boolean) {
	for (const w of open.values())
		for (const ws of w.conns)
			if (ws.data.userId === userId && !keep?.(ws.data)) ws.close(4401, reason);
}

/** The address an agent or a script reaches this server at. */
const baseUrl = (req: Request, url: URL) =>
	PUBLIC_URL || `${url.protocol}//${req.headers.get("host")}`;

const methods = loginMethods(login);
const methodNames = [
	methods.password && "password",
	methods.emailCode && "email code",
	methods.passkey && "passkey",
	...methods.oauth.map((p) => p.id),
]
	.filter(Boolean)
	.join(", ");
console.log(
	`[orbis] ${VERSION}${COMMIT ? ` (${COMMIT})` : ""}, ${accounts.userCount()} accounts, signup ${SIGNUP}, sign-in by ${methodNames}, data in ${DATA}`,
);

/** For requests trusted only because a browser sent them. Browsers always send Origin on WebSocket upgrades and cross-site requests. */
function sameOrigin(req: Request): boolean {
	const origin = req.headers.get("origin");
	if (!origin) return req.headers.get("sec-fetch-site") !== "cross-site";
	try {
		return new URL(origin).host === req.headers.get("host");
	} catch {
		return false;
	}
}

/**
 * Apps on another origin that sign in and call the API like the server's own page: the desktop
 * app (its pages are orbis://app) and ORBIS_APP_ORIGINS, e.g. https://notes.example.org for the
 * web app served by another host, or https://dev.example.ts.net:* for one on any port. Every other
 * site gets no CORS answer.
 */
const isAppOrigin = appOrigins([
	"orbis://app",
	...(process.env.ORBIS_APP_ORIGINS ?? "").split(","),
]);
const appOrigin = (req: Request) => {
	const origin = req.headers.get("origin");
	return origin && isAppOrigin(origin) ? origin : undefined;
};
/** What an app signs in with: a password or a code by email. Passkeys and OAuth stay on the own page. */
const APP_AUTH = new Set([
	"/api/auth/sign-in/email",
	"/api/auth/email-otp/send-verification-otp",
	"/api/auth/sign-in/email-otp",
]);
/** They open the account to one more way in, so they need a recent sign-in. */
const ADDS_WAY_IN = new Set([
	"/api/auth/link-social",
	"/api/auth/passkey/generate-register-options",
	"/api/auth/passkey/verify-registration",
]);
/** From the server's own page or one of the apps. */
const trusted = (req: Request) => sameOrigin(req) || !!appOrigin(req);

/** An answer readable by the app that asked from another origin. */
function withCors(req: Request, res: Response): Response {
	const origin = appOrigin(req);
	if (!origin) return res;
	const out = new Response(res.body, res);
	out.headers.set("access-control-allow-origin", origin);
	out.headers.set("access-control-expose-headers", "x-orbis-missing");
	out.headers.append("vary", "origin");
	return out;
}

const allowedHost = allowedHosts([
	PUBLIC_URL ? new URL(PUBLIC_URL).host : "",
	...(process.env.ORBIS_ALLOWED_HOSTS ?? "").split(","),
]);

// Browsers cannot set headers on a WebSocket, so there the token comes as subprotocol "auth.<token>".
function tokenOf(req: Request): string | undefined {
	const auth = req.headers.get("authorization");
	if (auth?.startsWith("Bearer ")) return auth.slice(7).trim();
	const proto = req.headers.get("sec-websocket-protocol");
	return proto
		?.split(",")
		.map((p) => p.trim())
		.find((p) => p.startsWith("auth."))
		?.slice(5);
}

const MAX_NAME = 100;
const personOf = (user: User): Person => ({ id: user.id, name: firstName(user) });

const accountError = (e: unknown) => {
	if (e instanceof AccountError) return fail(e.status, e.message);
	throw e;
};

const done = () => json<Ok>({ ok: true });
const INVITES = "/api/invites/";
const PASSKEYS = "/api/account/passkeys/";
const isRole = (role: unknown): role is Role => role === "owner" || role === "member";

/**
 * After an OAuth sign-in: the session in the cookie becomes the app's token, the cookie goes. Only
 * on the server's own page, where OAuth runs: no other origin trades a cookie.
 */
async function claim(req: Request): Promise<Response> {
	if (appOrigin(req) || !sameOrigin(req)) return fail(403, "forbidden");
	const signedIn = await accounts.claim(req.headers);
	if (!signedIn) return fail(401, "unauthorized");
	const res = json<SignedIn>(signedIn);
	const { sessionToken, sessionData, dontRememberToken } = (await accounts.auth.$context)
		.authCookies;
	for (const { name } of [sessionToken, sessionData, dontRememberToken])
		res.headers.append(
			"set-cookie",
			`${name}=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax${name.startsWith("__Secure-") ? "; Secure" : ""}`,
		);
	res.headers.append("set-cookie", `${SIGNUP_COOKIE}=; Path=/api/auth; Max-Age=0; SameSite=Lax`);
	return res;
}

/** What members do with a workspace (/api/workspaces/<id><sub>); null for paths it does not handle. */
async function workspaceApi(
	req: Request,
	url: URL,
	user: string,
	id: string,
	sub: string,
): Promise<Response | null> {
	const role = accounts.role(id, user);
	if (!role) return fail(403, "not a member");
	if (sub === "" && req.method === "DELETE") {
		if (role !== "owner") return fail(403, "only owners delete");
		open.get(id)?.shut();
		open.delete(id);
		accounts.deleteWorkspace(id, user);
		return done();
	}
	if (sub === "" && req.method === "PATCH") {
		accounts.rename(id, user, (await body<{ name?: string }>(req))?.name ?? "");
		return done();
	}
	if (sub === "/members" && req.method === "GET") return json(accounts.members(id));
	if (sub.startsWith("/members/") && req.method === "DELETE") {
		const gone = sub.slice("/members/".length);
		accounts.removeMember(id, user, gone);
		// stop their devices now, not at their next message
		for (const ws of open.get(id)?.conns ?? [])
			if (ws.data.userId === gone) ws.close(4401, "membership ended");
		return done();
	}
	if (sub.startsWith("/members/") && req.method === "PATCH") {
		const next = (await body<{ role?: unknown }>(req))?.role;
		if (!isRole(next)) return fail(400, "role required");
		accounts.setRole(id, user, sub.slice("/members/".length), next);
		return done();
	}
	if (sub === "/invites" && req.method === "GET")
		return json<InviteLink[]>(accounts.invites(id, user));
	if (sub === "/invites" && req.method === "POST") {
		const { role: as = "member" } = (await body<{ role?: unknown }>(req)) ?? {};
		if (!isRole(as)) return fail(400, "role invalid");
		return json<InviteCode>({ code: accounts.createInvite(id, user, as) });
	}
	if (sub.startsWith("/invites/") && req.method === "DELETE") {
		accounts.revokeInvite(id, user, sub.slice("/invites/".length));
		return done();
	}
	if (sub === "/mcp-token" && req.method === "GET")
		return json<McpTokenInfo>({ created: accounts.mcpTokenCreated(id, user) });
	if (sub === "/mcp-token" && req.method === "DELETE") {
		accounts.revokeMcpToken(id, user);
		return done();
	}
	if (sub === "/mcp-token" && req.method === "POST") {
		const mcpUrl = `${baseUrl(req, url)}/w/${id}/mcp`;
		const mcpToken = accounts.mcpToken(id, user); // shown only this once
		return json<McpConnect>({
			mcpUrl,
			token: mcpToken,
			claudeCode: `claude mcp add --transport http orbis ${mcpUrl} --header "Authorization: Bearer ${mcpToken}" -s user`,
			json: {
				mcpServers: {
					orbis: {
						type: "http",
						url: mcpUrl,
						headers: { Authorization: `Bearer ${mcpToken}` },
					},
				},
			},
			vault: join(accounts.dir(id), "vault"),
		});
	}
	return null;
}

/** Returns null for paths it does not handle. */
async function accountApi(req: Request, path: string, url: URL): Promise<Response | null> {
	if (path === "/api/info") {
		return json<ServerInfo>({
			signup: SIGNUP,
			firstAccount: accounts.userCount() === 0,
			login: methods,
			version: VERSION,
			commit: COMMIT,
		});
	}

	if (path === "/api/account/claim" && req.method === "POST") return claim(req);
	if (path === "/api/account/signup" && req.method === "POST") {
		const b = await body<SignupRequest>(req);
		if (b?.passkey) {
			const { name = "", email, passkey } = b;
			if (!email) return fail(400, "email required");
			const invite = b.invite || undefined;
			return (
				passkey === true
					? accounts.startPasskeySignup({ name, email, invite })
					: accounts.finishPasskeySignup({ email, invite, passkey })
			).then((r) => json(r), accountError);
		}
		if (!login.password) return fail(403, "passwords off");
		if (!b?.email || !b.password) return fail(400, "email and password required");
		const details = {
			name: b.name ?? "",
			email: b.email,
			password: b.password,
			invite: b.invite || undefined,
		};
		return (
			login.sendCode
				? accounts.signUpWithCode({ ...details, lang: b.lang, code: b.code || undefined })
				: accounts.signUp(details)
		).then((r) => json(r), accountError);
	}

	if (path.startsWith(INVITES)) {
		const code = path.slice(INVITES.length);
		const inv = accounts.invite(code);
		if (!inv) return fail(404, "invite invalid");
		if (req.method === "GET")
			return json<InviteInfo>({
				workspace: inv.name,
				by: inv.by,
				role: inv.role,
				signup: accounts.canSignUp(code),
			});
	}

	const token = tokenOf(req);
	const session = await accounts.session(token);
	const user = session?.user;
	if (!user)
		return path.startsWith("/api/account") ||
			path.startsWith("/api/workspaces") ||
			path.startsWith(INVITES)
			? fail(401, "unauthorized")
			: null;
	try {
		if (path === "/api/account" && req.method === "GET") {
			return json<AccountInfo>({
				user,
				admin: accounts.isAdmin(user.id),
				password: await accounts.hasPassword(user.id),
				workspaces: accounts.workspacesOf(user.id),
			});
		}
		if (path === "/api/account" && req.method === "DELETE") {
			// needs the password, or a recent sign-in for accounts without one
			const password = (await body<{ password?: unknown }>(req))?.password;
			const missing =
				password === undefined ? await accounts.hasPassword(user.id) : typeof password !== "string";
			if (missing) return fail(400, "password required");
			await accounts.deleteAccount(user.id, password as string | undefined, session!.created);
			closeConnsOf(user.id, "account deleted");
			return done();
		}
		if (path === "/api/account/password" && req.method === "POST") {
			const b = await body<{ current?: unknown; next?: unknown }>(req);
			if (typeof b?.current !== "string" || typeof b.next !== "string")
				return fail(400, "passwords required");
			await accounts.changePassword(user.id, token!, b.current, b.next);
			// the other sessions were revoked, so close their connections
			closeConnsOf(user.id, "password changed", (conn) => conn.session === token);
			return done();
		}
		if (path.startsWith(PASSKEYS) && req.method === "DELETE") {
			await accounts.removePasskey(user.id, path.slice(PASSKEYS.length));
			return done();
		}
		if (path === "/api/account/signout" && req.method === "POST") {
			await accounts.signOut(token!);
			return done();
		}
		if (path === "/api/account/workspaces" && req.method === "PUT") {
			const b = await body<{ order?: unknown }>(req);
			if (!Array.isArray(b?.order) || !b.order.every((id) => typeof id === "string"))
				return fail(400, "order required");
			accounts.reorder(user.id, b.order as string[]);
			return done();
		}
		if (path === "/api/workspaces" && req.method === "POST") {
			const b = await body<{ name?: string; setup?: unknown; types?: unknown }>(req);
			if (!b?.name?.trim()) return fail(400, "name required");
			// setup: set it up here (the default types, or those named in `types`) for clients without the app – the app sends none and sets it up itself
			const setup = b.setup;
			if (setup !== undefined && typeof setup !== "boolean" && !LANGS.includes(setup as Lang))
				return fail(400, `setup must be true, false or one of ${LANGS.join(", ")}`);
			const types = b.types;
			if (types !== undefined && !(Array.isArray(types) && types.every(isPreset)))
				return fail(400, `types must be a list of ${PRESETS.join(", ")}`);
			if (types && !setup) return fail(400, "types need setup");
			const info = accounts.createWorkspace(user.id, b.name);
			if (!setup) return json(info);
			const lang =
				setup === true ? acceptLang(req.headers.get("accept-language")) : (setup as Lang);
			const w = workspace(info.id)!;
			await setUp(w.store, w.blobs, lang, { presets: types });
			return json({ ...info, setup: lang });
		}
		if (path.startsWith(INVITES) && req.method === "POST")
			return json(accounts.join(path.slice(INVITES.length), user.id));
		const route = path.match(/^\/api\/workspaces\/(?<id>[\w-]+)(?<sub>\/[\w/-]*)?$/)?.groups;
		if (route) return await workspaceApi(req, url, user.id, route.id!, route.sub ?? "");
	} catch (e) {
		return accountError(e);
	}
	return null;
}

/** Body limit of every route but the ones below. */
const SMALL_BODY = 1024 * 1024;
/** MCP: attach takes a file as base64 in the JSON. */
const MCP_BODY = Math.ceil((MAX_ATTACH * 4) / 3) + SMALL_BODY;
const FILE_ROUTE = /^\/w\/[\w-]{1,40}\/api\/(files(\/|$)|blobs\/)/;

/** Only the file routes take a file's content; they count it themselves while it streams. */
function bodyLimit(req: Request, path: string): number {
	if ((req.method === "POST" || req.method === "PUT") && FILE_ROUTE.test(path)) return MAX_BLOB;
	if (/^\/w\/[\w-]{1,40}\/mcp$/.test(path)) return MCP_BODY;
	return SMALL_BODY;
}

/**
 * 413 before anything reads a body over `max`: by Content-Length, or for a chunked body by reading
 * it up to `max` (the small routes read it whole anyway).
 */
async function capBody(req: Request, max: number): Promise<Request | Response> {
	const tooLarge = () => fail(413, `request too large (max ${Math.floor(max / 1024 / 1024)} MB)`);
	const length = req.headers.get("content-length");
	if (length !== null) return Number(length) > max ? tooLarge() : req;
	if (!req.body || max === MAX_BLOB) return req;
	const chunks: Uint8Array[] = [];
	let size = 0;
	for await (const chunk of req.body) {
		size += chunk.length;
		if (size > max) return tooLarge();
		chunks.push(chunk);
	}
	return new Request(req, { body: Buffer.concat(chunks) });
}

/** Better Auth: everything for the server's own page, signing in for the apps in APP_ORIGINS. */
async function authApi(incoming: Request, path: string): Promise<Response> {
	let req = incoming;
	// an OAuth provider sends the browser back from its own site; Better Auth checks the state
	const callback = req.method === "GET" && path.startsWith("/api/auth/callback/");
	// an app counts as one even where its origin's host looks like this server's (orbis://app, host "app")
	const app = appOrigin(req);
	if (!callback && (app || !sameOrigin(req))) {
		if (!app || !APP_AUTH.has(path)) return fail(403, "forbidden");
		// an app signs in with what it sends: cookies the browser keeps for this server stay out
		const headers = new Headers(req.headers);
		headers.delete("cookie");
		req = new Request(req, { headers });
	}
	// accounts are created through /api/account/signup
	if (path.startsWith("/api/auth/sign-up")) return fail(404, "not found");
	if (path.startsWith("/api/auth/passkey/") && !login.passkey) return fail(404, "not found");
	// passkeys go through /api/account/passkeys/<id>, which keeps an account's last way in; unlinking a
	// provider would not, and the app has no use for it
	if (path === "/api/auth/passkey/delete-passkey" || path === "/api/auth/unlink-account")
		return fail(404, "not found");
	if (ADDS_WAY_IN.has(path)) {
		// ask Better Auth for the session so it reads the token the same way its handler will
		const s = await accounts.auth.api.getSession({ headers: req.headers }).catch(() => null);
		if (!s || Date.now() - new Date(s.session.createdAt).getTime() > FRESH_SECONDS * 1000)
			return fail(403, "sign in again");
	}
	const res = await accounts.auth.handler(req);
	if (!app) return res;
	// an app keeps the token from the body: no session cookie for this server from another origin
	const out = new Response(res.body, res);
	out.headers.delete("set-cookie");
	return out;
}

/** Everything of one workspace (/w/<id><rest>): MCP, the file API, sync and its API. Tokens come in the header only, never in the URL. */
async function workspaceRoute(
	req: Request,
	srv: Server<Conn>,
	url: URL,
	id: string,
	rest: string,
): Promise<Response | undefined> {
	const token = tokenOf(req);
	const filesUrl = `${baseUrl(req, url)}/w/${id}/api/files`;
	const mcp = rest === "/mcp";
	const files = rest === "/api/files" || rest.startsWith("/api/files/");
	// the workspace's MCP token opens MCP and the file API: agents and scripts move files with it
	const agent = token && (mcp || files) ? accounts.mcpUser(id, token) : undefined;
	if (mcp) {
		const w = agent && workspace(id);
		return w ? w.mcp(req, personOf(agent), filesUrl) : fail(401, "unauthorized");
	}
	const user = agent ?? (await accounts.userOf(token));
	if (!user) return fail(401, "unauthorized");
	if (!agent && !accounts.role(id, user.id)) return fail(403, "not a member");
	const w = workspace(id);
	if (!w) return fail(404, "no such workspace");
	const person = personOf(user);
	if (rest === "/sync") {
		const ok = srv.upgrade(req, {
			data: {
				id: newId(),
				workspace: id,
				areas: new Set<string>(),
				origin: personOrigin(person),
				user: person,
				userId: user.id,
				// goes along with each move of their caret
				name: (user.name.trim() || person.name).slice(0, MAX_NAME),
				session: token,
			},
			headers: { "sec-websocket-protocol": "orbis" },
		});
		return ok ? undefined : fail(400, "expected WebSocket");
	}
	const origin = agent && agentOrigin(agentName(req), person);
	return w.handle(req, rest, { user: person, origin, filesUrl });
}

/** A request's answer; undefined once it became a WebSocket. */
async function route(incoming: Request, srv: Server<Conn>): Promise<Response | undefined> {
	const url = new URL(incoming.url);
	const path = url.pathname;
	if (!allowedHost(incoming.headers.get("host")))
		return new Response("Unknown host. Add it to ORBIS_ALLOWED_HOSTS or set ORBIS_PUBLIC_URL.", {
			status: 421,
		});

	const api = path.startsWith("/api/") || path.startsWith("/w/");
	// an app on another origin asks first whether it may (CORS preflight)
	if (
		api &&
		incoming.method === "OPTIONS" &&
		incoming.headers.get("access-control-request-method") &&
		appOrigin(incoming)
	) {
		return new Response(null, {
			status: 204,
			headers: {
				"access-control-allow-methods": "GET, POST, PUT, PATCH, DELETE",
				"access-control-allow-headers": "authorization, content-type, x-orbis-probe",
				"access-control-max-age": "86400",
			},
		});
	}
	const req = await capBody(incoming, bodyLimit(incoming, path));
	if (req instanceof Response) return req;

	if (path.startsWith("/api/auth/")) return authApi(req, path);

	// CSRF: a change without a token must come from this site or an app in APP_ORIGINS
	if (api && req.method !== "GET" && !tokenOf(req) && !trusted(req)) return fail(403, "forbidden");

	if (path.startsWith("/api/")) return (await accountApi(req, path, url)) ?? fail(404, "not found");

	const m = path.match(/^\/w\/(?<id>[\w-]{1,40})(?<rest>\/.*)$/)?.groups;
	if (m) return workspaceRoute(req, srv, url, m.id!, m.rest!);

	if (!WEB_APP)
		return new Response("This Orbis server serves sync, API and MCP only (ORBIS_WEB_APP=off).", {
			status: 404,
		});
	return serveWebApp(req, path, VERSION);
}

const server = Bun.serve<Conn>({
	port: PORT,
	hostname: HOST,
	idleTimeout: 0,
	// a file's content may be as large as MAX_BLOB (Bun's default stops at 128 MB); bodyLimit keeps
	// every other route far below
	maxRequestBodySize: MAX_BLOB,
	async fetch(req, srv) {
		const res = await route(req, srv);
		return res && withCors(req, res);
	},
	websocket: {
		maxPayloadLength: MAX_WS_MESSAGE,
		perMessageDeflate: true,
		// a device that went silent without closing (asleep, out of the network) is gone after this many
		// seconds, also for those who see who is there; Bun's own pings keep the others open
		idleTimeout: 60,
		open(ws) {
			open.get(ws.data.workspace)?.conns.add(ws);
		},
		close(ws) {
			open.get(ws.data.workspace)?.left(ws);
		},
		message(ws: ServerWebSocket<Conn>, raw) {
			if (!accounts.role(ws.data.workspace, ws.data.userId)) {
				ws.close(4401, "membership ended");
				return;
			}
			const msg = parseClientMsg(String(raw));
			if (msg) open.get(ws.data.workspace)?.message(ws, msg);
		},
	},
});

console.log(
	`[orbis] listening on http://${server.hostname}:${server.port}${WEB_APP ? "" : " (no web app: ORBIS_WEB_APP=off)"}`,
);

function stop() {
	for (const w of open.values()) w.close();
	process.exit(0);
}
process.on("SIGTERM", stop);
process.on("SIGINT", stop);
