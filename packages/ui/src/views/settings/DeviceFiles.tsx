import { fmtBytes } from "@orbis/core/i18n";
import { useAccounts } from "../../accounts";
import { useT } from "../../i18n";
import { SegRow, SettingsGroup } from "../../ui/SettingRows";
import { useFileStores } from "../../ui/Spaces";

/** Which files this device keeps: one choice for all its workspaces. */
export function DeviceFiles() {
	const { t, lang } = useT();
	const { spaces } = useAccounts();
	const all = useFileStores(spaces.map((space) => space.id));
	const mode = all[0]?.mode ?? "online";
	const sum = (field: "originals" | "total" | "bytes" | "downloading" | "uploading") =>
		all.reduce((n, files) => n + files.status[field], 0);
	const setMode = (next: "online" | "local") => {
		for (const files of all) {
			files.setMode(next);
			if (next === "online") void files.dropOriginals();
		}
	};
	const status = [
		t("settings.filesStatus", {
			local: sum("originals"),
			total: sum("total"),
			size: fmtBytes(lang, sum("bytes")),
		}),
		sum("downloading") > 0 && t("settings.downloading", { count: sum("downloading") }),
		sum("uploading") > 0 && t("settings.uploading", { count: sum("uploading") }),
	]
		.filter(Boolean)
		.join(" · ");
	return (
		<SettingsGroup title={t("settings.files")}>
			<SegRow
				hint={t(`settings.mode.${mode}Hint`)}
				onChange={setMode}
				options={(["online", "local"] as const).map((m) => ({
					value: m,
					label: t(`settings.mode.${m}`),
				}))}
				title={t("settings.originals")}
				value={mode}
			>
				<Meter share={sum("total") ? sum("originals") / sum("total") : 0} status={status} />
			</SegRow>
		</SettingsGroup>
	);
}

function Meter({ share, status }: { share: number; status: string }) {
	const { t } = useT();
	return (
		<div className="space-y-1.5">
			<div className="flex items-baseline justify-between gap-3 text-xs">
				<span className="text-muted-foreground">{t("settings.onDevice")}</span>
				<span className="tabular-nums text-muted-foreground">{status}</span>
			</div>
			<div
				aria-label={t("settings.onDevice")}
				aria-valuemax={100}
				aria-valuemin={0}
				aria-valuenow={Math.round(share * 100)}
				className="h-1 overflow-hidden rounded-full bg-surface-2 dark:bg-hover"
				role="progressbar"
			>
				<div
					className="h-full rounded-full bg-foreground/60 transition-[width]"
					style={{ width: `${share * 100}%` }}
				/>
			</div>
		</div>
	);
}
