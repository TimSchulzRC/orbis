import { appName, releasePage } from "@orbis/core/release";
import { useServerInfo } from "../../api";
import { useT } from "../../i18n";
import { ReleaseList } from "../../ui/ReleaseList";
import { SettingRow, SettingsGroup } from "../../ui/SettingRows";
import { useInstalledChanges } from "../../update";

/**
 * Which build the server runs, to tell the dev, nightly and stable instances apart, and in the
 * desktop app what the last update brought.
 */
export function About() {
	const { t } = useT();
	const changes = useInstalledChanges();
	const info = useServerInfo();
	const page = info && releasePage(info.version);
	// "0.0.2 (abc1234)"; a dev build has no version beyond its name
	const build =
		info &&
		[info.version !== "dev" && info.version, info.commit && `(${info.commit})`]
			.filter(Boolean)
			.join(" ");
	return (
		<div className="space-y-7">
			<SettingsGroup title={t("settings.version")}>
				<SettingRow
					control={
						page && (
							<a
								className="text-xs text-link hover:underline"
								href={page}
								rel="noreferrer"
								target="_blank"
							>
								{t("app.releaseNotes")}
							</a>
						)
					}
					hint={build}
					title={info ? appName(info.version) : "Orbis"}
				/>
			</SettingsGroup>
			{changes.length > 0 && (
				<SettingsGroup title={t("settings.lastUpdate")}>
					<div className="space-y-4 px-4 py-3 text-sm">
						<ReleaseList changes={changes} />
					</div>
				</SettingsGroup>
			)}
		</div>
	);
}
