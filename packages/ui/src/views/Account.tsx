// Before the app: signing in or creating an account on this server, joining by an invite link
// (#/join/<code>). Gate.tsx puts them in front of the app.

import type { InviteInfo, ServerInfo } from "@orbis/core/api";
import { KeyRound } from "lucide-react";
import { type ReactNode, useEffect, useEffectEvent, useId, useRef, useState } from "react";
import {
	joinInvite,
	oauthFailed,
	sendCode,
	serverName,
	signIn,
	signInWithCode,
	signInWithOAuth,
	signInWithPasskey,
	signUp,
	signUpWithPasskey,
	useAccounts,
} from "../accounts";
import {
	addPasskey,
	canPasskey,
	errorText,
	invite,
	loginOf,
	MIN_PASSWORD,
	passkeyClosed,
	serverInfo,
} from "../api";
import { Input } from "../components/ui/input";
import { navigate } from "../hooks";
import { getLang, useT } from "../i18n";
import { BrandLogo } from "../ui/BrandLogo";
import { ErrorText } from "../ui/ErrorText";
import { notify } from "../ui/feedback";
import { Button } from "../ui/primitives";

export function AuthCard({
	title,
	intro,
	children,
}: {
	title: string;
	intro?: ReactNode;
	children: ReactNode;
}) {
	return (
		<div className="flex h-full items-center justify-center overflow-y-auto p-6">
			<div className="w-full max-w-md rounded-2xl border border-line bg-surface p-6 shadow-sm">
				<BrandLogo className="mb-4 size-10" />
				<h1 className="text-2xl font-semibold tracking-tight">{title}</h1>
				{intro && <p className="mt-2 text-sm text-muted-foreground">{intro}</p>}
				{children}
			</div>
		</div>
	);
}

export function Field({ label, ...p }: { label: string } & React.ComponentProps<"input">) {
	const inputId = useId();
	return (
		<label className="mt-4 block text-sm font-medium" htmlFor={inputId}>
			{label}
			<Input id={inputId} {...p} className="mt-1 block bg-surface" />
		</label>
	);
}

/** What to say when signing in with a provider failed and came back here. */
const oauthErrorKey = (failed: string) =>
	failed === "closed"
		? "account.closed"
		: failed === "notLinked"
			? "account.notLinked"
			: "account.oauthFailed";

/**
 * `inviteCode`: a new account joins that workspace. `email`: re-confirming who is signed in (sign-in
 * only; `hasPassword` and `hasPasskey` then limit the offered ways to the ones this account has).
 * `server`: a further server; code or password only, since passkeys and OAuth belong to that
 * server's own page.
 */
export function SignIn({
	inviteCode,
	onDone,
	email: fixedEmail,
	hasPassword,
	hasPasskey,
	server,
}: {
	inviteCode?: string;
	onDone?: () => void;
	email?: string;
	hasPassword?: boolean;
	hasPasskey?: boolean;
	server?: string;
}) {
	const { t } = useT();
	const [info, setInfo] = useState<ServerInfo | null>(null);
	const [mode, setMode] = useState<"in" | "up">("in");
	// by code (when the server sends them) or by password
	const [withPassword, setWithPassword] = useState(false);
	const [codeSent, setCodeSent] = useState(false);
	// a new account that adds a passkey once the code has proven its address
	const [thenPasskey, setThenPasskey] = useState(false);
	const [name, setName] = useState("");
	const [email, setEmail] = useState(fixedEmail ?? "");
	const [password, setPassword] = useState("");
	const [error, setError] = useState(oauthFailed && !server ? t(oauthErrorKey(oauthFailed)) : "");
	const [busy, setBusy] = useState(false);
	const emailField = useRef<HTMLInputElement>(null);
	// asked once, when the form opens
	const gotServer = useEffectEvent((i: ServerInfo) => {
		setInfo(i);
		if (!fixedEmail && (i.firstAccount || inviteCode)) setMode("up");
		// confirming an account with a password: with that, as the password manager knows it
		if (!loginOf(i).emailCode || (fixedEmail && hasPassword && loginOf(i).password))
			setWithPassword(true);
	});
	const offline = useEffectEvent(() => setError(t("account.offline")));
	useEffect(() => {
		serverInfo(server)
			.then((i) => gotServer(i))
			.catch(() => offline());
	}, [server]);
	const login = server ? { ...loginOf(info), passkey: false, oauth: [] } : loginOf(info);
	// confirming an account without a password: no password to ask for
	const byPassword = login.password && !(fixedEmail && hasPassword === false);
	const byEmail = login.emailCode || byPassword;
	const passkeys = login.passkey && canPasskey();
	const passkeySignUp = passkeys && mode === "up";
	const ctx = { invite: inviteCode, lang: getLang() };
	const canSignUp =
		!fixedEmail &&
		!!info &&
		(info.firstAccount || info.signup === "open" || (info.signup === "invite" && !!inviteCode));
	const run = async (what: "signIn" | "code", action: () => Promise<unknown>) => {
		setBusy(true);
		setError("");
		try {
			await action();
			return true;
		} catch (err) {
			setError(errorText(err, t, what));
			return false;
		} finally {
			setBusy(false);
		}
	};
	const account = { name, email, password, ...ctx };
	// a new account with a password, where codes are on: its address proves itself with a code first
	const signUpWithCode = withPassword && !thenPasskey && mode === "up" && login.emailCode;
	const submit = async (e: React.FormEvent) => {
		e.preventDefault();
		if (!byEmail) return void newPasskeyAccount();
		if (!withPassword) {
			if (await run("code", () => sendCode(email, ctx, server))) setCodeSent(true);
			return;
		}
		let verify = false;
		const ok = await run("signIn", async () => {
			if (mode === "up") verify = (await signUp(account, server)) === "verify";
			else await signIn(email, password, server, inviteCode);
		});
		if (ok && verify) setCodeSent(true);
		else if (ok) onDone?.();
	};
	const submitCode = async (code: string) => {
		const ok = await run("code", () =>
			signUpWithCode
				? signUp({ ...account, code }, server)
				: signInWithCode(email, code, mode === "up" ? name : undefined, ctx, server),
		);
		if (!ok) return;
		onDone?.();
		// closed or failed, the account is there all the same: it signs in by code
		if (thenPasskey)
			addPasskey().then(
				() => notify(t("account.passkeyAdded")),
				(err) => passkeyClosed(err) || notify(errorText(err, t, "passkey")),
			);
	};
	const passkey = async (action: () => Promise<void>) => {
		setBusy(true);
		setError("");
		try {
			await action();
			onDone?.();
		} catch (err) {
			if (!passkeyClosed(err)) setError(errorText(err, t, "passkey"));
		} finally {
			setBusy(false);
		}
	};
	const newPasskeyAccount = async () => {
		if (!emailField.current?.reportValidity()) return;
		if (!login.emailCode) return passkey(() => signUpWithPasskey({ name, email, ...ctx }));
		if (!(await run("code", () => sendCode(email, ctx)))) return;
		setThenPasskey(true);
		setCodeSent(true);
	};
	const withPasskey = passkeys && mode === "in" && hasPasskey !== false;
	const others = withPasskey || login.oauth.length > 0;
	const byForm = byEmail || passkeySignUp;
	// nothing to offer: only passkeys or providers, and this is a further server or a browser without passkeys
	if (info && !byEmail && !passkeys && !login.oauth.length)
		return (
			<p className="mt-4 rounded-lg border border-line bg-surface-2 p-3 text-sm text-muted-foreground">
				{server
					? t("server.ownPageOnly", { server: serverName(server) })
					: t("account.passkeysUnsupported")}
			</p>
		);
	const signInLabel =
		mode === "up" ? t("account.signUp") : fixedEmail ? t("account.confirm") : t("account.signIn");
	if (codeSent)
		return (
			<CodeForm
				busy={busy}
				email={email}
				error={error}
				label={signInLabel}
				onAgain={() =>
					void run("code", () =>
						signUpWithCode ? signUp(account, server) : sendCode(email, ctx, server),
					)
				}
				onBack={() => {
					setCodeSent(false);
					setThenPasskey(false);
					setError("");
				}}
				onSubmit={(code) => void submitCode(code)}
			/>
		);
	return (
		<form className="mt-2" onSubmit={submit}>
			{info?.firstAccount && (
				<p className="mt-3 rounded-lg border border-line bg-surface-2 p-3 text-sm text-muted-foreground">
					{t("account.firstHint")}
				</p>
			)}
			{others && (
				<div className="mt-4 flex flex-col gap-2">
					{withPasskey && (
						<Button
							className="w-full"
							disabled={busy || !info}
							onClick={() => void passkey(signInWithPasskey)}
							type="button"
							variant="outline"
						>
							<KeyRound size={16} /> {t("account.passkey")}
						</Button>
					)}
					{login.oauth.map((p) => (
						<Button
							className="w-full"
							disabled={busy || !info}
							key={p.id}
							onClick={() => void run("signIn", () => signInWithOAuth(p.id, ctx))}
							type="button"
							variant="outline"
						>
							{t("account.oauth", { provider: p.name })}
						</Button>
					))}
					{byForm && (
						<p className="mt-2 text-center text-xs text-muted-foreground">
							{t(fixedEmail && withPassword ? "account.orPassword" : "account.or")}
						</p>
					)}
				</div>
			)}
			{byForm && (
				<>
					{mode === "up" && (
						<Field
							autoComplete="name"
							label={t("account.name")}
							onChange={(e) => setName(e.target.value)}
							value={name}
						/>
					)}
					{fixedEmail ? (
						// the address is given: not a field to edit, but password managers still need it as the username
						<input
							autoComplete="username"
							hidden
							name="username"
							readOnly
							type="email"
							value={fixedEmail}
						/>
					) : (
						<Field
							autoComplete="username"
							autoFocus={!!server}
							label={t("account.email")}
							name="username"
							onChange={(e) => setEmail(e.target.value)}
							ref={emailField}
							required
							type="email"
							value={email}
						/>
					)}
					{withPassword && byPassword && (
						<Field
							autoComplete={mode === "up" ? "new-password" : "current-password"}
							autoFocus={!!fixedEmail}
							label={t("account.password")}
							minLength={mode === "up" ? MIN_PASSWORD : undefined}
							name="password"
							onChange={(e) => setPassword(e.target.value)}
							required
							type="password"
							value={password}
						/>
					)}
				</>
			)}
			<ErrorText className="mt-3" error={error} />
			{byEmail && (
				<Button className="mt-6 w-full" disabled={busy || !info} type="submit" variant="primary">
					{withPassword ? signInLabel : t("account.sendCode")}
				</Button>
			)}
			{passkeySignUp && (
				<Button
					className={byEmail ? "mt-2 w-full" : "mt-6 w-full"}
					disabled={busy || !info}
					onClick={byEmail ? () => void newPasskeyAccount() : undefined}
					type={byEmail ? "button" : "submit"}
					variant={byEmail ? "outline" : "primary"}
				>
					<KeyRound size={16} /> {t("account.signUpPasskey")}
				</Button>
			)}
			{login.emailCode && byPassword && (
				<Button
					className="mt-3 w-full text-center text-sm text-link hover:underline"
					onClick={() => {
						setWithPassword(!withPassword);
						setError("");
					}}
					type="button"
					variant="plain"
				>
					{withPassword ? t("account.useCode") : t("account.usePassword")}
				</Button>
			)}
			{canSignUp && !info?.firstAccount && (
				<Button
					className="mt-3 w-full text-center text-sm text-link hover:underline"
					onClick={() => {
						setMode(mode === "up" ? "in" : "up");
						setError("");
					}}
					type="button"
					variant="plain"
				>
					{mode === "up" ? t("account.haveAccount") : t("account.create")}
				</Button>
			)}
		</form>
	);
}

/** The code sent to `email`; `label` says what it is for. */
function CodeForm({
	email,
	label,
	error,
	busy,
	onSubmit,
	onBack,
	onAgain,
}: {
	email: string;
	label: string;
	error: string;
	busy: boolean;
	onSubmit: (code: string) => void;
	onBack: () => void;
	onAgain: () => void;
}) {
	const { t } = useT();
	const [code, setCode] = useState("");
	return (
		<form
			className="mt-2"
			onSubmit={(e) => {
				e.preventDefault();
				onSubmit(code);
			}}
		>
			<p className="mt-4 text-sm">{t("account.codeSent", { email })}</p>
			<Field
				autoComplete="one-time-code"
				autoFocus
				inputMode="numeric"
				label={t("account.code")}
				onChange={(e) => setCode(e.target.value)}
				required
				value={code}
			/>
			<ErrorText className="mt-3" error={error} />
			<Button
				className="mt-6 w-full"
				disabled={busy || !code.trim()}
				type="submit"
				variant="primary"
			>
				{label}
			</Button>
			<div className="mt-3 flex justify-between text-sm">
				<Button
					className="text-link hover:underline"
					onClick={onBack}
					type="button"
					variant="plain"
				>
					{t("account.back")}
				</Button>
				<Button
					className="text-link hover:underline"
					disabled={busy}
					onClick={onAgain}
					type="button"
					variant="plain"
				>
					{t("account.codeAgain")}
				</Button>
			</div>
		</form>
	);
}

/** Joining a workspace by its invite link: with the account signed in here, or a new one. */
export function Join({ code }: { code: string }) {
	const { t } = useT();
	const [invitation, setInvitation] = useState<InviteInfo | null | undefined>();
	const [error, setError] = useState("");
	const { account } = useAccounts();
	useEffect(() => {
		invite(code).then(setInvitation, () => setInvitation(null));
	}, [code]);
	const done = () => navigate("/", { replace: true });
	if (invitation === undefined) return null;
	if (invitation === null)
		return (
			<AuthCard intro={t("account.inviteInvalidHint")} title={t("account.inviteInvalid")}>
				<a className="mt-4 block text-sm text-link hover:underline" href="#/inbox">
					{t("nav.inbox")}
				</a>
			</AuthCard>
		);
	return (
		<AuthCard
			intro={t(invitation.role === "owner" ? "account.joinIntroOwner" : "account.joinIntro", {
				by: invitation.by,
				server: serverName(),
			})}
			title={t("account.joinTitle", { workspace: invitation.workspace })}
		>
			{account && !account.lost ? (
				<>
					<p className="mt-4 text-sm">{t("account.joinAs", { email: account.user.email })}</p>
					{error && <p className="mt-3 text-sm text-danger">{error}</p>}
					<Button
						className="mt-6 w-full"
						onClick={() => joinInvite(code).then(done, (e) => setError(errorText(e, t, "space")))}
						variant="primary"
					>
						{t("account.join")}
					</Button>
				</>
			) : (
				<SignIn inviteCode={code} onDone={done} />
			)}
		</AuthCard>
	);
}
