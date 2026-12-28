// The accounts on this device and their workspaces ("spaces"). The app's own server (platform.ts)
// has one account; further servers can be connected, one account each. Each workspace is
// its own replica with its own storage; one is open in the app, the others sync alongside. Kept in
// localStorage so the app opens offline.

import type {
	AccountInfo,
	ErrorBody,
	Ok,
	PasskeySignup,
	SignedIn,
	SignupRequest,
	User,
	VerifyFirst,
	WorkspaceInfo,
} from "@orbis/core/api";
import type { T } from "@orbis/core/i18n";
import { firstName } from "@orbis/core/origin";
import { startAuthentication, startRegistration } from "@simplewebauthn/browser";
import { navigate, parseHash, spaceHref } from "./address";
import { type SpaceLink, storageNames } from "./browser";
import { setFiles } from "./files";
import { tr } from "./i18n";
import { deviceLabel } from "./lib/platform";
import { createStore } from "./lib/store";
import { moveInArray } from "./lib/utils";
import { desktop, homeUrl } from "./platform";
import {
	deleteReplica,
	onlyHere,
	openReplica,
	type Replica,
	type SpaceStart,
	setUpAsNew,
} from "./replicas";
import { setRepo } from "./repo";
import { globalPage } from "./scope";
import { withFresh } from "./space-order";
import { KEYS, readJSON, writeJSON } from "./ui/storage";

export interface Account {
	token: string;
	user: User;
	/** has a password to sign in with */
	password?: boolean;
	/** the server no longer accepts the token */
	lost?: boolean;
}

/** A further server's account: its address (an origin) and the account. */
interface Remote {
	url: string;
	account: Account;
}

/** A workspace; `server`: the further server it lies on, none for the app's own. */
export type Space = WorkspaceInfo & { server?: string };

// the desktop app's own server always has its account signed in (the app made it)
let account: Account | null = desktop
	? { token: desktop.local.token, user: desktop.local.user }
	: readJSON(KEYS.account, null);
let remotes: Remote[] = readJSON(KEYS.servers, []);
let spaces: Space[] = readJSON<Space[]>(KEYS.spaces, []).filter(
	(s) => !s.server || remotes.some((r) => r.url === s.server),
);
let active: string | null = localStorage.getItem(KEYS.active);
/** Workspaces shown on this device (sidebar, inbox); null = all. */
let shown: string[] | null = readJSON(KEYS.shown, null);
/** Counts the saved changes, to render what shows them again. */
const version = createStore(0);

function save() {
	writeJSON(KEYS.account, account);
	writeJSON(KEYS.servers, remotes);
	writeJSON(KEYS.spaces, spaces);
	if (active) localStorage.setItem(KEYS.active, active);
	else localStorage.removeItem(KEYS.active);
	writeJSON(KEYS.shown, shown);
	version.set(version.get() + 1);
}

export function useAccounts() {
	version.use();
	return { account, remotes, spaces, active: activeSpace(), shown: shownSpaces() };
}

/** The workspaces chosen to be seen; never none (a choice that left none shows all). */
export function shownSpaces(): Space[] {
	const list = spaces.filter((s) => !shown || shown.includes(s.id));
	return list.length ? list : spaces;
}

/** Picking every workspace is stored as "all" so new ones show too. */
export function setShown(ids: string[]) {
	shown = spaces.every((s) => ids.includes(s.id)) ? null : ids;
	save();
	const seen = shownSpaces();
	if (!active || seen.some((s) => s.id === active)) return;
	// the open workspace hidden: the first one shown opens instead; a page of the hidden one gives way to Home
	const { space, rest } = parseHash();
	const everywhere = globalPage((rest.split("?")[0] ?? "").split("/").filter(Boolean), space);
	activate(seen[0]!.id);
	if (space || !everywhere)
		navigate(everywhere ? rest : "/", { space: seen[0]!.id, replace: true });
}

export const activeSpace = () => spaces.find((s) => s.id === active);
export const spaceById = (id: string) => spaces.find((s) => s.id === id);

/** The workspaces on `server` (the app's own without), in their order. */
export const spacesOn = (server?: string) => spaces.filter((s) => s.server === server);

// ---------- servers ----------

/** The address of a server: a further one's own, or the app's (none). */
const baseOf = (server?: string) => server ?? homeUrl();
export const accountOf = (server?: string): Account | null =>
	server ? (remotes.find((r) => r.url === server)?.account ?? null) : account;
/** A workspace on the desktop app's own server: on this device only, no members, no invites. */
export const isLocal = (s: Space) => !!desktop && !s.server;

/** Whether `url` (an origin) is the app's own server, however its address was written. */
export const isHome = (url: string) => url === new URL(homeUrl()).origin;

/** How a server is named to the user: its host. */
export const serverName = (server?: string) => new URL(baseOf(server)).host;
/** Where a workspace lies, as told to the user: its server's host, or this device. */
export const placeOf = (s: Space, t: T) => (isLocal(s) ? t("server.local") : serverName(s.server));

// ---------- replicas ----------

/** The copy of workspace `id` on this device. */
export const replica = (id: string): Replica => openReplica(id, () => link(spaceById(id)!));

function link(s: Space): SpaceLink {
	// the token as it is now: a new sign-in (also to confirm it is them) reaches replicas already open
	const acc = accountOf(s.server)!;
	return {
		base: `${baseOf(s.server)}/w/${s.id}`,
		get token() {
			return accountOf(s.server)?.token ?? acc.token;
		},
		person: { id: acc.user.id, name: firstName(acc.user) },
		storage: storageNames(s.id),
	};
}

function activate(id: string) {
	if (!spaceById(id)) return;
	const { repo, files } = replica(id);
	setRepo(repo);
	setFiles(files);
	if (active !== id) {
		active = id;
		save();
	}
}

// ---------- calls of a server's API (the plain ones: api.ts) ----------

export class ApiError extends Error {
	constructor(
		message: string,
		public status: number,
	) {
		super(message);
	}
}

/** A call of a server's API (the app's own without `server`); `token: null` calls without one. */
export async function call<R>(
	path: string,
	o: { body?: unknown; method?: string; server?: string; token?: string | null } = {},
): Promise<R> {
	const token = o.token === undefined ? accountOf(o.server)?.token : o.token;
	const res = await fetch(baseOf(o.server) + path, {
		method: o.method ?? (o.body === undefined ? "GET" : "POST"),
		headers: {
			...(o.body !== undefined ? { "content-type": "application/json" } : {}),
			...(token ? { authorization: `Bearer ${token}` } : {}),
		},
		body: o.body === undefined ? undefined : JSON.stringify(o.body),
	});
	const data: unknown = await res.json().catch(() => ({}));
	if (!res.ok)
		throw new ApiError((data as Partial<ErrorBody> | null)?.error ?? res.statusText, res.status);
	return data as R;
}

/** Reads from what the server keeps of workspace `id` (its activity, its versions). */
export const spaceCall = <R>(id: string, path: string) =>
	call<R>(`/w/${id}${path}`, { server: spaceById(id)?.server });

/** Manages workspace `s`: its name, members, invites, MCP token. */
export const manageSpace = <R>(s: Space, path = "", o: { body?: unknown; method?: string } = {}) =>
	call<R>(`/api/workspaces/${s.id}${path}`, { ...o, server: s.server });

// ---------- which workspaces there are ----------

/** The form servers give workspace ids (apps/server). */
const SPACE_ID = /^[\w-]{1,40}$/;

/**
 * Asks one server for its account's workspaces and returns the ones gone there; marks the account
 * `lost` when the server rejects its token.
 */
async function refreshServer(server?: string): Promise<Space[]> {
	const acc = accountOf(server);
	if (!acc) return [];
	let me: AccountInfo;
	try {
		me = await call<AccountInfo>("/api/account", { server });
	} catch (e) {
		if (!(e instanceof ApiError && e.status === 401)) return []; // offline: keep what is known
		// the desktop app's own server: the app signs in again by itself
		if (server || !desktop) {
			acc.lost = true;
			return [];
		}
		Object.assign(acc, await desktop.renewLocal());
		me = await call<AccountInfo>("/api/account");
	}
	Object.assign(acc, { user: me.user, password: me.password, lost: false });
	const mine = spacesOn(server);
	const known = new Map(mine.map((s) => [s.id, s]));
	// A workspace's id names its storage on this device and goes into links: only ids as servers
	// make them, and from a further server none another server holds (it would take over that copy).
	// The app's own server always keeps its own.
	const listed = me.workspaces.filter(
		(w) =>
			SPACE_ID.test(w.id) && (!server || !spaces.some((s) => s.id === w.id && s.server !== server)),
	);
	const fresh: Space[] = listed.map((w) => ({
		...known.get(w.id),
		...w,
		...(server ? { server } : {}),
	}));
	spaces = withFresh(spaces, fresh, server);
	// gone on the server (deleted, or this account removed): the copy here goes too, unless another
	// server's workspace has that id
	return mine.filter((s) => !spaces.some((o) => o.id === s.id));
}

/** Asks every server for its account's workspaces. */
export async function refresh() {
	const gone = (
		await Promise.all(
			[undefined, ...remotes.map((r) => r.url)].map((srv) => refreshServer(srv).catch(() => [])),
		)
	).flat();
	if (!activeSpace() && spaces[0]) activate(spaces[0].id);
	save();
	// last: deleting makes open replicas reload the page
	for (const s of gone) await deleteReplica(s.id);
}

// ---------- signing in and out ----------

/**
 * A different account signed in before is forgotten first, if that may be; the same one signing in
 * again (to confirm it is them, or as its session ended) keeps its workspaces and ends the old session.
 */
async function keep(token: string) {
	const me = await call<AccountInfo>("/api/account", { token });
	const other = !!account && account.user.id !== me.user.id;
	if (other) {
		if (!(await mayForget())) return void (await endSession(undefined, token));
		await forgetAll();
	} else if (account && account.token !== token && !account.lost) await endSession();
	account = { token, user: me.user };
	await refresh();
	if (other) location.reload(); // the page still holds the workspaces of the one before
}

/** Ends the account's session on its server (or the one of `token`); offline it ends there on its own, later. */
const endSession = (server?: string, token?: string) =>
	call<Ok>("/api/account/signout", { body: {}, server, token }).catch(() => undefined);

/**
 * Whether the copies that go with the account on `server` may leave this device (without a server:
 * all). Asks when they hold what their servers do not have yet.
 */
async function mayForget(server?: string): Promise<boolean> {
	const counts = await Promise.all((server ? spacesOn(server) : spaces).map((s) => onlyHere(s.id)));
	const { confirmLoss } = await import("./ui/feedback");
	return confirmLoss(
		counts.reduce((sum, n) => sum + n, 0),
		tr("sync.unsynced.discard"),
	);
}

/** For a new account: the invite it came with and its language. */
interface SignupContext {
	invite?: string;
	lang: string;
}

/** The server reads this cookie when a code or OAuth sign-in creates the user. */
function rememberSignup({ invite, lang }: SignupContext) {
	// biome-ignore lint/suspicious/noDocumentCookie: the Cookie Store API needs a secure context, which a self-hosted server on plain http lacks
	document.cookie = `orbis_signup=${encodeURIComponent(JSON.stringify({ invite, lang }))}; path=/api/auth; max-age=1800; samesite=lax`;
}

/** Sign in with a password (on `server`: a further one; `invite`: join it there too). */
export async function signIn(email: string, password: string, server?: string, invite?: string) {
	const res = await call<SignedIn>("/api/auth/sign-in/email", {
		body: { email, password },
		server,
		token: null,
	});
	await (server ? adopt(server, res, invite) : keep(res.token));
}

/**
 * On `server`: a further one. Where email codes are on, the address is verified first: without
 * `code` a code is sent and the result is "verify"; then call again with the code.
 */
export async function signUp(
	b: SignupContext & { name: string; email: string; password: string; code?: string },
	server?: string,
): Promise<"verify" | undefined> {
	const res = await call<SignedIn | VerifyFirst>("/api/account/signup", {
		body: b,
		server,
		token: null,
	});
	if ("verify" in res) {
		await sendCode(b.email, { invite: b.invite, lang: b.lang }, server);
		return "verify";
	}
	await (server ? adopt(server, res) : keep(res.token));
}

/** An address without an account gets a code too where sign-up is open. */
export async function sendCode(email: string, ctx: SignupContext, server?: string) {
	// a cookie for the app's own server only: a further one never sees it
	if (!server) rememberSignup(ctx);
	await call<Ok>("/api/auth/email-otp/send-verification-otp", {
		body: { email, type: "sign-in" },
		server,
		token: null,
	});
}

/** A new address becomes an account named `name`. */
export async function signInWithCode(
	email: string,
	otp: string,
	name: string | undefined,
	ctx: SignupContext,
	server?: string,
) {
	if (!server) rememberSignup(ctx);
	const res = await call<SignedIn>("/api/auth/sign-in/email-otp", {
		body: { email, otp: otp.trim(), ...(name?.trim() ? { name: name.trim() } : {}) },
		server,
		token: null,
	});
	await (server ? adopt(server, res, ctx.invite) : keep(res.token));
}

/**
 * Connects a further server with an account signed in there: its workspaces show here too. An
 * invite (from a pasted link) is joined.
 */
async function adopt(url: string, res: SignedIn, invite?: string) {
	if (isHome(url)) throw new ApiError("this is the app's own server", 400);
	const known = accountOf(url);
	// another account of the same server: the workspaces of the one before leave this device (and the page starts anew below)
	const switched = !!known && known.user.id !== res.user.id;
	if (switched) {
		if (!(await mayForget(url))) return void (await endSession(url, res.token));
		await forgetServer(url);
	}
	const remote: Remote = { url, account: { token: res.token, user: res.user } };
	if (accountOf(url)) remotes = remotes.map((r) => (r.url === url ? remote : r));
	else remotes = [...remotes, remote];
	save();
	if (invite)
		await call(`/api/invites/${invite}`, { server: url, body: {} }).catch(() => {
			// an invite that no longer counts: signed in all the same
		});
	await refresh();
	if (switched) {
		location.replace("#/");
		location.reload();
	}
}

export async function signInWithPasskey() {
	const optionsJSON = await call<Parameters<typeof startAuthentication>[0]["optionsJSON"]>(
		"/api/auth/passkey/generate-authenticate-options",
	);
	const response = await startAuthentication({ optionsJSON });
	const res = await call<{ session: { token: string } }>(
		"/api/auth/passkey/verify-authentication",
		{ body: { response } },
	);
	await keep(res.session.token);
}

/**
 * A new account with a passkey instead of a password, where email codes are off. Closing the
 * browser's passkey dialog leaves nothing behind on the server.
 */
export async function signUpWithPasskey(b: SignupContext & { name: string; email: string }) {
	const signup = <R>(passkey: SignupRequest["passkey"]) =>
		call<R>("/api/account/signup", { body: { ...b, passkey }, token: null });
	const { options, challenge } = await signup<PasskeySignup>(true);
	const response = await startRegistration({
		optionsJSON: options as Parameters<typeof startRegistration>[0]["optionsJSON"],
	});
	const res = await signup<SignedIn>({ challenge, response, name: deviceLabel() });
	await keep(res.token);
}

const OAUTH_RETURN = "orbis.oauthReturn";

/** Leaves the page; the provider returns to "/?signin=oauth", where finishOAuth takes over. */
export async function signInWithOAuth(provider: string, ctx: SignupContext) {
	rememberSignup(ctx);
	sessionStorage.setItem(OAUTH_RETURN, location.hash);
	const urls = { callbackURL: "/?signin=oauth", errorCallbackURL: "/?signin=failed" };
	const res = await call<{ url: string }>("/api/auth/sign-in/social", {
		body: { provider, ...urls },
	});
	location.href = res.url;
}

/**
 * Why the last OAuth sign-in failed. "closed": no account and sign-up is closed; "notLinked": an
 * account has the address but hasn't linked this provider.
 */
export let oauthFailed: "closed" | "notLinked" | "failed" | undefined;
/** "taken": that provider account belongs to another account here. */
export let linkFailed: "taken" | "failed" | undefined;

/** The session the provider left in a cookie becomes this app's token. */
async function finishOAuth() {
	const params = new URLSearchParams(location.search);
	const how = params.get("signin");
	if (!how) return;
	const back = sessionStorage.getItem(OAUTH_RETURN) ?? location.hash;
	sessionStorage.removeItem(OAUTH_RETURN);
	history.replaceState(history.state, "", location.pathname + back);
	// biome-ignore lint/suspicious/noDocumentCookie: the Cookie Store API needs a secure context, which a self-hosted server on plain http lacks
	document.cookie = "orbis_signup=; path=/api/auth; max-age=0";
	if (how === "linked") return;
	const error = params.get("error") ?? "";
	if (how === "linkFailed") {
		linkFailed = error === "account_already_linked_to_different_user" ? "taken" : "failed";
		return;
	}
	if (how !== "oauth") {
		oauthFailed = oauthFailure(error);
		return;
	}
	const failed = () => {
		oauthFailed = "failed";
		save();
	};
	try {
		const res = await call<SignedIn>("/api/account/claim", { body: {} });
		// in place of another account: that may ask, which takes the app, and the app waits for this
		if (account && account.user.id !== res.user.id) void keep(res.token).catch(failed);
		else await keep(res.token);
	} catch {
		failed();
	}
}

function oauthFailure(error: string): NonNullable<typeof oauthFailed> {
	if (/^(signup_closed|invite_invalid)$/.test(error)) return "closed";
	if (error === "account_not_linked") return "notLinked";
	return "failed";
}

export async function linkOAuth(provider: string) {
	// the settings are a dialog: "#/settings/account" opens them again where the link shows
	sessionStorage.setItem(OAUTH_RETURN, "#/settings/account");
	const res = await call<{ url: string }>("/api/auth/link-social", {
		body: { provider, callbackURL: "/?signin=linked", errorCallbackURL: "/?signin=linkFailed" },
	});
	location.href = res.url;
}

/**
 * Signs out, of `server` (a further one) or of the app's own: the workspaces leave this device, with
 * their local copies, offline too. Asks first when that would lose changes.
 */
export async function signOut(server?: string) {
	if (!(await mayForget(server))) return;
	await endSession(server);
	await forgetAccount(server);
	restart();
}

/**
 * Proof is the password, or without one a recent sign-in (403: confirm first). False: called off, as
 * it would lose changes.
 */
export async function deleteAccount(password?: string, server?: string): Promise<boolean> {
	if (!(await mayForget(server))) return false;
	await call<Ok>("/api/account", {
		body: password === undefined ? {} : { password },
		method: "DELETE",
		server,
	});
	await forgetAccount(server);
	restart();
	return true;
}

/** Back to the start page, loaded afresh. */
function restart() {
	navigate("/", { replace: true });
	location.reload();
}

const forgetAccount = (server?: string) => (server ? forgetServer(server) : forgetAll());

async function forgetServer(url: string) {
	const previous = spacesOn(url);
	remotes = remotes.filter((r) => r.url !== url);
	spaces = spaces.filter((s) => s.server !== url);
	if (active && !spaces.some((s) => s.id === active)) active = spaces[0]?.id ?? null;
	save();
	// the open copies step aside without reloading the page (browser.ts) until all are gone
	localStorage.setItem(KEYS.leaving, url);
	try {
		for (const s of previous) await deleteReplica(s.id);
	} finally {
		localStorage.removeItem(KEYS.leaving);
	}
}

async function forgetAll() {
	const previous = spaces;
	account = null;
	remotes = [];
	spaces = [];
	active = null;
	shown = null;
	// Persist the signed-out state before IndexedDB deletion can reload another open replica.
	save();
	for (const s of previous) await deleteReplica(s.id);
}

// ---------- workspaces ----------

/** Creates it with what `start` says, then opens it. */
export async function createSpace(name: string, start: SpaceStart, server?: string) {
	const w = await call<WorkspaceInfo>("/api/workspaces", { body: { name }, server });
	setUpAsNew(w.id, start);
	if (shown) shown = [...shown, w.id];
	await refresh();
	navigate("/", { space: w.id });
}

/**
 * Put workspace `id` before (or after) `to`, whichever servers they lie on. Shown at once. Each
 * server keeps the order of its own workspaces for every device; how those of several servers mix is
 * this device's, like the servers connected here. Server offline or refusing: back to the order
 * before, and the error.
 */
export async function moveSpace(id: string, to: string, before: boolean) {
	const from = spaces.findIndex((s) => s.id === id);
	const at = spaces.findIndex((s) => s.id === to);
	if (from < 0 || at < 0 || id === to) return;
	const server = spaces[from]!.server;
	const orderThere = () => spacesOn(server).map((s) => s.id);
	const previous = spaces;
	const previousThere = orderThere();
	spaces = moveInArray(spaces, from, at + (before ? 0 : 1));
	save();
	// only moved past other servers' workspaces: nothing its server needs to know
	if (orderThere().join() === previousThere.join()) return;
	try {
		await call<Ok>("/api/account/workspaces", {
			body: { order: orderThere() },
			method: "PUT",
			server,
		});
	} catch (e) {
		spaces = previous;
		save();
		throw e;
	}
}

export async function renameSpace(s: Space, name: string) {
	await manageSpace<Ok>(s, "", { body: { name }, method: "PATCH" });
	await refresh();
}

export async function leaveSpace(s: Space) {
	const me = accountOf(s.server)!.user.id;
	await manageSpace<Ok>(s, `/members/${me}`, { method: "DELETE" });
	await forgetSpace(s);
}

/** Owners only; deletes it for every member. */
export async function deleteSpace(s: Space) {
	await manageSpace<Ok>(s, "", { method: "DELETE" });
	await forgetSpace(s);
}

/** If it was the open one, the first remaining workspace opens instead. */
async function forgetSpace(s: Space) {
	spaces = spaces.filter((other) => other.id !== s.id);
	if (active === s.id) active = spaces[0]?.id ?? null;
	// off the list first: deleting the copy makes an open replica reload the page
	save();
	await deleteReplica(s.id);
	restart();
}

export async function joinInvite(code: string) {
	const w = await call<WorkspaceInfo>(`/api/invites/${code}`, { body: {} });
	await refresh();
	activate(w.id);
}

// ---------- the start ----------

/**
 * A workspace page without "#/w/<id>" (a link inside the app) gets the open workspace's id, so going
 * back later returns to it. Global pages (inbox, search, settings) stay without one.
 */
function followHash() {
	const { space: named, rest } = parseHash();
	if (named) {
		if (named !== active) activate(named);
		return;
	}
	const parts = (rest.split("?")[0] ?? "").split("/").filter(Boolean);
	if (active && !globalPage(parts))
		history.replaceState(history.state, "", spaceHref(active, rest));
}
addEventListener("hashchange", followHash);

await finishOAuth();

// only the active workspace opens now (one hidden in the selector gives way); the others open when first shown
const first = shownSpaces().find((s) => s.id === active) ?? shownSpaces()[0];
if (first) activate(first.id);
followHash();
