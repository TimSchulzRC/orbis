import { useState } from "react";
import { isLocal, placeOf, useAccounts } from "../../accounts";
import { useT } from "../../i18n";
import { desktop } from "../../platform";
import { NewSpaceDialog } from "../../ui/NewSpace";
import { SettingsGroup } from "../../ui/SettingRows";
import { openSpaceSettings } from "../../ui/settings-open";
import { AddRow, PageRow } from "./rows";

export function Workspaces() {
	const { t } = useT();
	const { spaces, remotes } = useAccounts();
	const [creating, setCreating] = useState(false);
	// which server each one lies on: in a browser only once there is more than one
	const servers = !!desktop || remotes.length > 0;
	return (
		<SettingsGroup hint={t("settings.workspacesHint")} title={t("settings.workspaces")}>
			{spaces.map((space) => (
				<PageRow key={space.id} name={space.name} onClick={() => openSpaceSettings(space.id)}>
					{servers && (
						<span className="min-w-0 truncate text-xs text-muted-foreground">
							{placeOf(space, t)}
						</span>
					)}
					{!isLocal(space) && (
						<span className="shrink-0 text-xs text-muted-foreground">
							{t(`space.role.${space.role}`)}
						</span>
					)}
				</PageRow>
			))}
			<AddRow label={t("space.new")} onClick={() => setCreating(true)} />
			{creating && <NewSpaceDialog onClose={() => setCreating(false)} />}
		</SettingsGroup>
	);
}
