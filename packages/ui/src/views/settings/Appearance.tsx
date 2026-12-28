import { ENDONYMS, LANGS } from "@orbis/core/i18n";
import { setLang, useT } from "../../i18n";
import { setTheme, useTheme } from "../../theme";
import { SegRow, SettingsGroup, SwitchRow } from "../../ui/SettingRows";
import { setTreeLines, useTreeLines } from "../../ui/tree-lines";

export function Appearance() {
	const { t, lang } = useT();
	const theme = useTheme();
	const treeLines = useTreeLines();
	return (
		<SettingsGroup title={t("settings.section.appearance")}>
			<SegRow
				onChange={setLang}
				options={LANGS.map((language) => ({ value: language, label: ENDONYMS[language] }))}
				title={t("settings.language")}
				value={lang}
			/>
			<SegRow
				onChange={setTheme}
				options={(["system", "light", "dark"] as const).map((choice) => ({
					value: choice,
					label: t(`theme.${choice}`),
				}))}
				title={t("settings.theme")}
				value={theme.choice}
			/>
			<SwitchRow checked={treeLines} onChange={setTreeLines} title={t("settings.treeLines")} />
		</SettingsGroup>
	);
}
