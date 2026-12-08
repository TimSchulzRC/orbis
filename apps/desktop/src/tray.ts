// The menu in the menu bar while dictation is on: how it is doing, its settings at hand (the
// language and the microphone above all, to switch them between two dictations), and the app
// itself. Built as a
// template, so the tests can read it without Electron.

import {
	languageName,
	languageNames,
	microphoneChoices,
	shortcutLabel,
} from "@orbis/core/dictation";
import type { T } from "@orbis/core/i18n";
import type { DictationPatch, DictationStatus } from "@orbis/ui/platform";
import type { MenuItemConstructorOptions } from "electron";

export interface TrayActions {
	set(patch: DictationPatch): void;
	grant(): void;
	toggle(): void;
	/** The next keys pressed become the shortcut. */
	record(): void;
	copyLast?: () => void;
	/** The app's settings at one of dictation's sections. */
	settings(section: "dictionary" | "history"): void;
	open(): void;
	quit(): void;
}

/** What the first line says: the state, or what is missing. */
export function trayStatus(s: DictationStatus, t: T): string {
	if (s.error) return t(`dictation.error.${s.error}`);
	if (s.accessibility === false) return t("dictation.needsAccessibility");
	if (s.microphoneAllowed === false) return t("dictation.needsMicrophone");
	if (s.recording) return t("dictation.pressShortcut");
	return t(`dictation.state.${s.state}`, { key: shortcutLabel(s.shortcut, t) });
}

export function trayMenu(
	s: DictationStatus,
	languages: string[],
	ui: string,
	t: T,
	act: TrayActions,
): MenuItemConstructorOptions[] {
	const listening = s.state === "listening" || s.state === "processing";
	const missing = s.accessibility === false || s.microphoneAllowed === false;
	return [
		{ label: trayStatus(s, t), enabled: false },
		...(missing
			? [{ label: t("dictation.grant"), click: () => act.grant() } as MenuItemConstructorOptions]
			: []),
		{
			label: listening ? t("dictation.stop") : t("dictation.start"),
			enabled: s.state === "ready" || listening,
			click: () => act.toggle(),
		},
		...(act.copyLast
			? [{ label: t("dictation.copyLast"), click: act.copyLast } as MenuItemConstructorOptions]
			: []),
		{ label: t("dictation.historyMenu"), click: () => act.settings("history") },
		{ type: "separator" },
		// the picks are checkboxes, not radio items: a separator would split them into two radio
		// groups, and Electron checks the first item of a group with none checked
		{
			label: t("dictation.language"),
			submenu: [
				{
					label: t("dictation.languageApp", { name: languageName(ui, ui) }),
					type: "checkbox",
					checked: s.lang === null,
					click: () => act.set({ lang: null }),
				},
				{ type: "separator" },
				...languageNames(languages, ui).map(
					({ tag, name }): MenuItemConstructorOptions => ({
						label: name,
						type: "checkbox",
						checked: s.lang === tag,
						click: () => act.set({ lang: tag }),
					}),
				),
			],
		},
		{
			label: t("dictation.microphone"),
			submenu: microphoneChoices(s.microphone, s.microphones, t).flatMap(
				({ microphone, label }): MenuItemConstructorOptions[] => {
					const item: MenuItemConstructorOptions = {
						label,
						type: "checkbox",
						checked: s.microphone?.id === microphone?.id,
						click: () => act.set({ microphone }),
					};
					// the Mac's own first, set apart from the ones to pick
					return microphone ? [item] : [item, { type: "separator" }];
				},
			),
		},
		{
			label: t("dictation.changeShortcut", { key: shortcutLabel(s.shortcut, t) }),
			enabled: s.accessibility === true && !s.recording,
			click: () => act.record(),
		},
		{ label: t("dictation.dictionaryMenu"), click: () => act.settings("dictionary") },
		{
			label: t("dictation.clean"),
			type: "checkbox",
			checked: s.clean,
			enabled: s.canClean !== false,
			click: () => act.set({ clean: !s.clean }),
		},
		...(s.login === null
			? []
			: [
					{
						label: t("dictation.login"),
						type: "checkbox",
						checked: s.login,
						click: () => act.set({ login: !s.login }),
					} as MenuItemConstructorOptions,
				]),
		{ type: "separator" },
		{ label: t("menubar.open"), click: () => act.open() },
		{ label: t("dictation.turnOff"), click: () => act.set({ enabled: false }) },
		{ label: t("menubar.quit"), click: () => act.quit() },
	];
}
