// Settings › Dictation, in the desktop app on a Mac that can (apps/desktop/src/dictation.ts): on and
// off, the shortcut (pressed, not picked), the language, the microphone, tidying, starting with the
// Mac; and "History": what was dictated, to copy again. The menu bar has most of it while dictation
// is on; both change the one set of settings the desktop app keeps.

import {
	HISTORY_SIZE,
	languageName,
	languageNames,
	microphoneChoices,
	shortcutLabel,
} from "@orbis/core/dictation";
import { fmtDateTime, fmtRelative } from "@orbis/core/i18n";
import { Trash2, XIcon } from "lucide-react";
import { useEffect, useState } from "react";
import { Button } from "../../components/ui/button";
import { useT } from "../../i18n";
import type { DictationBridge, DictationPatch } from "../../platform";
import { CopyButton } from "../../ui/CopyButton";
import { confirmAction } from "../../ui/feedback";
import { IconButton, SectionAction } from "../../ui/primitives";
import { SelectRow, SettingRow, SettingsGroup, SwitchRow } from "../../ui/SettingRows";

/** What the desktop app keeps: read once, then whatever it reports. */
function useReported<V>(
	read: () => Promise<V>,
	onChange: (listener: (v: V) => void) => () => void,
) {
	const [value, setValue] = useState<V | null>(null);
	useEffect(() => {
		void read().then(setValue);
		return onChange(setValue);
	}, [read, onChange]);
	return [value, setValue] as const;
}

/** The state of dictation (null until known), and changing its settings. */
export function useDictation(bridge: DictationBridge) {
	const [status, setStatus] = useReported(bridge.status, bridge.onStatus);
	const set = (patch: DictationPatch) => void bridge.set(patch).then(setStatus);
	return [status, set] as const;
}

export function DictationSettings({ bridge }: { bridge: DictationBridge }) {
	const { t, lang } = useT();
	const [s, set] = useDictation(bridge);
	const [languages, setLanguages] = useState<string[]>([]);
	useEffect(() => void bridge.languages().then(setLanguages), [bridge]);
	if (!s) return null;
	const missing = s.enabled && (s.accessibility === false || s.microphoneAllowed === false);
	const shortcut = shortcutLabel(s.shortcut, t);
	const microphones = microphoneChoices(s.microphone, s.microphones, t);
	const state = s.error
		? t(`dictation.error.${s.error}`)
		: t(`dictation.state.${s.state}`, { key: shortcut });

	return (
		<SettingsGroup title={t("dictation.title")}>
			<SwitchRow
				checked={s.enabled}
				hint={
					<>
						{t("dictation.hint")}
						{s.enabled && !missing && (
							<span className="mt-1 block font-medium text-foreground" role="status">
								{state}
							</span>
						)}
					</>
				}
				onChange={(enabled) => set({ enabled })}
				title={t("dictation.enable")}
			/>
			{missing && (
				<SettingRow
					control={
						<Button onClick={() => bridge.grant()} variant="outline">
							{t("dictation.grant")}
						</Button>
					}
					hint={s.accessibility === false ? t("dictation.needsAccessibilityHint") : undefined}
					title={
						s.accessibility === false
							? t("dictation.needsAccessibility")
							: t("dictation.needsMicrophone")
					}
				/>
			)}
			{s.enabled && (
				<>
					<SettingRow
						control={
							<>
								<kbd
									aria-label={t("dictation.shortcut")}
									className="rounded-md border border-line bg-bg px-2 py-1 font-sans text-sm"
								>
									{s.recording ? t("dictation.pressShortcut") : shortcut}
								</kbd>
								<Button
									disabled={s.recording || s.accessibility !== true}
									onClick={() => bridge.recordShortcut()}
									variant="outline"
								>
									{t("dictation.change")}
								</Button>
							</>
						}
						hint={t("dictation.shortcutHint")}
						title={t("dictation.shortcut")}
					/>
					<SelectRow
						className="tap-row pr-2"
						hint={t("dictation.languageHint")}
						onChange={(tag) => set({ lang: tag || null })}
						options={[
							{ value: "", label: t("dictation.languageApp", { name: languageName(lang, lang) }) },
							...languageNames(languages, lang).map(({ tag, name }) => ({
								value: tag,
								label: name,
							})),
						]}
						title={t("dictation.language")}
						value={s.lang ?? ""}
					/>
					<SelectRow
						className="tap-row max-w-64 pr-2"
						hint={t("dictation.microphoneHint")}
						onChange={(id) =>
							set({
								microphone: microphones.find((c) => c.microphone?.id === id)?.microphone ?? null,
							})
						}
						options={microphones.map(({ microphone, label }) => ({
							value: microphone?.id ?? "",
							label,
						}))}
						title={t("dictation.microphone")}
						value={s.microphone?.id ?? ""}
					/>
					<SwitchRow
						checked={s.clean && s.canClean !== false}
						disabled={s.canClean === false}
						hint={s.canClean === false ? t("dictation.cleanUnavailable") : t("dictation.cleanHint")}
						onChange={(clean) => set({ clean })}
						title={t("dictation.clean")}
					/>
					{s.login !== null && (
						<SwitchRow
							checked={s.login}
							hint={t("dictation.loginHint")}
							onChange={(login) => set({ login })}
							title={t("dictation.login")}
						/>
					)}
				</>
			)}
		</SettingsGroup>
	);
}

/**
 * What was dictated, newest first, each with a button that copies it: for a text that went
 * nowhere (no text field in front). Kept on this Mac by the desktop app.
 */
export function DictationHistory({ bridge }: { bridge: DictationBridge }) {
	const { t, lang } = useT();
	const [history, setHistory] = useReported(bridge.history, bridge.onHistory);
	if (!history) return null;
	const forget = (at?: number) => void bridge.forget(at).then(setHistory);
	const clear = async () => {
		const yes = await confirmAction({
			title: t("dictation.clearHistoryConfirm"),
			body: t("dictation.clearHistoryHint"),
			yes: t("dictation.clearHistory"),
			danger: true,
		});
		if (yes) forget();
	};
	return (
		<SettingsGroup
			action={
				history.length > 0 && (
					<SectionAction icon={Trash2} onClick={clear}>
						{t("dictation.clearHistory")}
					</SectionAction>
				)
			}
			hint={t("dictation.historyHint", { count: HISTORY_SIZE })}
			title={t("dictation.history")}
		>
			{history.length === 0 ? (
				<p className="px-4 py-6 text-center text-sm text-muted-foreground">
					{t("dictation.historyEmpty")}
				</p>
			) : (
				<ul aria-label={t("dictation.history")} className="divide-y divide-line">
					{history.map((entry) => (
						<li className="group flex items-start gap-2 py-2.5 pr-2 pl-4" key={entry.at}>
							<div className="min-w-0 flex-1 py-1">
								<p className="whitespace-pre-wrap break-words text-sm select-text">{entry.text}</p>
								<time
									className="mt-1 block text-xs text-muted-foreground"
									dateTime={new Date(entry.at).toISOString()}
									title={fmtDateTime(lang, entry.at)}
								>
									{fmtRelative(lang, entry.at)}
								</time>
							</div>
							<div className="flex shrink-0 items-center">
								<CopyButton text={entry.text} />
								<IconButton
									icon={XIcon}
									iconSize={14}
									label={t("dictation.forget")}
									onClick={() => forget(entry.at)}
									size="sm"
								/>
							</div>
						</li>
					))}
				</ul>
			)}
		</SettingsGroup>
	);
}
