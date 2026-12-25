// Connecting a further server: its address (or an invite link of it) first, then signing in there.

import { useState } from "react";
import { isHome, serverName } from "../accounts";
import { serverInfo } from "../api";
import { useT } from "../i18n";
import { desktop } from "../platform";
import { ErrorText } from "../ui/ErrorText";
import { Button } from "../ui/primitives";
import { Field, SignIn } from "./Account";

/**
 * What the user typed as a server's address, as its origin: "nas:8480" → http://nas:8480,
 * "notes.example.org" → https://…; an invite link (…/#/join/<code>) also gives the code.
 */
function parseServer(input: string): { url: string; invite?: string } | null {
	const text = input.trim();
	if (!text) return null;
	const host = text
		.replace(/^[a-z]+:\/\//i, "")
		.split(/[/?#]/)[0]!
		.replace(/:\d+$/, "");
	const plain =
		!host.includes(".") ||
		/^[\d.]+$/.test(host) ||
		host.startsWith("[") ||
		/\.(local|lan|home\.arpa|internal)$/.test(host);
	try {
		const url = new URL(
			/^[a-z]+:\/\//i.test(text) ? text : `${plain ? "http" : "https"}://${text}`,
		);
		if (url.protocol !== "http:" && url.protocol !== "https:") return null;
		return { url: url.origin, invite: /^#\/join\/([\w-]+)/.exec(url.hash)?.[1] };
	} catch {
		return null;
	}
}

/**
 * A page loaded over https may not call a server over plain http (mixed content): the browser
 * blocks it before it leaves. Loopback addresses are the exception. The desktop app's pages are
 * orbis://app and may.
 */
function blockedHere(url: string): boolean {
	if (desktop || location.protocol !== "https:") return false;
	const { protocol, hostname } = new URL(url);
	return (
		protocol === "http:" &&
		!/^(localhost|127(\.\d+){3}|\[::1\])$/.test(hostname) &&
		!hostname.endsWith(".localhost")
	);
}

/**
 * Whether `url` is there and lets this app in. "closed": it answers but sends no CORS headers for
 * the app, as it is older than the app or does not list its origin (ORBIS_APP_ORIGINS).
 */
const reach = (url: string): Promise<"ok" | "closed" | "gone"> =>
	serverInfo(url).then(
		() => "ok",
		() =>
			fetch(`${url}/api/info`, { mode: "no-cors" }).then(
				() => "closed",
				() => "gone",
			),
	);

/** `onDone` gets the server's address. */
export function ConnectServer({
	initial = "",
	onDone,
}: {
	initial?: string;
	onDone: (server: string) => void;
}) {
	const { t } = useT();
	const [text, setText] = useState(initial);
	const [target, setTarget] = useState<{ url: string; invite?: string } | null>(null);
	const [error, setError] = useState("");
	const [busy, setBusy] = useState(false);
	const go = async () => {
		const typed = parseServer(text);
		if (!typed) return setError(t("server.invalid"));
		if (isHome(typed.url)) return setError(t("server.ownServer"));
		const server = serverName(typed.url);
		if (blockedHere(typed.url)) return setError(t("server.notHttps", { server }));
		setBusy(true);
		const answer = await reach(typed.url);
		setBusy(false);
		if (answer === "ok") setTarget(typed);
		else if (answer === "gone") setError(t("server.unreachable", { server }));
		// the desktop app is always let in (orbis://app); a web app only where its origin is listed
		else if (desktop) setError(t("server.notForApp", { server }));
		else setError(t("server.notForWeb", { server, origin: location.origin }));
	};
	return (
		<div>
			<Field
				autoCapitalize="off"
				autoFocus
				label={t("server.address")}
				// another address: sign in there anew
				onChange={(e) => {
					setText(e.target.value);
					setError("");
					setTarget(null);
				}}
				onKeyDown={(e) => {
					if (e.key !== "Enter" || target || busy) return;
					e.preventDefault();
					void go();
				}}
				placeholder="https://"
				spellCheck={false}
				value={text}
			/>
			{target ? (
				<SignIn
					inviteCode={target.invite}
					key={target.url}
					onDone={() => onDone(target.url)}
					server={target.url}
				/>
			) : (
				<>
					<p className="mt-1 text-xs text-muted-foreground">{t("server.addressHint")}</p>
					<ErrorText className="mt-3" error={error} />
					<Button
						className="mt-6 w-full"
						disabled={!text.trim() || busy}
						onClick={() => void go()}
						variant="primary"
					>
						{t("server.continue")}
					</Button>
				</>
			)}
		</div>
	);
}
