import { useT } from "../../i18n";
import { MOD, modName } from "../../lib/platform";
import { Kbd } from "../../ui/primitives";
import { SettingRow, SettingsGroup } from "../../ui/SettingRows";

/** What the keyboard does. App.tsx, the palette and the editor listen for these. */
export function Shortcuts() {
	const { t, lang } = useT();
	const mod = modName(lang);
	const shift = MOD === "⌘" ? "⇧" : t("key.shift");
	const row = (title: string, ...keys: string[]) => (
		<SettingRow
			control={
				<span className="flex gap-1">
					{keys.map((key) => (
						<Kbd key={key}>{key}</Kbd>
					))}
				</span>
			}
			key={title}
			title={title}
		/>
	);
	return (
		<div className="space-y-7">
			<SettingsGroup hint={t("shortcuts.appHint")} title={t("shortcuts.app")}>
				{row(t("nav.search"), mod, "K")}
				{row(t("quick.title"), "N")}
				{row(t("shortcuts.undo"), mod, "Z")}
				{row(t("shortcuts.sidebar"), mod, "B")}
				{row(t("nav.settings"), mod, ",")}
				{row(t("shortcuts.list"), "?")}
			</SettingsGroup>
			<SettingsGroup title={t("shortcuts.text")}>
				{row(t("shortcuts.slash"), "/")}
				{row(t("editor.slash.link"), "[[")}
				{row(t("editor.fmt.bold"), mod, "B")}
				{row(t("editor.fmt.italic"), mod, "I")}
				{row(t("editor.fmt.strike"), mod, shift, "S")}
				{row(t("editor.fmt.code"), mod, "E")}
				{row(t("shortcuts.link"), mod, "K")}
				{row(t("shortcuts.block"), mod, shift, "↑", "↓")}
			</SettingsGroup>
		</div>
	);
}
