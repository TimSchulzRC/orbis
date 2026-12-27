// The accounts on this device, one per server, and what each one can change.

import type { T } from "@orbis/core/i18n";
import { useState } from "react";
import {
	ApiError,
	accountOf,
	deleteAccount,
	serverName,
	signOut,
	useAccounts,
} from "../../accounts";
import { changePassword, errorText, MIN_PASSWORD } from "../../api";
import { useT } from "../../i18n";
import { desktop } from "../../platform";
import { Button, Dialog } from "../../ui/primitives";
import { ActionRow, SettingsGroup } from "../../ui/SettingRows";
import { useServers } from "../../ui/Spaces";
import { OWN_ACCOUNT, showAccount } from "../../ui/settings-open";
import { ConnectServer } from "../ConnectServer";
import { DialogForm, PasswordField } from "./DialogForm";
import { AddRow, PageRow } from "./rows";
import { Reauth, SignInMethods } from "./SignInMethods";

/** The servers with an account to show: the desktop app's own server has none (the app made it). */
export const useAccountServers = () => useServers().filter((g) => g.server || !desktop);
type AccountServer = ReturnType<typeof useAccountServers>[number];
const keyOf = (g: AccountServer) => g.server ?? OWN_ACCOUNT;
/** Where an account is: a further server's host, or "this server (host)" for the app's own. */
const whereOf = (g: AccountServer, t: T) =>
	g.server ? serverName(g.server) : t("server.this", { server: serverName() });

/** The account shown on its own page: `key` among several; one alone is always shown. */
export function shownAccount(servers: AccountServer[], key?: string) {
	return servers.length > 1 ? servers.find((g) => keyOf(g) === key) : servers[0];
}

/**
 * One account alone shows its settings right here; several are a list, each on its own page
 * (showAccount), so their rows don't run together.
 */
export function Accounts({ account: key }: { account?: string }) {
	const { t } = useT();
	const servers = useAccountServers();
	const [connecting, setConnecting] = useState(false);
	const shown = shownAccount(servers, key);
	const hint = t(desktop ? "server.remoteHint" : "server.connectHint");
	const connect = connecting && (
		<Dialog onClose={() => setConnecting(false)} title={t("server.connect")}>
			<ConnectServer onDone={() => setConnecting(false)} />
		</Dialog>
	);
	if (servers.length > 1 && !shown)
		return (
			<SettingsGroup hint={hint} title={t("account.list")}>
				{servers.map((g) => (
					<PageRow key={keyOf(g)} name={g.email} onClick={() => showAccount(keyOf(g))}>
						<span className="min-w-0 truncate text-xs text-muted-foreground">{whereOf(g, t)}</span>
						{g.lost && (
							<span className="shrink-0 text-xs text-danger">{t("account.signedOut")}</span>
						)}
					</PageRow>
				))}
				<AddRow label={t("server.connect")} onClick={() => setConnecting(true)} />
				{connect}
			</SettingsGroup>
		);
	return (
		<div className="space-y-7">
			{shown && <AccountSettings account={shown} key={keyOf(shown)} />}
			{servers.length < 2 && (
				<SettingsGroup title={t("server.others")}>
					<ActionRow
						action={t("server.connect")}
						hint={hint}
						onClick={() => setConnecting(true)}
						title={t("server.connect")}
					/>
				</SettingsGroup>
			)}
			{connect}
		</div>
	);
}

/** One account: signing out, its password, and on the app's own server its passkeys and providers. */
function AccountSettings({ account: g }: { account: AccountServer }) {
	const { t } = useT();
	const account = accountOf(g.server);
	const [dialog, setDialog] = useState<"password" | "delete">();
	const close = () => setDialog(undefined);
	return (
		<SettingsGroup title={whereOf(g, t)}>
			<ActionRow
				action={t("account.signOut")}
				hint={g.lost ? t("account.signedOut") : undefined}
				onClick={() => void signOut(g.server)}
				title={g.email}
			/>
			{/* an account that signs in by code, passkey or provider has no password to change */}
			{account?.password !== false && (
				<ActionRow
					action={t("account.changePassword")}
					hint={t("account.changePasswordHint")}
					onClick={() => setDialog("password")}
					title={t("account.password")}
				/>
			)}
			{!g.server && account && !account.lost && <SignInMethods />}
			<ActionRow
				action={t("account.delete")}
				danger
				hint={t("account.deleteHint")}
				onClick={() => setDialog("delete")}
				title={t("account.delete")}
			/>
			{dialog === "password" && <ChangePasswordDialog onClose={close} server={g.server} />}
			{dialog === "delete" && <DeleteAccountDialog onClose={close} server={g.server} />}
		</SettingsGroup>
	);
}

function ChangePasswordDialog({ server, onClose }: { server?: string; onClose: () => void }) {
	const { t } = useT();
	const [current, setCurrent] = useState("");
	const [next, setNext] = useState("");
	const [repeat, setRepeat] = useState("");
	const [busy, setBusy] = useState(false);
	const [done, setDone] = useState(false);
	const [error, setError] = useState("");
	const change = async () => {
		if (next !== repeat) return setError(t("account.passwordMismatch"));
		setBusy(true);
		setError("");
		try {
			await changePassword(current, next, server);
			setDone(true);
		} catch (err) {
			setError(errorText(err, t, "password"));
		}
		setBusy(false);
	};
	return (
		<Dialog onClose={() => !busy && onClose()} title={t("account.changePassword")}>
			{done ? (
				<>
					<p className="text-sm" role="status">
						{t("account.passwordChanged")}
					</p>
					<div className="mt-4 flex gap-2">
						<Button onClick={onClose}>{t("close")}</Button>
					</div>
				</>
			) : (
				<DialogForm
					busy={busy}
					error={error}
					hint={t("account.changePasswordHint")}
					onCancel={onClose}
					onSubmit={() => void change()}
					ready={!!current && !!next && !!repeat}
					submit={t("account.changePassword")}
				>
					<PasswordField
						autoComplete="current-password"
						disabled={busy}
						label={t("account.currentPassword")}
						onChange={setCurrent}
						value={current}
					/>
					<PasswordField
						autoComplete="new-password"
						disabled={busy}
						label={t("account.newPassword")}
						minLength={MIN_PASSWORD}
						onChange={setNext}
						value={next}
					/>
					<PasswordField
						autoComplete="new-password"
						disabled={busy}
						label={t("account.repeatPassword")}
						minLength={MIN_PASSWORD}
						onChange={setRepeat}
						value={repeat}
					/>
				</DialogForm>
			)}
		</Dialog>
	);
}

function DeleteAccountDialog({ server, onClose }: { server?: string; onClose: () => void }) {
	const { t } = useT();
	useAccounts();
	// without a password: a recent sign-in is the proof
	const withPassword = accountOf(server)?.password !== false;
	const [password, setPassword] = useState("");
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState("");
	const [reauth, setReauth] = useState(false);
	const remove = async () => {
		setBusy(true);
		setError("");
		try {
			if (!(await deleteAccount(withPassword ? password : undefined, server))) setBusy(false);
		} catch (err) {
			const signInAgain =
				err instanceof ApiError && err.status === 403 && err.message === "sign in again";
			if (signInAgain && !withPassword) setReauth(true);
			else setError(errorText(err, t, "deleteAccount"));
			setBusy(false);
		}
	};
	if (reauth)
		return (
			<Reauth
				onClose={onClose}
				onDone={() => {
					setReauth(false);
					void remove();
				}}
				server={server}
			/>
		);
	return (
		<Dialog onClose={() => !busy && onClose()} title={t("account.delete")}>
			<DialogForm
				busy={busy}
				danger
				error={error}
				hint={t("account.deleteHint")}
				onCancel={onClose}
				onSubmit={() => void remove()}
				ready={!withPassword || !!password}
				submit={t("account.delete")}
			>
				{withPassword && (
					<PasswordField
						autoComplete="current-password"
						disabled={busy}
						label={t("account.password")}
						onChange={setPassword}
						value={password}
					/>
				)}
			</DialogForm>
		</Dialog>
	);
}
