// A new workspace: the form at the first start and the dialog from the sidebar and the settings.

import { DEFAULT_PRESETS, type PresetKey } from "@orbis/core/presets";
import { useId, useState } from "react";
import { createSpace, serverName, spacesOn, useAccounts } from "../accounts";
import { errorText } from "../api";
import { Checkbox } from "../components/ui/checkbox";
import { Input } from "../components/ui/input";
import { NativeSelect } from "../components/ui/native-select";
import { navigate } from "../hooks";
import { getLang, useT } from "../i18n";
import { cn } from "../lib/utils";
import { desktop } from "../platform";
import { ConnectServer } from "../views/ConnectServer";
import { PresetChoice } from "./PresetChoice";
import { Button, Dialog } from "./primitives";

/** "Anderer Server …" in the choice of servers: one connected here first. */
const OTHER = "+";

/**
 * A new workspace: its name, the ready-made types and the examples it starts with (set up in the
 * app's language; with every type deselected only notes and files) and where it goes: on the app's
 * own server (in the desktop app: this device) or on a further one connected already, or another
 * one, connected here first with a new account or an existing one. The web app asks only once a
 * further server is connected (Settings connect the first). An account that already has workspaces
 * there brings them along and creates none; otherwise the form stays open with that server chosen.
 */
export function NewSpaceForm({
	name: initial = "",
	examples: withExamples = false,
	onCancel,
	onDone,
}: {
	name?: string;
	/** Whether the examples are chosen at first. */
	examples?: boolean;
	onCancel?: () => void;
	onDone?: () => void;
}) {
	const { t } = useT();
	const nameId = useId();
	const examplesId = useId();
	const { remotes } = useAccounts();
	const [name, setName] = useState(initial);
	const [examples, setExamples] = useState(withExamples);
	const [presets, setPresets] = useState<readonly PresetKey[]>(DEFAULT_PRESETS);
	const [where, setWhere] = useState<"local" | "server">("local");
	const [server, setServer] = useState(remotes[0]?.url ?? OTHER);
	const [error, setError] = useState("");
	const [busy, setBusy] = useState(false);
	const choose = !!desktop || remotes.length > 0;
	const connecting = choose && where === "server" && server === OTHER;
	const create = (srv?: string) => {
		setBusy(true);
		setError("");
		return createSpace(name, { presets, examples }, srv).then(onDone, (err) => {
			setError(errorText(err, t, "space"));
			setBusy(false);
		});
	};
	const submit = () => name.trim() && !busy && void create(where === "server" ? server : undefined);
	return (
		<div>
			{!connecting && (
				<label className="block text-sm font-medium" htmlFor={nameId}>
					{t("space.name")}
					<Input
						autoFocus
						className="mt-1 block bg-surface"
						id={nameId}
						onChange={(e) => setName(e.target.value)}
						onKeyDown={(e) => {
							if (e.key !== "Enter") return;
							e.preventDefault();
							submit();
						}}
						value={name}
					/>
				</label>
			)}
			{!connecting && (
				<section aria-label={t("preset.start")} className="mt-5">
					<h3 className="text-sm font-medium">{t("preset.start")}</h3>
					<p className="mt-0.5 mb-3 text-xs text-muted-foreground">{t("preset.startHint")}</p>
					<PresetChoice lang={getLang()} onChange={setPresets} value={presets} />
				</section>
			)}
			{!connecting && (
				<label
					className="mt-4 flex cursor-pointer gap-3 rounded-xl border border-line p-3 hover:bg-hover"
					htmlFor={examplesId}
				>
					<Checkbox
						checked={examples}
						className="mt-0.5 size-4 shrink-0"
						id={examplesId}
						onCheckedChange={(checked) => setExamples(checked === true)}
					/>
					<span>
						<span className="block text-sm font-medium">{t("setup.examples")}</span>
						<span className="block text-xs text-muted-foreground">{t("setup.examplesHint")}</span>
					</span>
				</label>
			)}
			{choose && (
				<fieldset className="mt-4">
					<legend className="mb-1.5 text-sm font-medium">{t("server.where")}</legend>
					<div className="grid gap-2 sm:grid-cols-2">
						{(["local", "server"] as const).map((w) => (
							<Button
								aria-pressed={where === w}
								className={cn(
									"flex min-w-0 flex-col justify-start rounded-xl border p-3 text-left whitespace-normal",
									where === w ? "border-focus bg-surface" : "border-line hover:bg-hover",
								)}
								key={w}
								onClick={() => {
									setWhere(w);
									setError("");
								}}
								variant="plain"
							>
								<p className="text-sm font-medium">
									{w === "server"
										? t(desktop ? "server.remote" : "server.otherServer")
										: desktop
											? t("server.local")
											: t("server.home")}
								</p>
								{/* the app's own server by its host, on a line of its own: a long one is cut, not broken */}
								{w === "local" && !desktop && (
									<p className="truncate text-xs text-muted-foreground" title={serverName()}>
										{serverName()}
									</p>
								)}
								<p className="text-xs text-muted-foreground">
									{w === "server"
										? t(desktop ? "server.remoteHint" : "server.otherServerHint")
										: t(desktop ? "server.localHint" : "server.homeHint")}
								</p>
							</Button>
						))}
					</div>
				</fieldset>
			)}
			{choose && where === "server" && remotes.length > 0 && (
				<label className="mt-4 block text-sm font-medium">
					{t("server.which")}
					<NativeSelect
						className="mt-1 block w-full bg-surface"
						onChange={(e) => setServer(e.target.value)}
						value={server}
					>
						{remotes.map((r) => (
							<option key={r.url} value={r.url}>
								{t("server.accountOn", { email: r.account.user.email, server: serverName(r.url) })}
							</option>
						))}
						<option value={OTHER}>{t("server.other")}</option>
					</NativeSelect>
				</label>
			)}
			{error && <p className="mt-3 text-sm text-danger">{error}</p>}
			{connecting ? (
				<ConnectServer
					onDone={(url) => {
						// the account's workspaces there came along: no new one unasked
						const there = spacesOn(url);
						if (there[0]) {
							navigate("/", { space: there[0].id });
							onDone?.();
						} else setServer(url);
					}}
				/>
			) : (
				<div className="mt-5 flex justify-end gap-2">
					{onCancel && <Button onClick={onCancel}>{t("cancel")}</Button>}
					<Button
						className={onCancel ? undefined : "w-full"}
						disabled={busy || !name.trim()}
						onClick={submit}
						variant="primary"
					>
						{t("space.create")}
					</Button>
				</div>
			)}
		</div>
	);
}

export function NewSpaceDialog({ onClose }: { onClose: () => void }) {
	const { t } = useT();
	return (
		<Dialog onClose={onClose} title={t("space.new")}>
			<NewSpaceForm onCancel={onClose} onDone={onClose} />
		</Dialog>
	);
}
