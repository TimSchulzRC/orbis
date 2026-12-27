// A workspace itself: its name and icon, leaving and deleting it, the examples it came with.

import { SETTINGS_ID, setSettings } from "@orbis/core/model";
import { useState } from "react";
import {
	deleteSpace,
	isLocal,
	leaveSpace,
	renameSpace,
	type Space,
	serverName,
} from "../../accounts";
import { errorText } from "../../api";
import { Input } from "../../components/ui/input";
import { useFiles, useRepo } from "../../hooks";
import { useT } from "../../i18n";
import { ErrorText } from "../../ui/ErrorText";
import { confirmAction } from "../../ui/feedback";
import { IconGrid } from "../../ui/IconGrid";
import { DEFAULT_SPACE_ICON, spaceIcon } from "../../ui/icons";
import { Button, Popover } from "../../ui/primitives";
import { ActionRow, SettingRow, SettingsGroup } from "../../ui/SettingRows";
import { Examples } from "./Examples";

export function General({ space }: { space: Space }) {
	const { t } = useT();
	const [name, setName] = useState(space.name);
	const [error, setError] = useState("");
	const owner = space.role === "owner";
	const fail = (e: unknown) => setError(errorText(e, t, "space"));
	const remove = async () => {
		const yes = await confirmAction({
			title: t("space.deleteConfirm", { name: space.name }),
			body: t("space.deleteHint"),
			yes: t("space.delete"),
			danger: true,
		});
		if (yes) await deleteSpace(space).catch(fail);
	};
	const repo = useRepo();
	const files = useFiles();
	const leave = async () => {
		// what the server does not have yet is only in the copy here, which goes
		const count = repo.status.pending + files.status.uploading;
		const yes =
			!count ||
			(await confirmAction({
				title: t("sync.unsynced.title"),
				body: t("sync.unsynced.body", { count }),
				yes: t("space.leaveAnyway"),
				danger: true,
			}));
		if (yes) await leaveSpace(space).catch(fail);
	};
	return (
		<div className="space-y-7">
			<SettingsGroup title={t("space.general")}>
				<SettingRow
					control={
						owner ? (
							<form
								className="flex items-center gap-2"
								onSubmit={(e) => {
									e.preventDefault();
									void renameSpace(space, name).catch(fail);
								}}
							>
								<Input
									aria-label={t("space.name")}
									className="h-8 w-44 bg-bg py-1"
									onChange={(e) => setName(e.target.value)}
									value={name}
								/>
								<Button
									disabled={!name.trim() || name === space.name}
									type="submit"
									variant="outline"
								>
									{t("space.rename")}
								</Button>
							</form>
						) : (
							<span className="text-sm">{space.name}</span>
						)
					}
					hint={
						isLocal(space)
							? t("space.local")
							: t("space.intro", { server: serverName(space.server) })
					}
					title={t("space.name")}
				/>
				<IconRow />
				{/* a workspace on this device alone has no one else to leave it to */}
				{!isLocal(space) && (
					<ActionRow
						action={t("space.leave")}
						hint={t("space.leaveHint")}
						onClick={() => void leave()}
						title={t("space.leave")}
					/>
				)}
				{owner ? (
					<ActionRow
						action={t("space.delete")}
						danger
						hint={t("space.deleteHint")}
						onClick={() => void remove()}
						title={t("space.delete")}
					/>
				) : (
					<SettingRow hint={t("space.deleteOwner")} title={t("space.delete")} />
				)}
				<ErrorText className="px-4 py-3" error={error} />
			</SettingsGroup>
			<Examples />
		</div>
	);
}

/** Kept in the workspace's own settings, so every device and member sees it. */
function IconRow() {
	const { t } = useT();
	const repo = useRepo();
	const settings = repo.get(SETTINGS_ID)?.settings;
	// not in sync yet: a change now would count as the workspace being set up
	if (!settings) return null;
	const Icon = spaceIcon(settings.icon);
	return (
		<SettingRow
			control={
				<Popover
					align="right"
					trigger={(p) => (
						<Button variant="outline" {...p} aria-label={t("space.icon")} className="gap-2">
							<Icon size={16} /> {t("type.lookChange")}
						</Button>
					)}
				>
					{(close) => (
						<div className="w-72 p-1">
							<IconGrid
								onPick={(icon) => {
									repo.change(SETTINGS_ID, (doc) => setSettings(doc, { icon }));
									close();
								}}
								value={settings.icon ?? DEFAULT_SPACE_ICON}
							/>
						</div>
					)}
				</Popover>
			}
			hint={t("space.iconHint")}
			title={t("space.icon")}
		/>
	);
}
