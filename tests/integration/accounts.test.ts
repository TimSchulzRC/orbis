// The accounts database in process, without a server: passwords, codes by email, accounts made by a
// passkey, the sign-up rules for every way in, the OAuth cookie traded for a token, deleting an account.
import { afterAll, expect, spyOn, test } from "bun:test";
import type { SignupPolicy } from "@orbis/core/api";
import { Accounts } from "@orbis/server/accounts";
import { SIGNUP_COOKIE } from "@orbis/server/auth";
import { removeTempDirs, tempDir } from "../support/helpers";
import { authenticate, register, type SoftPasskey } from "../support/webauthn";

afterAll(removeTempDirs);

const BASE = "http://localhost:8480";
const password = "secret12345";
// Better Auth limits requests per address (in memory, across instances): every test its own
let address = 0;

interface Context {
	invite?: string;
	lang?: string;
}
const cookieOf = (ctx: Context) => `${SIGNUP_COOKIE}=${encodeURIComponent(JSON.stringify(ctx))}`;

async function setUp(policy: SignupPolicy = "open", passwords = true) {
	const codes: { to: string; code: string; lang?: string }[] = [];
	const revoked: string[] = [];
	const accounts = new Accounts(tempDir("orbis-accounts-"), {
		secret: "a-test-secret-longer-than-thirty-two-characters",
		baseURL: BASE,
		policy,
		login: {
			password: passwords,
			oauth: [],
			sendCode: async (to, code, lang) => void codes.push({ to, code, lang }),
		},
		onRevoke: (user) => void revoked.push(user),
	});
	await accounts.init();
	const ip = `10.0.0.${++address}`;
	/** A request of the app's page to Better Auth, as the server passes it on. */
	const call = (path: string, body: unknown, ctx?: Context) =>
		accounts.auth.handler(
			new Request(`${BASE}/api/auth${path}`, {
				method: "POST",
				headers: {
					"content-type": "application/json",
					"x-forwarded-for": ip,
					origin: BASE,
					...(ctx ? { cookie: cookieOf(ctx) } : {}),
				},
				body: JSON.stringify(body),
			}),
		);
	const sendCode = (email: string, ctx?: Context) =>
		call("/email-otp/send-verification-otp", { email, type: "sign-in" }, ctx);
	/** Ask for a code and sign in with it; undefined if none was sent. */
	async function withCode(email: string, ctx?: Context, name?: string) {
		const before = codes.length;
		expect((await sendCode(email, ctx)).status).toBe(200);
		const sent = codes.slice(before).find((c) => c.to === email);
		if (!sent) return;
		const res = await call("/sign-in/email-otp", { email, otp: sent.code, name }, ctx);
		expect(res.status).toBe(200);
		const { token, user } = (await res.json()) as {
			token: string;
			user: { id: string; name: string };
		};
		return { token, user, cookies: res.headers.getSetCookie() };
	}
	const signUp = (email: string, invite?: string) =>
		accounts.signUp({ email, name: "Me", password, invite });
	const signIn = (email: string, password: string) =>
		accounts.auth.api.signInEmail({ body: { email, password } });
	return { accounts, codes, revoked, call, sendCode, withCode, signUp, signIn };
}

test("a co-owner can delete their account, including admin and credential records", async () => {
	const { accounts, signUp } = await setUp();
	const first = (await signUp("first@example.org")).user.id;
	const workspace = accounts.createWorkspace(first, "Personal").id;
	const second = (await signUp("second@example.org", accounts.createInvite(workspace, first))).user
		.id;
	accounts.db.query("UPDATE members SET role = 'owner' WHERE user = ?").run(second);
	expect(accounts.isAdmin(first)).toBe(true);
	await accounts.deleteAccount(first, password);
	expect(accounts.isAdmin(first)).toBe(false);
	expect(accounts.userCount()).toBe(1);
	expect(accounts.members(workspace).map((m) => m.id)).toEqual([second]);
	expect(accounts.exists(workspace)).toBe(true);
	for (const table of ["session", "account"])
		expect(accounts.db.query(`SELECT 1 FROM "${table}" WHERE userId = ?`).get(first)).toBeNull();
});

test("changing the password needs the current one and ends every other session", async () => {
	const { accounts, signUp, signIn } = await setUp();
	const { user, token } = await signUp("me@example.org");
	const other = await signIn("me@example.org", password);
	const change = (from: string, to: string) => accounts.changePassword(user.id, token, from, to);
	await expect(change("wrong12345", "new-secret")).rejects.toThrow("invalid password");
	await expect(change(password, "short")).rejects.toThrow("password too short");
	expect(await accounts.userOf(other.token)).not.toBeNull();
	await change(password, "new-secret");
	expect((await accounts.userOf(token))?.id).toBe(user.id);
	expect(await accounts.userOf(other.token)).toBeNull();
	await expect(signIn("me@example.org", password)).rejects.toThrow();
	expect((await signIn("me@example.org", "new-secret")).user.id).toBe(user.id);
});

test("a new or joined workspace comes first; each account keeps its own order", async () => {
	const { accounts, signUp } = await setUp();
	const me = (await signUp("me@example.org")).user.id;
	const other = (await signUp("other@example.org")).user.id;
	const names = (user: string) => accounts.workspacesOf(user).map((w) => w.name);
	const a = accounts.createWorkspace(me, "A");
	const b = accounts.createWorkspace(me, "B");
	const c = accounts.createWorkspace(me, "C");
	expect(names(me)).toEqual(["C", "B", "A"]);
	accounts.reorder(me, [a.id, c.id, b.id]);
	expect(names(me)).toEqual(["A", "C", "B"]);
	// made by someone else and joined later: on top
	const theirs = accounts.createWorkspace(other, "Theirs");
	accounts.join(accounts.createInvite(theirs.id, other), me);
	expect(names(me)).toEqual(["Theirs", "A", "C", "B"]);
	// a list that misses one (joined since) keeps that one on top; unknown ids are ignored
	accounts.reorder(me, [b.id, a.id, "nope", c.id]);
	expect(names(me)).toEqual(["Theirs", "B", "A", "C"]);
	expect(names(other)).toEqual(["Theirs"]);
});

test("the first account signs up with a code (the email in its language) and becomes admin, without a workspace until it creates one", async () => {
	const { accounts, withCode, codes } = await setUp("off");
	const { token, user } = (await withCode("me@example.org", { lang: "en" }, "Me"))!;
	expect(user.name).toBe("Me");
	expect(codes[0]!.lang).toBe("en");
	expect((await accounts.session(token))?.user.id).toBe(user.id);
	expect(accounts.isAdmin(user.id)).toBe(true);
	expect(accounts.workspacesOf(user.id)).toEqual([]);
	expect(await accounts.hasPassword(user.id)).toBe(false);
	// and signs in again with a new code: the same account
	expect((await withCode("me@example.org"))!.user.id).toBe(user.id);
	expect(accounts.userCount()).toBe(1);
});

test("a wrong code does not sign in", async () => {
	const { accounts, call, codes, sendCode } = await setUp();
	await sendCode("me@example.org");
	const otp = codes[0]!.code === "000000" ? "111111" : "000000";
	expect((await call("/sign-in/email-otp", { email: "me@example.org", otp })).status).toBe(400);
	expect(accounts.userCount()).toBe(0);
});

test("sign-up by code follows the policy: no code for a stranger, the invite joins its workspace", async () => {
	const { accounts, withCode } = await setUp("invite");
	const owner = (await withCode("owner@example.org"))!.user.id;
	const space = accounts.createWorkspace(owner, "Personal").id;
	// without an invite no code is sent to an address without an account
	expect(await withCode("stranger@example.org")).toBeUndefined();
	expect(accounts.userCount()).toBe(1);
	const invite = accounts.createInvite(space, owner);
	const guest = (await withCode("guest@example.org", { invite }))!.user.id;
	expect(accounts.workspacesOf(guest).map((w) => w.id)).toEqual([space]);
	expect(accounts.isAdmin(guest)).toBe(false);
});

test("a user Better Auth would create without the right is refused (OAuth, codes alike)", async () => {
	const { accounts, withCode } = await setUp("off");
	await withCode("owner@example.org");
	const allow = (headers?: HeadersInit) => () =>
		accounts.allowNewUser("guest@example.org", new Headers(headers));
	expect(allow()).toThrow("signup closed");
	expect(allow({ cookie: cookieOf({ invite: "nope" }) })).toThrow("invite invalid");
});

test("an existing password account signs in by code too", async () => {
	const { signUp, withCode } = await setUp();
	const { user } = await signUp("pw@example.org");
	expect((await withCode("pw@example.org"))!.user.id).toBe(user.id);
});

test("with passwords off there is no password sign-up", async () => {
	const { signUp, call } = await setUp("open", false);
	await expect(signUp("pw@example.org")).rejects.toThrow("passwords off");
	expect(
		(await call("/sign-in/email", { email: "pw@example.org", password })).status,
	).toBeGreaterThanOrEqual(400);
});

test("an account without a password is deleted after a recent sign-in only", async () => {
	const { accounts, withCode } = await setUp();
	const { token, user } = (await withCode("me@example.org"))!;
	const { created } = (await accounts.session(token))!;
	await expect(accounts.deleteAccount(user.id, undefined, created - 11 * 60_000)).rejects.toThrow(
		"sign in again",
	);
	await expect(accounts.deleteAccount(user.id, password, created)).rejects.toThrow(
		"invalid password",
	);
	await accounts.deleteAccount(user.id, undefined, created);
	expect(accounts.userCount()).toBe(0);
});

test("the session an OAuth callback leaves in a cookie is traded for its token", async () => {
	const { accounts, withCode } = await setUp();
	const { token, cookies } = (await withCode("me@example.org"))!;
	const cookie = cookies.map((c) => c.split(";")[0]).join("; ");
	expect(cookie).toContain("session_token");
	expect((await accounts.claim(new Headers({ cookie })))?.token).toBe(token);
	expect(await accounts.claim(new Headers())).toBeNull();
});

test("a code proving an unproven address drops the passkeys, agent tokens, invite links and connections someone else may have made; a proven account keeps its own", async () => {
	const { accounts, revoked, signUp, withCode } = await setUp();
	// someone signs up with the victim's address and a password, and adds a passkey
	const id = (await signUp("victim@example.org")).user.id;
	const rows = (sql: string) => accounts.db.query(sql).all(id);
	const addPasskey = (key: string) =>
		accounts.db
			.query(
				"INSERT INTO passkey (id, publicKey, userId, credentialID, counter, deviceType, backedUp, createdAt) VALUES (?, 'k', ?, ?, 0, 'singleDevice', 0, ?)",
			)
			.run(key, id, key, new Date().toISOString());
	addPasskey("eve-key");
	const space = accounts.createWorkspace(id, "Personal").id;
	accounts.mcpToken(space, id);
	accounts.createInvite(space, id);
	// the owner of the mailbox signs in by code: the account is theirs now, without Eve's ways in
	expect((await withCode("victim@example.org"))!.user.id).toBe(id);
	expect(rows("SELECT id FROM passkey WHERE userId = ?")).toEqual([]);
	expect(await accounts.hasPassword(id)).toBe(false);
	expect(rows("SELECT 1 FROM tokens WHERE user = ?")).toEqual([]);
	expect(rows('SELECT 1 FROM invites WHERE "by" = ?')).toEqual([]);
	expect(revoked).toEqual([id]);
	// their own passkey stays through the next code
	addPasskey("own-key");
	await withCode("victim@example.org");
	expect(rows("SELECT id FROM passkey WHERE userId = ?")).toEqual([{ id: "own-key" }]);
});

test("where codes are on, an account with a password proves its address before it exists", async () => {
	const { accounts, call, codes, sendCode } = await setUp();
	const me = { name: "Me", email: "me@example.org", password };
	// the details first: nothing is made yet, the page has a code sent
	expect(await accounts.signUpWithCode(me)).toEqual({ verify: true });
	expect(accounts.userCount()).toBe(0);
	expect((await sendCode(me.email)).status).toBe(200);
	await expect(accounts.signUpWithCode({ ...me, code: "000000" })).rejects.toThrow("invalid code");
	const signed = await accounts.signUpWithCode({ ...me, code: codes.at(-1)!.code });
	if (!("token" in signed)) throw new Error("no token");
	expect((await accounts.session(signed.token))?.user.email).toBe(me.email);
	expect(await accounts.hasPassword(signed.user.id)).toBe(true);
	expect(
		accounts.db.query('SELECT emailVerified FROM "user" WHERE id = ?').get(signed.user.id),
	).toEqual({ emailVerified: 1 });
	expect((await call("/sign-in/email", { email: me.email, password })).status).toBe(200);
	// the address is taken now; too short a password is said before any code
	await expect(accounts.signUpWithCode(me)).rejects.toThrow("exists");
	await expect(
		accounts.signUpWithCode({ ...me, email: "other@example.org", password: "short" }),
	).rejects.toThrow("password too short");
});

/** A server that signs people in by passkey, without codes. */
async function setUpPasskeys(policy: SignupPolicy) {
	const accounts = new Accounts(tempDir("orbis-accounts-"), {
		secret: "a-test-secret-longer-than-thirty-two-characters",
		baseURL: BASE,
		policy,
		login: { password: true, oauth: [], passkey: { rpID: "localhost", origin: BASE } },
	});
	await accounts.init();
	/** Fills in the form and makes the passkey; `finish` sends it. */
	async function start(email: string, invite?: string) {
		const { options, challenge } = await accounts.startPasskeySignup({ name: "", email, invite });
		const [response, key] = register(options, BASE);
		const passkey = { challenge, response };
		return { key, passkey, finish: () => accounts.finishPasskeySignup({ email, invite, passkey }) };
	}
	const signUp = async (email: string, invite?: string) => (await start(email, invite)).finish();
	async function signIn(key: SoftPasskey) {
		const { headers, response } = await accounts.auth.api.generatePasskeyAuthenticationOptions({
			headers: new Headers(),
			returnHeaders: true,
		});
		const cookie = headers.getSetCookie()[0]!.split(";")[0]!;
		return accounts.auth.api.verifyPasskeyAuthentication({
			body: { response: authenticate(response, BASE, key) },
			headers: new Headers({ cookie }),
		});
	}
	return { accounts, start, signUp, signIn };
}

test("a passkey creates the account, once and only when it is there, and signs it in again", async () => {
	const { accounts, start, signIn } = await setUpPasskeys("off");
	await expect(start("me@nowhere")).rejects.toThrow("invalid email");
	const { key, finish } = await start(" Me@Example.org");
	expect(accounts.userCount()).toBe(0);
	const { token, user } = await finish();
	expect(user).toMatchObject({ email: "me@example.org", name: "me" });
	expect((await accounts.session(token))?.user.id).toBe(user.id);
	expect(accounts.isAdmin(user.id)).toBe(true);
	expect((await signIn(key)).user.id).toBe(user.id);
	// also where the account is gone again, the passkey sent once more makes no new one
	await accounts.deleteAccount(user.id, undefined, Date.now());
	await expect(finish()).rejects.toThrow("Challenge not found");
	expect(accounts.userCount()).toBe(0);
});

test("signing up by passkey follows the rules when it starts and when the passkey is there", async () => {
	const { accounts, start, signUp } = await setUpPasskeys("invite");
	// two at once: only one is the first account
	const both = [await start("owner@example.org"), await start("other@example.org")];
	const made = await Promise.allSettled(both.map((s) => s.finish()));
	expect(made.map((m) => m.status).sort()).toEqual(["fulfilled", "rejected"]);
	expect(accounts.userCount()).toBe(1);
	const { id: owner, email } = accounts.db.query('SELECT id, email FROM "user"').get() as {
		id: string;
		email: string;
	};
	expect(accounts.isAdmin(owner)).toBe(true);
	const space = accounts.createWorkspace(owner, "Personal").id;
	const invite = accounts.createInvite(space, owner);
	await expect(start("guest@example.org")).rejects.toThrow("signup closed");
	await expect(start(email, invite)).rejects.toThrow("exists");
	// a passkey the server cannot check leaves no account, and the link still works
	const broken = await start("guest@example.org", invite);
	Object.assign(broken.passkey.response as object, { response: {} });
	await expect(broken.finish()).rejects.toThrow();
	expect(accounts.userCount()).toBe(1);
	const late = await start("late@example.org", invite);
	const guest = await signUp("guest@example.org", invite);
	expect(accounts.workspacesOf(guest.user.id).map((w) => w.id)).toEqual([space]);
	// the link is used up, and so is the address, between the form and the passkey
	await expect(late.finish()).rejects.toThrow("invite invalid");
	const [first, second] = [
		accounts.createInvite(space, owner),
		accounts.createInvite(space, owner),
	];
	const taken = await start("late@example.org", first);
	await signUp("late@example.org", second);
	await expect(taken.finish()).rejects.toThrow("exists");
	expect(accounts.userCount()).toBe(3);
});

test("a certificate sent along with a passkey is ignored: the server loads nothing for it", async () => {
	const { accounts } = await setUpPasskeys("open");
	// made with openssl, its revocation list at http://127.0.0.1:9/crl
	const certificate = Buffer.from(
		"MIIBmDCCAT6gAwIBAgIUOMN8PsWnFUBdwmMRGvNTWeoGz1swCgYIKoZIzj0EAwIwDDEKMAgGA1UEAwwBdDAgFw0yNjEyMjgwMDQ3MTdaGA8yMTI2MTIwNDAwNDcxN1owDDEKMAgGA1UEAwwBdDBZMBMGByqGSM49AgEGCCqGSM49AwEHA0IABGt5uYsqZsHVj4tXNL5YyUmJAJoaVRsQMwL6PYfU4AZTcbmguFm58a0JBiYsBmEy2Dtxcb7q8VjUUC+tV8fNjyOjfDB6MB0GA1UdDgQWBBR0eRKcnTJzM9VHpwzYI2sZ70kv/zAfBgNVHSMEGDAWgBR0eRKcnTJzM9VHpwzYI2sZ70kv/zAPBgNVHRMBAf8EBTADAQH/MCcGA1UdHwQgMB4wHKAaoBiGFmh0dHA6Ly8xMjcuMC4wLjE6OS9jcmwwCgYIKoZIzj0EAwIDSAAwRQIhAOaBCMgQumYJc/zYfGyspOsZApMcabssqtjCipKFxwiEAiAUMk2uGhuZpCwboRPhRKj8Ki+yunV+A0OsAyu01RsWqA==",
		"base64",
	);
	const email = "me@example.org";
	const { options, challenge } = await accounts.startPasskeySignup({ name: "", email });
	const [response] = register(options, BASE, certificate);
	const load = spyOn(globalThis, "fetch").mockRejectedValue(new Error("not here"));
	await accounts.finishPasskeySignup({ email, passkey: { challenge, response } });
	expect(load).not.toHaveBeenCalled();
	load.mockRestore();
});

test("where codes are on, the address proves itself first: no account by passkey alone", async () => {
	const { accounts } = await setUp();
	accounts.login.passkey = { rpID: "localhost", origin: BASE };
	const me = { name: "Me", email: "me@example.org" };
	await expect(accounts.startPasskeySignup(me)).rejects.toThrow("verify by code");
});
