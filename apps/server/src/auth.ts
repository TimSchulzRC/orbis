// How Better Auth is set up: the ways to sign in, and what our accounts do when it creates or
// changes a user.
import { passkey } from "@better-auth/passkey";
import { newId } from "@orbis/core/model";
import { decodeAttestationObject, isoBase64URL, isoCBOR } from "@simplewebauthn/server/helpers";
import { betterAuth } from "better-auth";
import { APIError, createAuthMiddleware, getSessionFromCtx } from "better-auth/api";
import { bearer, emailOTP, genericOAuth } from "better-auth/plugins";
import type { Accounts } from "./accounts";

/** How long after signing in a passkey or provider may be added or the account deleted without a password. */
export const FRESH_SECONDS = 10 * 60;

/**
 * Set by the page before a code or OAuth signup, where the request is Better Auth's own. A cookie,
 * so it also reaches the OAuth callback.
 */
export const SIGNUP_COOKIE = "orbis_signup";
interface SignupContext {
	invite?: string;
	/** language of the code email */
	lang?: string;
}

export function signupContext(headers: Headers | undefined): SignupContext {
	const raw = headers
		?.get("cookie")
		?.split(";")
		.map((c) => c.trim())
		.find((c) => c.startsWith(`${SIGNUP_COOKIE}=`));
	if (!raw) return {};
	try {
		const parsed = JSON.parse(decodeURIComponent(raw.slice(SIGNUP_COOKIE.length + 1))) as Record<
			string,
			unknown
		>;
		const str = (x: unknown) => (typeof x === "string" && x.length < 200 ? x : undefined);
		return { invite: str(parsed.invite), lang: str(parsed.lang) };
	} catch {
		return {};
	}
}

/** `cookie`: one more, as name=value. */
export const signupHeaders = (c: SignupContext, cookie?: string) =>
	new Headers({
		cookie: [`${SIGNUP_COOKIE}=${encodeURIComponent(JSON.stringify(c))}`, cookie]
			.filter(Boolean)
			.join("; "),
	});

/**
 * A new passkey may come with certificates that vouch for its device. Orbis asks for none, but the
 * library would check them and first load the revocation list from whatever URL they name. So they
 * go before it sees them, as browsers do for a site that asks for none.
 */
function withoutCertificates(attestationObject: string): string {
	// real ones stay well below; reading a huge one would hold up the server for everybody
	if (attestationObject.length > 20_000) throw new Error("too long");
	const sent = decodeAttestationObject(isoBase64URL.toBuffer(attestationObject));
	const authData = sent.get("authData");
	if (!(authData instanceof Uint8Array)) throw new Error("no authenticator data");
	const kept = new Map<string, string | Uint8Array | Map<string, never>>([
		["fmt", "none"],
		["attStmt", new Map<string, never>()],
		["authData", authData],
	]);
	return isoBase64URL.fromBuffer(isoCBOR.encode(kept));
}

const changedPasskey = (body: { response: { response: { attestationObject: string } } }) => {
	try {
		const attestationObject = withoutCertificates(body.response.response.attestationObject);
		return { context: { body: { response: { response: { attestationObject } } } } };
	} catch {
		throw new APIError("BAD_REQUEST", { message: "passkey invalid" });
	}
};

/** Before every route of Better Auth, for requests and for our own calls alike. */
const beforeAuth = createAuthMiddleware((ctx) =>
	Promise.resolve(
		ctx.path === "/passkey/verify-registration" ? changedPasskey(ctx.body) : undefined,
	),
);

/** What a passkey signup keeps with its challenge until the passkey is there. */
export interface NewAccount {
	email: string;
	name: string;
}

export function makeAuth(accounts: Accounts, secret: string, baseURL: string) {
	const login = accounts.login;
	const oidc = login.oauth.find((p) => p.id === "oidc");
	const social = Object.fromEntries(
		login.oauth
			.filter((p) => p.id !== "oidc")
			.map((p) => [p.id, { clientId: p.clientId, clientSecret: p.clientSecret }]),
	);
	return betterAuth({
		database: accounts.db,
		secret,
		baseURL,
		appName: "Orbis",
		emailAndPassword: { enabled: login.password, minPasswordLength: 8 },
		socialProviders: social,
		// Signing in links on its own only to an address the provider vouches for (email_verified).
		// Linking in the settings is the user's own choice, so the address may differ; index.ts wants a
		// fresh sign-in for it.
		account: { accountLinking: { enabled: true, allowDifferentEmails: true } },
		// apps stay signed in like a mail app; any use within a day extends it
		session: { expiresIn: 60 * 60 * 24 * 365, updateAge: 60 * 60 * 24, freshAge: FRESH_SECONDS },
		hooks: { before: beforeAuth },
		// the app's own page calls /api/auth/*; the server checks the origin itself (index.ts)
		trustedOrigins: (req) =>
			[req?.headers.get("origin") ?? undefined].filter((o): o is string => !!o),
		databaseHooks: {
			user: {
				create: {
					before: async (user, ctx) => accounts.allowNewUser(user.email, ctx?.headers),
					after: async (user, ctx) => accounts.setUpNewUser(user.id, user.email, ctx?.headers),
				},
				update: {
					// A code proves the address of a password account nobody had verified. Better Auth drops
					// its password and sessions; here goes everything else whoever signed up with that
					// address may have made to get in.
					before: async (data, ctx) =>
						accounts.clearUnverified(
							data.emailVerified === true,
							(ctx?.body as { email?: unknown } | undefined)?.email,
						),
				},
			},
		},
		plugins: [
			bearer(),
			// always registered so its table exists; index.ts hides the routes when passkeys are off
			passkey({
				rpID: login.passkey?.rpID ?? "localhost",
				rpName: "Orbis",
				origin: login.passkey?.origin ?? null,
				// signing in names no account, so the device has to store the passkey: one it does not
				// store (some security keys) could never sign in
				authenticatorSelection: { residentKey: "required", userVerification: "preferred" },
				registration: {
					// a passkey may also create the account (Accounts.startPasskeySignup). This turns off Better
					// Auth's own check for a recent sign-in, so index.ts asks for one on the routes.
					requireSession: false,
					// without a session. Never for a request: it could name any account
					resolveUser: ({ ctx, context }) => {
						if (ctx.request || !context) throw new APIError("UNAUTHORIZED");
						const { email, name } = JSON.parse(context) as NewAccount;
						return { id: newId(), name: email, displayName: name };
					},
					// Better Auth has checked the passkey, its challenge (works once) and that the session is
					// the one that asked for it. What this throws takes back the new user too.
					afterVerification: async ({ ctx, user, verification }) => {
						const id = verification.registrationInfo?.credential.id ?? "";
						if (accounts.db.query("SELECT 1 FROM passkey WHERE credentialID = ?").get(id))
							throw new APIError("BAD_REQUEST", { message: "passkey known already" });
						// signed in: it goes to that account
						if (await getSessionFromCtx(ctx)) return;
						const { internalAdapter } = ctx.context;
						if (await internalAdapter.findUserByEmail(user.name))
							throw new APIError("CONFLICT", { message: "exists" });
						// the user hooks above check the signup rules again
						const created = await internalAdapter.createUser(
							{ email: user.name, name: user.displayName ?? user.name, emailVerified: false },
							{ method: "passkey" },
						);
						return { userId: created.id };
					},
				},
			}),
			...(login.sendCode
				? [
						emailOTP({
							expiresIn: 10 * 60,
							storeOTP: "hashed",
							sendVerificationOTP: async ({ email, otp, type }, ctx) => {
								if (type !== "sign-in") return;
								// a code for an address without an account only where it may become one
								const known = !!accounts.db
									.query('SELECT 1 FROM "user" WHERE email = ?')
									.get(email.toLowerCase());
								const signup = signupContext(ctx?.headers);
								if (!known && !accounts.canSignUp(signup.invite, email)) return;
								await login.sendCode!(email, otp, signup.lang);
							},
						}),
					]
				: []),
			...(oidc
				? [
						genericOAuth({
							config: [
								{
									providerId: "oidc",
									discoveryUrl: oidc.discoveryUrl!,
									clientId: oidc.clientId,
									clientSecret: oidc.clientSecret,
									scopes: ["openid", "email", "profile"],
									pkce: true,
								},
							],
						}),
					]
				: []),
		],
		// also outside NODE_ENV=production: a hosted server must not let anyone guess passwords
		rateLimit: { enabled: true },
		telemetry: { enabled: false },
	});
}
