// Recording a meeting (../meeting.ts): the sidebar's row starts it (its language chip in one
// language, for that one) and, while it runs, shows how long, in which language, what is being
// said, and the button to end it. Without the sidebar a small pill in the top row does the same.
// The settings choose the languages, the workspace and whether calls are noticed; a note with its
// recording can be transcribed again. Only in the desktop app on a Mac that can (platform.ts:
// meeting).

import { clock } from "@orbis/core/meeting";
import { Mic, Square, X } from "lucide-react";
import { useEffect, useState } from "react";
import { useAccounts } from "../accounts";
import { Checkbox } from "../components/ui/checkbox";
import { NativeSelect } from "../components/ui/native-select";
import { openItem } from "../hooks";
import { useT } from "../i18n";
import { cn } from "../lib/utils";
import {
	autoLang,
	autoLanguages,
	canRecordMeetings,
	detectCalls,
	MAX_LANGUAGES,
	type MeetingState,
	meetingLanguages,
	setDetectCalls,
	setMeetingSettings,
	startMeeting,
	stopMeeting,
	transcribeAgain,
	useMeeting,
	useMeetingSettings,
} from "../meeting";
import { Button, Dialog, IconButton, MenuItem, Popover } from "./primitives";
import { SettingRow, SettingsGroup } from "./SettingRows";

/** Seconds since `since`, counting on. */
function useElapsed(since?: number) {
	const [now, setNow] = useState(Date.now);
	useEffect(() => {
		if (!since) return;
		const timer = setInterval(() => setNow(Date.now()), 1000);
		return () => clearInterval(timer);
	}, [since]);
	return since ? (now - since) / 1000 : 0;
}

function useStatus(m: MeetingState): string {
	const { t } = useT();
	const elapsed = useElapsed(m.phase === "recording" ? m.since : undefined);
	switch (m.phase) {
		case "starting":
			return t("meeting.starting");
		case "preparing":
			return t("meeting.preparing");
		case "recording":
			return t("meeting.recording", { time: clock(elapsed) });
		case "stopping":
			return t("meeting.stopping");
		case "transcribing":
			return m.progress?.total
				? t("meeting.transcribingPercent", {
						percent: Math.round((100 * m.progress.done) / m.progress.total),
					})
				: t("meeting.transcribing");
		case "summarizing":
			return m.progress && m.progress.total > 1
				? t("meeting.summarizingPart", {
						part: m.progress.done + 1,
						total: m.progress.total,
					})
				: t("meeting.summarizing");
		default:
			return "";
	}
}

const Dot = ({ on }: { on: boolean }) => (
	<span
		aria-hidden
		className={cn(
			"inline-block size-2 shrink-0 rounded-full",
			on ? "animate-pulse bg-danger" : "bg-muted-foreground",
		)}
	/>
);

const openNote = (m: MeetingState) => m.id && openItem(m.id, { space: m.space });

/** "Deutsch (Schweiz)" for "de-CH", in the app's language `lang`. */
export function languageName(code: string, lang: string) {
	try {
		return new Intl.DisplayNames([lang], { type: "language" }).of(code) ?? code;
	} catch {
		return code;
	}
}

/** The languages this Mac records in (BCP 47). */
function useLanguageCodes() {
	const [codes, setCodes] = useState<string[]>([]);
	useEffect(() => {
		let on = true;
		void meetingLanguages().then((l) => on && setCodes(l));
		return () => {
			on = false;
		};
	}, []);
	return codes;
}

/** By name, without `except`. */
function byName(codes: string[], except: string[], lang: string) {
	return codes
		.filter((code) => !except.includes(code))
		.map((code) => ({ code, name: languageName(code, lang) }))
		.toSorted((a, b) => a.name.localeCompare(b.name, lang));
}

/** "Automatic (German, English)": finding out among the languages for meetings. */
function useAutoName() {
	const { t, lang } = useT();
	useMeetingSettings();
	const names = autoLanguages().map((l) => languageName(l, lang));
	return t("meeting.auto", { names: names.join(", ") });
}

/** "DE" for "de-DE"; "Auto" while found out. */
const short = (code: string) => code.split("-")[0]!;

/** The language the next meeting is recorded in; picking one records this one in it. */
function LanguageChip() {
	const { t, lang } = useT();
	const chosen = useMeetingSettings();
	const auto = useAutoName();
	const name = chosen.lang ? languageName(chosen.lang, lang) : auto;
	const others = byName(useLanguageCodes(), chosen.lang ? [chosen.lang] : [], lang);
	return (
		<Popover
			align="right"
			trigger={(p) => (
				<Button
					{...p}
					aria-label={t("meeting.language", { name })}
					className={cn(
						"mr-1 shrink-0 rounded px-1.5 py-0.5 text-[11px] font-medium text-muted-foreground hover:bg-hover hover:text-fg",
						chosen.lang && "uppercase",
					)}
					title={t("meeting.language", { name })}
					variant="plain"
				>
					{chosen.lang ? short(chosen.lang) : t("meeting.autoShort")}
				</Button>
			)}
		>
			{(close) => (
				<>
					<p className="px-2.5 pb-1 pt-1.5 text-xs text-muted-foreground">{t("meeting.startIn")}</p>
					{[
						{ code: autoLang(), name: auto, active: !chosen.lang },
						...(chosen.lang ? [{ code: chosen.lang, name, active: true }] : []),
						...others.map((l) => ({ ...l, active: false })),
					].map((l) => (
						<MenuItem
							active={l.active}
							key={l.code}
							onClick={() => {
								close();
								void startMeeting(l.code);
							}}
						>
							{l.name}
						</MenuItem>
					))}
				</>
			)}
		</Popover>
	);
}

/** Whether calls are noticed (kept by the desktop app). */
function useDetectCalls() {
	const [on, setOn] = useState<boolean | null>(null);
	useEffect(() => {
		void detectCalls().then(setOn);
	}, []);
	return [
		on,
		(next: boolean) => {
			setOn(next);
			void setDetectCalls(next);
		},
	] as const;
}

const select = "tap-row rounded-md border border-line bg-bg px-2 py-1 text-sm";

/** The languages a meeting's is found out among: removed with their ×, added from the list. */
function AutoLanguages({ codes }: { codes: string[] }) {
	const { t, lang } = useT();
	const chosen = autoLanguages();
	const set = (next: string[]) => setMeetingSettings({ languages: next });
	return (
		<div className="flex flex-wrap items-center gap-1.5">
			{chosen.map((code) => (
				<span
					className="inline-flex items-center gap-1 rounded-full border border-line py-0.5 pl-2 pr-1 text-xs"
					key={code}
				>
					{languageName(code, lang)}
					{chosen.length > 1 && (
						<IconButton
							icon={X}
							iconSize={12}
							label={t("settings.meetingLanguagesRemove", { name: languageName(code, lang) })}
							onClick={() => set(chosen.filter((c) => c !== code))}
							size="sm"
						/>
					)}
				</span>
			))}
			{chosen.length < MAX_LANGUAGES && (
				<NativeSelect
					aria-label={t("settings.meetingLanguagesAdd")}
					className={select}
					onChange={(e) => e.target.value && set([...chosen, e.target.value])}
					value=""
				>
					<option value="">{t("settings.meetingLanguagesAdd")}</option>
					{byName(codes, chosen, lang).map((l) => (
						<option key={l.code} value={l.code}>
							{l.name}
						</option>
					))}
				</NativeSelect>
			)}
		</div>
	);
}

/** The settings' group: languages, the workspace notes go to, whether calls are noticed. */
export function MeetingSettingsGroup() {
	const { t, lang } = useT();
	const chosen = useMeetingSettings();
	const { spaces } = useAccounts();
	const codes = useLanguageCodes();
	const auto = useAutoName();
	const [detect, setDetect] = useDetectCalls();
	if (!canRecordMeetings()) return null;
	return (
		<SettingsGroup title={t("settings.meetings")}>
			<SettingRow
				control={
					<NativeSelect
						aria-label={t("settings.meetingLanguage")}
						className={select}
						onChange={(e) => setMeetingSettings({ lang: e.target.value || null })}
						value={chosen.lang ?? ""}
					>
						<option value="">{auto}</option>
						{chosen.lang && <option value={chosen.lang}>{languageName(chosen.lang, lang)}</option>}
						{byName(codes, chosen.lang ? [chosen.lang] : [], lang).map((l) => (
							<option key={l.code} value={l.code}>
								{l.name}
							</option>
						))}
					</NativeSelect>
				}
				hint={t("settings.meetingLanguageHint")}
				title={t("settings.meetingLanguage")}
			>
				{!chosen.lang && <AutoLanguages codes={codes} />}
			</SettingRow>
			<SettingRow
				control={
					<NativeSelect
						aria-label={t("settings.meetingSpace")}
						className={select}
						onChange={(e) => setMeetingSettings({ space: e.target.value || null })}
						value={spaces.some((s) => s.id === chosen.space) ? chosen.space! : ""}
					>
						<option value="">{t("settings.meetingSpaceOpen")}</option>
						{spaces.map((s) => (
							<option key={s.id} value={s.id}>
								{s.name}
							</option>
						))}
					</NativeSelect>
				}
				hint={t("settings.meetingSpaceHint")}
				title={t("settings.meetingSpace")}
			/>
			{detect !== null && (
				<SettingRow
					control={
						<Checkbox
							aria-label={t("settings.meetingCalls")}
							checked={detect}
							className="size-4"
							onCheckedChange={(on) => setDetect(on === true)}
						/>
					}
					hint={t("settings.meetingCallsHint")}
					title={t("settings.meetingCalls")}
				/>
			)}
		</SettingsGroup>
	);
}

/** "Transcribe again": the recording in note `id`, in a language chosen here; its text made anew. */
export function TranscribeDialog({
	space,
	id,
	onClose,
}: {
	space: string;
	id: string;
	onClose: () => void;
}) {
	const { t, lang } = useT();
	const auto = useAutoName();
	const [choice, setChoice] = useState(autoLang());
	const codes = useLanguageCodes();
	return (
		<Dialog onClose={onClose} title={t("meeting.transcribeTitle")}>
			<p className="text-sm text-muted-foreground">{t("meeting.transcribeHint")}</p>
			<NativeSelect
				aria-label={t("settings.meetingLanguage")}
				className={cn(select, "mt-3 w-full")}
				onChange={(e) => setChoice(e.target.value)}
				value={choice}
			>
				<option value={autoLang()}>{auto}</option>
				{byName(codes, [], lang).map((l) => (
					<option key={l.code} value={l.code}>
						{l.name}
					</option>
				))}
			</NativeSelect>
			<div className="mt-4 flex justify-end gap-2">
				<Button onClick={onClose} variant="outline">
					{t("cancel")}
				</Button>
				<Button
					onClick={() => {
						onClose();
						void transcribeAgain(space, id, choice);
					}}
				>
					{t("meeting.transcribe")}
				</Button>
			</div>
		</Dialog>
	);
}

/** The sidebar's row: "Record meeting", or the recording. `rowClass`: the look of its neighbours. */
export function MeetingRow({ rowClass }: { rowClass: string }) {
	const { t, lang } = useT();
	const m = useMeeting();
	const status = useStatus(m);
	if (!canRecordMeetings()) return null;
	if (m.phase === "idle")
		return (
			<div className="flex items-center">
				<Button
					className={cn(rowClass, "min-w-0 flex-1")}
					onClick={() => void startMeeting()}
					variant="plain"
				>
					<Mic size={16} /> {t("meeting.start")}
				</Button>
				<LanguageChip />
			</div>
		);
	return (
		<div className="flex flex-col rounded-md bg-hover" data-meeting={m.phase}>
			<div className="flex items-center">
				<Button
					className={cn(rowClass, "min-w-0 flex-1 bg-transparent text-fg hover:bg-transparent")}
					onClick={() => openNote(m)}
					variant="plain"
				>
					<span className="flex size-4 shrink-0 items-center justify-center">
						<Dot on={m.phase === "recording"} />
					</span>
					<span className="truncate tabular-nums">{status}</span>
					{m.phase === "recording" && (
						<span
							className="text-[11px] font-medium uppercase text-muted-foreground"
							title={m.lang ? languageName(m.lang, lang) : t("meeting.detecting")}
						>
							{m.lang ? short(m.lang) : "…"}
						</span>
					)}
				</Button>
				{m.phase === "recording" && (
					<IconButton
						className="mr-1"
						icon={Square}
						iconSize={14}
						label={t("meeting.stop")}
						onClick={() => void stopMeeting()}
						size="sm"
					/>
				)}
			</div>
			{m.live && (
				// the newest words: the text grows at its end, so it is cut off at its start
				<p className="flex justify-end overflow-hidden whitespace-nowrap pb-1.5 pl-9 pr-2.5 text-xs text-muted-foreground">
					<span>{m.live.slice(-200)}</span>
				</p>
			)}
		</div>
	);
}

/** Without the sidebar: the recording as a pill, only while there is one. */
export function MeetingPill({ className }: { className?: string }) {
	const { t } = useT();
	const m = useMeeting();
	const status = useStatus(m);
	if (m.phase === "idle") return null;
	return (
		<div
			className={cn(
				"flex h-8 items-center gap-1 rounded-full border border-line bg-surface pl-3 pr-1 text-xs",
				className,
			)}
			data-meeting={m.phase}
		>
			<Button
				className="flex items-center gap-2 tabular-nums"
				onClick={() => openNote(m)}
				variant="plain"
			>
				<Dot on={m.phase === "recording"} /> {status}
			</Button>
			{m.phase === "recording" ? (
				<IconButton
					icon={Square}
					iconSize={12}
					label={t("meeting.stop")}
					onClick={() => void stopMeeting()}
					size="sm"
				/>
			) : (
				<span className="w-2" />
			)}
		</div>
	);
}
