// How an account on the app's own server signs in besides its password: passkeys and providers.

import type { PasskeyInfo } from "@orbis/core/api";
import { KeyRound, Trash2 } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { ApiError, accountOf, linkFailed, linkOAuth, useAccounts } from "../../accounts";
import {
	addPasskey,
	canPasskey,
	linkedProviders,
	loginOf,
	passkeyClosed,
	passkeys,
	removePasskey,
	useServerInfo,
} from "../../api";
import { useT } from "../../i18n";
import { ErrorText } from "../../ui/ErrorText";
import { notify } from "../../ui/feedback";
import { Button, Dialog } from "../../ui/primitives";
import { ActionRow, SettingRow } from "../../ui/SettingRows";
import { SignIn } from "../Account";

export function SignInMethods() {
	const login = loginOf(useServerInfo());
	return (
		<>
			{login.passkey && <Passkeys />}
			{login.oauth.length > 0 && <Providers providers={login.oauth} />}
		</>
	);
}

/** Refused until the person signed in again (Reauth), as the last time was too long ago. */
const needsReauth = (e: unknown) => e instanceof ApiError && e.status === 403;

/** Refused, as the account could not sign in any more. */
const isLastWayIn = (e: unknown) => e instanceof ApiError && e.status === 409;

/**
 * For what needs a recent sign-in: signing in again with a way this account already has keeps
 * everything on this device. `onDone` lets what asked for it go on.
 */
export function Reauth({
	server,
	onDone,
	onClose,
}: {
	server?: string;
	onDone: () => void;
	onClose: () => void;
}) {
	const { t } = useT();
	useAccounts();
	const account = accountOf(server);
	// the passkey button only for an account that has one; offered when the list fails. A further
	// server offers no passkey here.
	const [hasPasskey, setHasPasskey] = useState<boolean | undefined>(false);
	useEffect(() => {
		if (server) return;
		passkeys().then(
			(list) => setHasPasskey(list.length > 0),
			() => setHasPasskey(undefined),
		);
	}, [server]);
	if (!account) return null;
	const userId = account.user.id;
	return (
		<Dialog onClose={onClose} title={t("account.reauth")}>
			<p className="text-sm text-muted-foreground">{t("account.reauthHint")}</p>
			<p className="mt-3 truncate text-sm font-medium">{account.user.email}</p>
			<SignIn
				email={account.user.email}
				hasPasskey={hasPasskey}
				hasPassword={account.password !== false}
				// a passkey of another account signs that one in instead: then nothing goes on
				onDone={() => (accountOf(server)?.user.id === userId ? onDone() : onClose())}
				server={server}
			/>
		</Dialog>
	);
}

function Passkeys() {
	const { t } = useT();
	const [list, setList] = useState<PasskeyInfo[]>([]);
	const [error, setError] = useState("");
	const [busy, setBusy] = useState(false);
	const [reauth, setReauth] = useState(false);
	const load = useCallback(() => passkeys().then(setList, () => setList([])), []);
	useEffect(() => void load(), [load]);
	const add = async () => {
		setBusy(true);
		setError("");
		try {
			await addPasskey();
			notify(t("account.passkeyAdded"));
			await load();
		} catch (err) {
			if (needsReauth(err)) setReauth(true);
			else if (!passkeyClosed(err)) setError(t("account.passkeyFailed"));
		} finally {
			setBusy(false);
		}
	};
	const supported = canPasskey();
	return (
		<ActionRow
			action={
				<>
					<KeyRound size={14} /> {t("account.addPasskey")}
				</>
			}
			disabled={busy || !supported}
			hint={t(supported ? "account.passkeysHint" : "account.passkeysUnsupported")}
			onClick={() => void add()}
			title={t("account.passkeys")}
		>
			{list.length > 0 && (
				<ul className="divide-y divide-line rounded-lg border border-line text-sm">
					{list.map((passkey) => (
						<li className="flex items-center gap-2 py-1.5 pl-3 pr-1.5" key={passkey.id}>
							<KeyRound className="shrink-0 text-muted-foreground" size={14} />
							<span className="min-w-0 flex-1 truncate">
								{passkey.name || t("account.passkey")}
							</span>
							<span className="shrink-0 text-xs text-muted-foreground">
								{new Date(passkey.createdAt).toLocaleDateString()}
							</span>
							<Button
								aria-label={t("account.removePasskey")}
								className="tap rounded-md p-1.5 text-muted-foreground hover:bg-hover"
								onClick={() =>
									void removePasskey(passkey.id).then(load, (e) =>
										setError(t(isLastWayIn(e) ? "account.lastPasskey" : "account.offline")),
									)
								}
								title={t("account.removePasskey")}
								variant="plain"
							>
								<Trash2 size={14} />
							</Button>
						</li>
					))}
				</ul>
			)}
			<ErrorText error={error} />
			{reauth && (
				<Reauth
					onClose={() => setReauth(false)}
					onDone={() => {
						setReauth(false);
						void add();
					}}
				/>
			)}
		</ActionRow>
	);
}

function Providers({ providers }: { providers: { id: string; name: string }[] }) {
	const { t } = useT();
	const [linked, setLinked] = useState<string[] | null>(null);
	const [error, setError] = useState(
		linkFailed ? t(linkFailed === "taken" ? "account.linkTaken" : "account.linkFailed") : "",
	);
	const [reauth, setReauth] = useState<string | null>(null);
	useEffect(() => void linkedProviders().then(setLinked, () => setLinked([])), []);
	const link = (id: string) => {
		setError("");
		void linkOAuth(id).catch((e: unknown) =>
			needsReauth(e) ? setReauth(id) : setError(t("account.linkFailed")),
		);
	};
	return (
		<>
			{providers.map((provider) => (
				<SettingRow
					control={
						linked?.includes(provider.id) ? (
							<span className="text-xs text-muted-foreground">{t("account.linked")}</span>
						) : (
							<Button disabled={!linked} onClick={() => link(provider.id)} variant="outline">
								{t("account.link")}
							</Button>
						)
					}
					hint={t("account.providers")}
					key={provider.id}
					title={provider.name}
				/>
			))}
			<ErrorText className="px-4 py-3" error={error} />
			{reauth && (
				<Reauth
					onClose={() => setReauth(null)}
					onDone={() => {
						setReauth(null);
						link(reauth);
					}}
				/>
			)}
		</>
	);
}
