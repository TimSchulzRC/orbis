// The plain calls of a server's API: they ask or tell it something and change nothing the app keeps
// about its accounts and workspaces (accounts.ts has those that do).

import type {
	InviteInfo,
	InviteLink,
	InviteRequest,
	LoginMethods,
	McpConnect,
	McpTokenInfo,
	Member,
	Ok,
	PasskeyInfo,
	Role,
	ServerInfo,
} from "@orbis/core/api";
import type { T } from "@orbis/core/i18n";
import { startRegistration } from "@simplewebauthn/browser";
import { useEffect, useState } from "react";
import { ApiError, call, manageSpace, type Space } from "./accounts";

/** What to tell the user when `what` failed. */
export function errorText(
	e: unknown,
	t: T,
	what: "signIn" | "code" | "space" | "deleteAccount" | "password",
): string {
	const status = e instanceof ApiError ? e.status : undefined;
	const message = e instanceof Error ? e.message : String(e);
	if (status === 429) return t("account.tooMany");
	switch (what) {
		case "code":
			if (status === 403) return t("account.closed");
			if (status === 400) return t("account.codeWrong");
			return status ? message : t("account.offline");
		case "signIn":
			if (status === 401) return t("account.wrong");
			if (status === 409 || status === 422) return t("account.exists");
			if (status === 403) return t("account.closed");
			// no answer at all (a further server out of reach)
			return status === undefined ? t("account.offline") : message;
		case "password":
			if (message === "invalid password") return t("account.deletePassword");
			if (message === "password too long") return t("account.passwordLong");
			return status === 400 ? t("account.passwordShort") : t("account.offline");
		case "deleteAccount":
			if (message === "last owner") return t("account.deleteOwner");
			if (message === "invalid password") return t("account.deletePassword");
			return t("account.offline");
		case "space":
			return message === "last owner" ? t("space.lastOwner") : message;
	}
}

// ---------- a server and its ways to sign in ----------

export const serverInfo = (server?: string) =>
	call<ServerInfo>("/api/info", { server, token: null });

/** What the app's own server says about itself; null until it answered (offline: never). */
export function useServerInfo(): ServerInfo | null {
	const [info, setInfo] = useState<ServerInfo | null>(null);
	useEffect(() => {
		serverInfo().then(setInfo, () => undefined);
	}, []);
	return info;
}

/** Before the server answered: password only. */
export const loginOf = (info: ServerInfo | null): LoginMethods =>
	info?.login ?? { password: true, emailCode: false, passkey: false, oauth: [] };

/** The shortest password a server accepts. */
export const MIN_PASSWORD = 8;

/** The server signs out the other devices; this one stays signed in. */
export const changePassword = (current: string, next: string, server?: string) =>
	call<Ok>("/api/account/password", { body: { current, next }, server });

export const linkedProviders = () =>
	call<{ providerId: string }[]>("/api/auth/list-accounts").then((l) => l.map((a) => a.providerId));

// ---------- passkeys ----------

/** Passkeys work only where the browser has them (and in a secure context: HTTPS or localhost). */
export const canPasskey = () => !!window.PublicKeyCredential && window.isSecureContext;

/** Whether the person closed the browser's passkey dialog: nothing to say then. */
export const passkeyClosed = (e: unknown) => e instanceof Error && e.name === "NotAllowedError";

export const passkeys = () => call<PasskeyInfo[]>("/api/auth/passkey/list-user-passkeys");

/** Needs a recent sign-in (403: confirm first). */
export async function addPasskey() {
	const optionsJSON = await call<Parameters<typeof startRegistration>[0]["optionsJSON"]>(
		"/api/auth/passkey/generate-register-options",
	);
	const response = await startRegistration({ optionsJSON });
	await call<Ok>("/api/auth/passkey/verify-registration", {
		body: { response, name: deviceLabel() },
	});
}

export const removePasskey = (id: string) =>
	call<Ok>("/api/auth/passkey/delete-passkey", { body: { id } });

/** First match wins: an iPad's agent also says "Mac", Chrome's also says "Safari". */
const OS_NAMES: [RegExp, string][] = [
	[/iPhone|iPad/, "iOS"],
	[/Android/, "Android"],
	[/Mac/, "macOS"],
	[/Windows/, "Windows"],
	[/Linux/, "Linux"],
];
const BROWSER_NAMES: [RegExp, string][] = [
	[/Edg\//, "Edge"],
	[/Firefox\//, "Firefox"],
	[/Chrome\//, "Chrome"],
	[/Safari\//, "Safari"],
];

/** Names a passkey in the list: "Firefox · Linux". */
function deviceLabel(): string {
	const nameIn = (names: [RegExp, string][]) =>
		names.find(([pattern]) => pattern.test(navigator.userAgent))?.[1];
	return [nameIn(BROWSER_NAMES), nameIn(OS_NAMES)].filter(Boolean).join(" · ") || "Passkey";
}

// ---------- a workspace's members, invites and MCP token ----------

export const members = (s: Space) => manageSpace<Member[]>(s, "/members");

/** Owners only. */
export const setRole = (s: Space, user: string, role: Role) =>
	manageSpace<Ok>(s, `/members/${user}`, { body: { role }, method: "PATCH" });

/** Owners only; their devices stop syncing it. */
export const removeMember = (s: Space, user: string) =>
	manageSpace<Ok>(s, `/members/${user}`, { method: "DELETE" });

export const invite = (code: string) => call<InviteInfo>(`/api/invites/${code}`);

/** Owners only; only links that still work. */
export const inviteLinks = (s: Space) => manageSpace<InviteLink[]>(s, "/invites");

/** Owners only; a link is for one person. */
export const createInvite = (s: Space, opts: InviteRequest) =>
	manageSpace(s, "/invites", { body: opts });

export const revokeInvite = (s: Space, code: string) =>
	manageSpace<Ok>(s, `/invites/${code}`, { method: "DELETE" });

export const joinUrl = (code: string, server?: string) =>
	`${server ?? location.origin}/#/join/${code}`;

export const mcpToken = (s: Space) => manageSpace<McpConnect>(s, "/mcp-token", { body: {} });
export const mcpTokenInfo = (s: Space) => manageSpace<McpTokenInfo>(s, "/mcp-token");
export const revokeMcpToken = (s: Space) => manageSpace<Ok>(s, "/mcp-token", { method: "DELETE" });
