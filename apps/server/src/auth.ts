// How Better Auth is set up: the ways to sign in, and what our accounts do when it creates or
// changes a user.
import { passkey } from "@better-auth/passkey";
import { betterAuth } from "better-auth";
import { bearer, emailOTP, genericOAuth } from "better-auth/plugins";
import type { Accounts } from "./accounts";

/** How long after signing in a passkey may be added or the account deleted without a password. */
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

export const signupHeaders = (c: SignupContext) =>
	new Headers({ cookie: `${SIGNUP_COOKIE}=${encodeURIComponent(JSON.stringify(c))}` });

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
		// apps stay signed in like a mail app; any use within a day extends it. freshAge keeps a stolen
		// token from adding a passkey.
		session: { expiresIn: 60 * 60 * 24 * 365, updateAge: 60 * 60 * 24, freshAge: FRESH_SECONDS },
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
					after: async (user) => accounts.userChanged(user.id),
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
