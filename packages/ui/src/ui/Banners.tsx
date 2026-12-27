import { useRef, useState } from "react";
import { serverName, signOut, useAccounts } from "../accounts";
import { useT } from "../i18n";
import { desktop } from "../platform";
import { applyUpdate, checkForUpdate, useUpdate } from "../update";
import { ConnectServer } from "../views/ConnectServer";
import { Button, Dialog } from "./primitives";
import { useReplicas } from "./Spaces";
import { notify } from "./toasts";

/** A server no longer takes its account's token: sign in again (the app's own: anew; a further one: there). */
export function SignedOut() {
	const { t } = useT();
	const { account, remotes } = useAccounts();
	const [again, setAgain] = useState<string | null>(null);
	const lost = [
		...(account?.lost ? [undefined] : []),
		...remotes.filter((r) => r.account.lost).map((r) => r.url),
	];
	return (
		<>
			{lost.map((server) => (
				<StatusBanner
					action={{
						label: t("account.signInAgain"),
						run: () => (server ? setAgain(server) : void signOut()),
					}}
					key={server ?? ""}
				>
					{t("account.lost", { server: serverName(server) })}
				</StatusBanner>
			))}
			{again && (
				<Dialog onClose={() => setAgain(null)} title={t("account.signInAgain")}>
					<ConnectServer initial={again} onDone={() => setAgain(null)} />
				</Dialog>
			)}
		</>
	);
}

/** A newer app version wrote data in a workspace; this one stays read-only until reloaded. */
export function TooNew() {
	const { t } = useT();
	const { spaces } = useAccounts();
	if (!useReplicas(spaces.map((s) => s.id)).some((r) => r.readOnly)) return null;
	if (desktop) return <TooNewDesktop />;
	return (
		<StatusBanner action={{ label: t("format.reload"), run: () => location.reload() }}>
			{t("format.tooNew")}
		</StatusBanner>
	);
}

/**
 * The desktop app brings its pages along, so a reload shows the same version: only its update
 * helps. The button installs the one found, or looks for one first.
 */
export function TooNewDesktop() {
	const { t } = useT();
	const update = useUpdate();
	// one check at a time: a second click must not install, or download, twice
	const busy = useRef(false);
	const run = async () => {
		if (busy.current || update === "applying") return;
		busy.current = true;
		// a failed check (offline, GitHub refuses) is no "nothing newer"
		const found = update === "ready" || (await checkForUpdate().catch(() => null));
		busy.current = false;
		if (found === null) notify.error(t("app.checkFailed"));
		else if (!found) notify(t("format.noUpdateYet"));
		else applyUpdate();
	};
	return (
		<StatusBanner action={{ label: t("app.update"), run: () => void run() }}>
			{t("format.tooNewDesktop")}
		</StatusBanner>
	);
}

function StatusBanner({
	children,
	action,
}: {
	children: React.ReactNode;
	action: { label: string; run: () => void };
}) {
	return (
		<div
			className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-line bg-surface-2 px-4 py-2 text-sm"
			role="status"
		>
			<span className="flex-1">{children}</span>
			<Button
				className="font-medium text-link hover:underline"
				onClick={action.run}
				variant="plain"
			>
				{action.label}
			</Button>
		</div>
	);
}
