// Recording a meeting (../meeting.ts): the sidebar's row starts it (its language chip in another
// language, for that one) and, while it runs, shows how long, what is being said, and the button
// to end it. Without the sidebar a small pill in the top row does the same. The settings choose
// the language and the workspace for all. Only in the desktop app on a Mac that can (platform.ts:
// meeting).

import { clock } from "@orbis/core/meeting";
import { Mic, Square } from "lucide-react";
import { useEffect, useState } from "react";
import { useAccounts } from "../accounts";
import { NativeSelect } from "../components/ui/native-select";
import { openItem } from "../hooks";
import { useT } from "../i18n";
import { cn } from "../lib/utils";
import {
	canRecordMeetings,
	type MeetingState,
	meetingLang,
	meetingLanguages,
	setMeetingSettings,
	startMeeting,
	stopMeeting,
	useMeeting,
	useMeetingSettings,
} from "../meeting";
import { Button, IconButton, MenuItem, Popover } from "./primitives";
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

/** A language without region ("de", the app's) as the Mac records it: this device's region, else the first. */
function variantOf(code: string, codes: string[]) {
	if (code.includes("-")) return code;
	const region = new Intl.Locale(navigator.language).region;
	return (
		codes.find((c) => c === `${code}-${region}`) ??
		codes.find((c) => c.startsWith(`${code}-`)) ??
		code
	);
}

/** By name, without `except`. */
function byName(codes: string[], except: string, lang: string) {
	return codes
		.filter((code) => code !== except)
		.map((code) => ({ code, name: languageName(code, lang) }))
		.toSorted((a, b) => a.name.localeCompare(b.name, lang));
}

/** The language the next meeting is recorded in; picking another records this one in it. */
function LanguageChip() {
	const { t, lang } = useT();
	useMeetingSettings();
	const codes = useLanguageCodes();
	const current = variantOf(meetingLang(), codes);
	const name = languageName(current, lang);
	const others = byName(codes, current, lang);
	return (
		<Popover
			align="right"
			trigger={(p) => (
				<Button
					{...p}
					aria-label={t("meeting.language", { name })}
					className="mr-1 shrink-0 rounded px-1.5 py-0.5 text-[11px] font-medium uppercase text-muted-foreground hover:bg-hover hover:text-fg"
					title={t("meeting.language", { name })}
					variant="plain"
				>
					{current.split("-")[0]}
				</Button>
			)}
		>
			{(close) => (
				<>
					<p className="px-2.5 pb-1 pt-1.5 text-xs text-muted-foreground">{t("meeting.startIn")}</p>
					{[{ code: current, name }, ...others].map((l) => (
						<MenuItem
							active={l.code === current}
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

/** The settings' group: the language meetings are recorded in and the workspace their notes go to. */
export function MeetingSettingsGroup() {
	const { t, lang } = useT();
	const chosen = useMeetingSettings();
	const { spaces } = useAccounts();
	const languages = byName(useLanguageCodes(), chosen.lang ?? "", lang);
	const select = "tap-row rounded-md border border-line bg-bg px-2 py-1 text-sm";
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
						<option value="">
							{t("settings.meetingLanguageApp", { name: languageName(lang, lang) })}
						</option>
						{chosen.lang && <option value={chosen.lang}>{languageName(chosen.lang, lang)}</option>}
						{languages.map((l) => (
							<option key={l.code} value={l.code}>
								{l.name}
							</option>
						))}
					</NativeSelect>
				}
				hint={t("settings.meetingLanguageHint")}
				title={t("settings.meetingLanguage")}
			/>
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
		</SettingsGroup>
	);
}

/** The sidebar's row: "Record meeting", or the recording. `rowClass`: the look of its neighbours. */
export function MeetingRow({ rowClass }: { rowClass: string }) {
	const { t } = useT();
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
