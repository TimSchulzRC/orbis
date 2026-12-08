// Settings › Dictation, in the desktop app on a Mac that can (apps/desktop/src/dictation.ts), in
// three sections: "General" (on and off, the shortcut – pressed, not picked –, the language, the
// microphone, tidying, starting with the Mac), "Dictionary" (the words, and learning them from
// corrections) and "History" (what was dictated, to copy again). The menu bar has most of it while
// dictation is on; both change the one set of settings the desktop app keeps.

import {
	type DictationEntry,
	type DictationWord,
	HISTORY_SIZE,
	languageName,
	languageNames,
	microphoneChoices,
	readWords,
	shortcutLabel,
} from "@orbis/core/dictation";
import { fmtDateTime, fmtRelative } from "@orbis/core/i18n";
import { PlusIcon, Trash2, XIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Button } from "../components/ui/button";
import { Input } from "../components/ui/input";
import { NativeSelect } from "../components/ui/native-select";
import { Switch } from "../components/ui/switch";
import { useT } from "../i18n";
import { cn } from "../lib/utils";
import {
	type DictationBridge,
	type DictationPatch,
	type DictationStatus,
	desktop,
} from "../platform";
import { CopyButton } from "../ui/CopyButton";
import { confirmAction } from "../ui/feedback";
import { IconButton, SectionAction } from "../ui/primitives";
import { SettingRow, SettingsGroup } from "../ui/SettingRows";

function useDictation(bridge: DictationBridge) {
	const [status, setStatus] = useState<DictationStatus | null>(null);
	const [languages, setLanguages] = useState<string[]>([]);
	useEffect(() => {
		let gone = false;
		const off = bridge.onStatus(setStatus);
		void bridge.status().then((s) => !gone && setStatus(s));
		void bridge.languages().then((l) => !gone && setLanguages(l));
		return () => {
			gone = true;
			off();
		};
	}, [bridge]);
	return { status, setStatus, languages };
}

export function DictationGroup() {
	const bridge = desktop?.dictation;
	return bridge ? <DictationSettings bridge={bridge} /> : null;
}

export function DictionaryGroup() {
	const bridge = desktop?.dictation;
	return bridge ? <DictionarySettings bridge={bridge} /> : null;
}

export function DictationHistoryGroup() {
	const bridge = desktop?.dictation;
	return bridge ? <DictationHistory bridge={bridge} /> : null;
}

/** The group for `bridge`; exported for the tests. */
export function DictationSettings({ bridge }: { bridge: DictationBridge }) {
	const { t, lang } = useT();
	const { status: s, setStatus, languages } = useDictation(bridge);
	if (!s) return null;
	const set = (patch: DictationPatch) => void bridge.set(patch).then(setStatus);
	const missing = s.enabled && (s.accessibility === false || s.microphoneAllowed === false);
	const shortcut = shortcutLabel(s.shortcut, t);
	const microphones = microphoneChoices(s.microphone, s.microphones, t);
	const state = s.error
		? t(`dictation.error.${s.error}`)
		: t(`dictation.state.${s.state}`, { key: shortcut });

	return (
		<SettingsGroup title={t("dictation.title")}>
			<SettingRow
				control={
					<Switch
						aria-label={t("dictation.enable")}
						checked={s.enabled}
						onCheckedChange={(on) => set({ enabled: on === true })}
					/>
				}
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
					<SettingRow
						control={
							<NativeSelect
								aria-label={t("dictation.language")}
								className="tap-row rounded-md border border-line bg-bg px-2 py-1 text-sm"
								onChange={(e) => set({ lang: e.target.value || null })}
								value={s.lang ?? ""}
							>
								<option value="">
									{t("dictation.languageApp", { name: languageName(lang, lang) })}
								</option>
								{languageNames(languages, lang).map(({ tag, name }) => (
									<option key={tag} value={tag}>
										{name}
									</option>
								))}
							</NativeSelect>
						}
						hint={t("dictation.languageHint")}
						title={t("dictation.language")}
					/>
					<SettingRow
						control={
							<NativeSelect
								aria-label={t("dictation.microphone")}
								className="tap-row max-w-64 rounded-md border border-line bg-bg px-2 py-1 text-sm"
								onChange={(e) =>
									set({
										microphone:
											microphones.find((c) => c.microphone?.id === e.target.value)?.microphone ??
											null,
									})
								}
								value={s.microphone?.id ?? ""}
							>
								{microphones.map(({ microphone, label }) => (
									<option key={microphone?.id ?? ""} value={microphone?.id ?? ""}>
										{label}
									</option>
								))}
							</NativeSelect>
						}
						hint={t("dictation.microphoneHint")}
						title={t("dictation.microphone")}
					/>
					<SettingRow
						control={
							<Switch
								aria-label={t("dictation.clean")}
								checked={s.clean && s.canClean !== false}
								disabled={s.canClean === false}
								onCheckedChange={(on) => set({ clean: on === true })}
							/>
						}
						hint={s.canClean === false ? t("dictation.cleanUnavailable") : t("dictation.cleanHint")}
						title={t("dictation.clean")}
					/>
					{s.login !== null && (
						<SettingRow
							control={
								<Switch
									aria-label={t("dictation.login")}
									checked={s.login}
									onCheckedChange={(on) => set({ login: on === true })}
								/>
							}
							hint={t("dictation.loginHint")}
							title={t("dictation.login")}
						/>
					)}
				</>
			)}
		</SettingsGroup>
	);
}

/**
 * The dictionary and learning from corrections: they count whether dictation is on or not (the
 * words are kept for when it is). Exported for the tests.
 */
export function DictionarySettings({ bridge }: { bridge: DictationBridge }) {
	const { t } = useT();
	const { status: s, setStatus } = useDictation(bridge);
	if (!s) return null;
	const set = (patch: DictationPatch) => void bridge.set(patch).then(setStatus);
	return (
		<SettingsGroup title={t("dictation.dictionary")}>
			<SettingRow
				control={
					<Switch
						aria-label={t("dictation.learn")}
						checked={s.learn}
						onCheckedChange={(on) => set({ learn: on === true })}
					/>
				}
				hint={t("dictation.learnHint")}
				title={t("dictation.learn")}
			/>
			<SettingRow hint={t("dictation.dictionaryHint")} title={t("dictation.words")}>
				<Dictionary onChange={(words) => set({ words })} words={s.words} />
			</SettingRow>
		</SettingsGroup>
	);
}

/**
 * What was dictated, newest first, each with a button that copies it: for a text that went
 * nowhere (no text field in front). Kept on this Mac by the desktop app. Exported for the tests.
 */
export function DictationHistory({ bridge }: { bridge: DictationBridge }) {
	const { t, lang } = useT();
	const [history, setHistory] = useState<DictationEntry[] | null>(null);
	useEffect(() => {
		let gone = false;
		const off = bridge.onHistory(setHistory);
		void bridge.history().then((h) => !gone && setHistory(h));
		return () => {
			gone = true;
			off();
		};
	}, [bridge]);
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
								<CopyButton label={t("dictation.copy")} text={entry.text} />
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

/** A spelling as typed: "See Burger, Seeburg" becomes two. */
const splitHeard = (text: string) =>
	text
		.split(",")
		.map((h) => h.trim())
		.filter(Boolean);

/**
 * The dictionary: a field to add a word as it is spelled, then one row per word. What the
 * recognition writes instead stays folded away until it is wanted (or already there). Edited in a
 * draft; a row goes to the desktop app when it is left (or with Enter), an emptied one goes away.
 */
function Dictionary({
	words,
	onChange,
}: {
	words: DictationWord[];
	onChange: (words: DictationWord[]) => void;
}) {
	const { t } = useT();
	const asRows = (list: DictationWord[]) =>
		list.map((w) => ({ word: w.word, heard: w.heard.join(", "), learned: !!w.learned }));
	const [rows, setRows] = useState(() => asRows(words));
	const [adding, setAdding] = useState("");
	/** The row whose "recognized as" field is open. */
	const [open, setOpen] = useState<number | null>(null);
	// what the desktop app keeps replaces the draft when it comes from elsewhere (a learned word,
	// the menu bar), not when it is the row just saved: that would undo what is typed meanwhile
	const key = JSON.stringify(words);
	const saved = useRef(key);
	// biome-ignore lint/correctness/useExhaustiveDependencies: `key` stands for `words`
	useEffect(() => {
		if (key !== saved.current) setRows(asRows(words));
		saved.current = key;
	}, [key]);

	const save = (next = rows) => {
		const kept = next.filter((r) => r.word.trim());
		if (kept.length !== next.length) {
			setRows(kept);
			setOpen(null);
		}
		const list = readWords(
			kept.map((r) => ({ word: r.word, heard: splitHeard(r.heard), learned: r.learned })),
		);
		const json = JSON.stringify(list);
		if (json === saved.current) return;
		saved.current = json;
		onChange(list);
	};
	const add = () => {
		const word = adding.trim();
		if (!word) return;
		setAdding("");
		// a word that is there already stays one row (readWords merges it)
		if (rows.some((r) => r.word.trim().toLowerCase() === word.toLowerCase())) return;
		const next = [...rows, { word, heard: "", learned: false }];
		setRows(next);
		save(next);
	};
	const edit = (i: number, field: "word" | "heard", value: string) =>
		setRows((all) => all.map((r, j) => (j === i ? { ...r, [field]: value, learned: false } : r)));
	const remove = (i: number) => {
		const next = rows.filter((_, j) => j !== i);
		setRows(next);
		setOpen(null);
		save(next);
	};
	const enter = (e: React.KeyboardEvent) => {
		if (e.key === "Enter") (e.target as HTMLInputElement).blur();
	};

	return (
		<div className="space-y-2">
			<div className="flex items-center gap-2">
				<Input
					aria-label={t("dictation.addWord")}
					className="h-8 min-w-0 flex-1"
					onChange={(e) => setAdding(e.target.value)}
					onKeyDown={(e) => {
						if (e.key === "Enter") add();
					}}
					placeholder={t("dictation.wordPlaceholder")}
					value={adding}
				/>
				<Button disabled={!adding.trim()} onClick={add} variant="outline">
					<PlusIcon size={14} /> {t("dictation.add")}
				</Button>
			</div>
			{rows.map((row, i) => {
				const heard = splitHeard(row.heard);
				return (
					// biome-ignore lint/suspicious/noArrayIndexKey: rows have no id; their word is being typed
					<div className="space-y-1" key={i}>
						<div className="group flex items-center gap-2">
							<Input
								aria-label={t("dictation.word")}
								className="h-8 min-w-0 flex-1"
								onBlur={() => save()}
								onChange={(e) => edit(i, "word", e.target.value)}
								onKeyDown={enter}
								value={row.word}
							/>
							{/* a column of its own, so the words line up */}
							<div className="flex w-52 shrink-0 items-center justify-end gap-2 text-xs text-muted-foreground">
								{open !== i && (
									// what it replaces; without any, only under the pointer (or the keyboard's focus)
									<button
										className={cn(
											"min-w-0 truncate hover:text-foreground",
											!heard.length &&
												"opacity-0 group-hover:opacity-100 focus-visible:opacity-100",
										)}
										onClick={() => setOpen(i)}
										type="button"
									>
										{heard.length
											? t("dictation.heardList", { heard: heard.join(", ") })
											: t("dictation.heardAdd")}
									</button>
								)}
								{row.learned && <span className="shrink-0">{t("dictation.learned")}</span>}
							</div>
							<Button
								aria-label={t("dictation.removeWord", { word: row.word })}
								className="w-8 px-0"
								onClick={() => remove(i)}
								variant="ghost"
							>
								<XIcon size={14} />
							</Button>
						</div>
						{open === i && (
							<Input
								aria-label={t("dictation.heard")}
								autoFocus
								className="h-8"
								onBlur={() => {
									setOpen(null);
									save();
								}}
								onChange={(e) => edit(i, "heard", e.target.value)}
								onKeyDown={enter}
								placeholder={t("dictation.heardPlaceholder")}
								value={row.heard}
							/>
						)}
					</div>
				);
			})}
		</div>
	);
}
