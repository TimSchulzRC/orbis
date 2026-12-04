// The menu in the menu bar while dictation is on: how it is doing, its settings at hand (the
// language above all, to switch it between two dictations), and the app itself. Built as a
// template, so the tests can read it without Electron.

import { shortcutLabel } from "@orbis/core/dictation";
import type { T } from "@orbis/core/i18n";
import type { DictationSettings, DictationStatus } from "@orbis/ui/platform";
import type { MenuItemConstructorOptions } from "electron";

export type DictationPatch = Partial<DictationSettings> & { login?: boolean };

export interface TrayActions {
	set(patch: DictationPatch): void;
	grant(): void;
	toggle(): void;
	/** The next keys pressed become the shortcut. */
	record(): void;
	copyLast?: () => void;
	/** The app's settings (the dictionary is there). */
	settings(): void;
	open(): void;
	quit(): void;
}

/** A language's name in the app's language ("Deutsch (Deutschland)"). */
export function languageName(tag: string, ui: string): string {
	try {
		return new Intl.DisplayNames([ui], { type: "language" }).of(tag) ?? tag;
	} catch {
		return tag;
	}
}

/** What the first line says: the state, or what is missing. */
export function trayStatus(s: DictationStatus, t: T): string {
	if (s.error) return t(`dictation.error.${s.error}`);
	if (s.accessibility === false) return t("dictation.needsAccessibility");
	if (s.microphone === false) return t("dictation.needsMicrophone");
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
	const names = languages
		.map((tag) => ({ tag, name: languageName(tag, ui) }))
		.sort((a, b) => a.name.localeCompare(b.name, ui));
	const listening = s.state === "listening" || s.state === "processing";
	const missing = s.accessibility === false || s.microphone === false;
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
		{ type: "separator" },
		{
			label: t("dictation.language"),
			submenu: [
				{
					label: t("dictation.languageApp", { name: languageName(ui, ui) }),
					type: "radio",
					checked: s.lang === null,
					click: () => act.set({ lang: null }),
				},
				{ type: "separator" },
				...names.map(
					({ tag, name }): MenuItemConstructorOptions => ({
						label: name,
						type: "radio",
						checked: s.lang === tag,
						click: () => act.set({ lang: tag }),
					}),
				),
			],
		},
		{
			label: t("dictation.changeShortcut", { key: shortcutLabel(s.shortcut, t) }),
			enabled: s.accessibility === true && !s.recording,
			click: () => act.record(),
		},
		{ label: t("dictation.dictionaryMenu"), click: () => act.settings() },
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
