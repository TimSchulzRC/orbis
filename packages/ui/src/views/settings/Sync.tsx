import { useSyncedRepo } from "../../hooks";
import { useT } from "../../i18n";
import { Button } from "../../ui/primitives";
import { SettingRow, SettingsGroup } from "../../ui/SettingRows";

/** How a workspace's copy on this device stands to its server. */
export function Sync() {
	const { t } = useT();
	const repo = useSyncedRepo();
	const status = repo.status;
	const ix = repo.index();
	const count = (kind: "note" | "file") => ix.live.filter((item) => item.kind === kind).length;
	return (
		<SettingsGroup title={t("settings.sync")}>
			<SettingRow
				control={
					<span className="text-sm text-muted-foreground">
						{status.online ? t("settings.connected") : t("settings.offline")}
					</span>
				}
				title={t("settings.server")}
			/>
			{status.pending > 0 && (
				<SettingRow
					control={
						<span className="text-sm tabular-nums text-muted-foreground">{status.pending}</span>
					}
					title={t("settings.pending")}
				/>
			)}
			<SettingRow
				hint={t("settings.counts", {
					items: count("note"),
					files: count("file"),
					types: ix.types.size,
				})}
				title={t("settings.onDevice")}
			/>
			<SettingRow
				hint={`${t("settings.position")} #${status.lastSeq}`}
				title={t("settings.advanced")}
			>
				<div className="flex flex-wrap gap-2">
					<Button onClick={() => repo.resetLocal()} variant="outline">
						{t("settings.redownload")}
					</Button>
				</div>
			</SettingRow>
		</SettingsGroup>
	);
}
