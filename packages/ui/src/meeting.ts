// Recording a meeting (desktop app on a Mac: platform.ts, meeting). Starting makes a note in the
// workspace chosen for meetings (else the open one) and opens it; what is said goes into it as it
// is recognized (packages/core meeting.ts), so nothing is lost if the app ends. Stopping puts the
// recording into the note and the summary on top. Which language is spoken, the helper finds out
// among the ones chosen for meetings; a recording can be transcribed again in another one. One at a
// time, kept here, so moving to other pages or workspaces does not end it, and moving the note to
// another workspace takes the recording along. The desktop app shows a pill over all apps while
// it records, offers to record a call, and stops the recording when the call ends (commands).

import { fmtDateTime, LANGS, makeT } from "@orbis/core/i18n";
import {
	appendLine,
	type MeetingLabels,
	type MeetingLine,
	meetingBody,
	type Paragraph,
	placeRecording,
	placeSummary,
	replaceSummary,
	replaceTranscript,
	transcriptStart,
	transcriptText,
} from "@orbis/core/meeting";
import { parseWikiLinks } from "@orbis/core/model";
import type { Repo } from "@orbis/sync";
import { useSyncExternalStore } from "react";
import { activeSpace, replica, spaceById } from "./accounts";
import { itemPath, leavePage, openItem } from "./hooks";
import { getLang, tr } from "./i18n";
import { createStore } from "./lib/store";
import { moveToSpace, onMoved } from "./move";
import {
	desktop,
	type MeetingBridge,
	type MeetingCommand,
	type MeetingEvent,
	type MeetingPhase,
	type MeetingResult,
} from "./platform";
import { KEYS, readJSON } from "./ui/storage";
import { notify } from "./ui/toasts";

export type { MeetingPhase };

export interface MeetingState {
	phase: MeetingPhase;
	/** the note and its workspace */
	id?: string;
	space?: string;
	/** when recording began (ms) */
	since?: number;
	/** the language it records in ("de-DE"); null while the helper finds out which */
	lang?: string | null;
	/** the words being recognized right now, not final yet */
	live?: string;
	/** summarizing a long meeting: its parts; transcribing again: seconds */
	progress?: { done: number; total: number };
}

let bridge: MeetingBridge | undefined;
let offCommands: (() => void) | undefined;
let state: MeetingState = { phase: "idle" };
const listeners = new Set<() => void>();
/** What the desktop app last heard of it (status), so live words do not go there each time. */
let told = "";
function set(next: MeetingState) {
	state = next;
	for (const f of listeners) f();
	const status = {
		phase: next.phase,
		since: next.since,
		lang: next.lang,
		recorded: !!session?.recorded,
	};
	if (JSON.stringify(status) === told) return;
	told = JSON.stringify(status);
	bridge?.status(status);
}

/** The desktop app's commands: a call to record, a call that ended, the pill clicked. */
function command(c: MeetingCommand) {
	if (c === "record") void startMeeting();
	else if (c === "stop") void stopMeeting();
	else if (state.id) openItem(state.id, { space: state.space });
}

function connect(b: MeetingBridge | undefined) {
	offCommands?.();
	bridge = b;
	languages = undefined;
	offCommands = b?.onEvent((e) => e.type === "command" && command(e.command));
}

/** For tests: a stand-in for the desktop app's helper. */
export function setMeetingBridge(b: MeetingBridge | undefined) {
	connect(b);
	session = null;
	set({ phase: "idle" });
}

/** Once the app is up: what was asked of it while it had no window (a recording). */
export async function takeMeetingCommand() {
	const c = await bridge?.takeCommand();
	if (c) command(c);
}

/** This device's choices for meetings; unset, they follow the app's language and the open workspace. */
export interface MeetingSettings {
	/** one language (BCP 47, "en-GB"); null: found out among `languages` */
	lang: string | null;
	/** the ones it is found out among; null: the app's and English */
	languages: string[] | null;
	space: string | null;
}
const settings = createStore<MeetingSettings>({
	lang: readJSON(KEYS.meetingLang, null),
	languages: readJSON(KEYS.meetingLanguages, null),
	space: readJSON(KEYS.meetingSpace, null),
});
export const useMeetingSettings = settings.use;
export function setMeetingSettings(next: Partial<MeetingSettings>) {
	const all = { ...settings.get(), ...next };
	for (const [key, value] of [
		[KEYS.meetingLang, all.lang],
		[KEYS.meetingLanguages, all.languages],
		[KEYS.meetingSpace, all.space],
	] as const)
		if (value) localStorage.setItem(key, JSON.stringify(value));
		else localStorage.removeItem(key);
	settings.set(all);
}

/** At most this many are tried at once: each one is a transcriber per source. */
export const MAX_LANGUAGES = 3;

/** The languages the spoken one is found out among: the chosen ones, else the app's and English. */
export function autoLanguages(): string[] {
	const chosen = settings.get().languages;
	if (chosen?.length) return chosen.slice(0, MAX_LANGUAGES);
	return [...new Set([getLang(), "en"])];
}

/** What the helper records in: the one language, or "auto:de,en" to find out which. */
export const autoLang = (langs = autoLanguages()) =>
	langs.length > 1 ? `auto:${langs.join(",")}` : (langs[0] ?? getLang());
export const meetingLang = () => settings.get().lang ?? autoLang();

/** The workspace a meeting's note goes to: the one chosen for meetings while it exists, else the open one. */
export const meetingSpace = () => {
	const chosen = settings.get().space;
	return (chosen && spaceById(chosen)?.id) || activeSpace()?.id;
};

let languages: Promise<string[]> | undefined;
/** The languages this Mac records in (BCP 47), asked once; none while it cannot say. */
export function meetingLanguages(): Promise<string[]> {
	if (!bridge) return Promise.resolve([]);
	languages ??= bridge.languages().then((r) => {
		if (r.ok) return r.value;
		languages = undefined;
		return [];
	});
	return languages;
}

export const canRecordMeetings = () => !!bridge;
/** Whether calls are noticed, kept by the desktop app; null without it. */
export const detectCalls = async () => (await bridge?.detectCalls()) ?? null;
export const setDetectCalls = (on: boolean) => bridge?.setDetectCalls(on);
export const meetingState = () => state;
export const useMeeting = () =>
	useSyncExternalStore(
		(f) => {
			listeners.add(f);
			return () => listeners.delete(f);
		},
		() => state,
	);

const labelsIn = (t: (key: string) => string): MeetingLabels => ({
	me: t("meeting.me"),
	others: t("meeting.others"),
	transcript: t("meeting.transcript"),
	summary: t("meeting.summary"),
	points: t("meeting.points"),
	decisions: t("meeting.decisions"),
	tasks: t("meeting.tasks"),
	notes: t("meeting.notes"),
});
const labels = () => labelsIn(tr);
/** In every language of the app: a note may have been written in another than the one now. */
const known = () => LANGS.map((l) => labelsIn(makeT(l)));

const KNOWN_ERRORS = new Set([
	"microphone",
	"speech",
	"language",
	"assets",
	"file",
	"model-off",
	"model-device",
	"model-not-ready",
	"model-language",
]);
const errorText = (code: string) =>
	tr(KNOWN_ERRORS.has(code) ? `meeting.error.${code}` : "meeting.error.failed");

/** A recording (or one transcribed again): where it writes, and what it heard so far. */
let session: {
	repo: Repo;
	space: string;
	id: string;
	title: string;
	labels: MeetingLabels;
	lines: MeetingLine[];
	last: Paragraph | null;
	/** the note gets each line as it comes (a recording), or all at the end (transcribed again) */
	recorded: boolean;
	/** the sound, once the recording ends */
	audio?: { data: Uint8Array; seconds: number };
	/** stops listening to the helper */
	off: () => void;
} | null = null;

// The note went to another workspace: the recording, and then its summary, go on in the copy.
onMoved((from, to) => {
	if (!session || session.space !== from.space || session.id !== from.id) return;
	Object.assign(session, { repo: replica(to.space).repo, space: to.space, id: to.id });
	set({ ...state, space: to.space, id: to.id });
});

function write(line: MeetingLine) {
	if (!session) return;
	const s = session;
	s.lines.push(line);
	if (!s.recorded) return;
	s.repo.ownStep(() =>
		s.repo.change(s.id, (doc) => {
			const body = doc.getText("body");
			const next = appendLine(body.toString(), line, s.last, s.labels);
			body.insert(next.at, next.insert);
			s.last = next.paragraph;
		}),
	);
}

function onEvent(e: MeetingEvent) {
	switch (e.type) {
		case "preparing":
			if (state.phase === "starting") set({ ...state, phase: "preparing" });
			break;
		case "detecting":
			set({ ...state, lang: null });
			break;
		case "language":
			set({ ...state, lang: e.lang });
			break;
		case "text":
			if (e.final) {
				write({ source: e.source, start: e.start, end: e.end, text: e.text });
				set({ ...state, live: undefined });
			} else set({ ...state, live: e.text });
			break;
		case "audio":
			if (session) session.audio = { data: e.data, seconds: e.seconds };
			break;
		case "warning":
			if (e.code === "system-audio") notify(tr("meeting.noSystemAudio"));
			break;
		case "progress":
			set({ ...state, progress: { done: e.done, total: e.total } });
			break;
		case "ended":
			// the helper ended while recording, not asked to: what it wrote stays in the note
			if (state.phase === "recording") {
				notify(tr("meeting.error.failed"));
				void finish();
			}
			break;
	}
}

/** Records in `lang` (BCP 47, or "auto:…"), else in the language for meetings. */
export async function startMeeting(lang = meetingLang()) {
	const space = meetingSpace();
	if (!bridge || state.phase !== "idle" || !space) return;
	const repo = replica(space).repo;
	const l = labels();
	const title = tr("meeting.noteTitle", { date: fmtDateTime(getLang(), Date.now()) });
	const id = repo.create({ title, body: meetingBody(l) });
	openItem(id, { space });
	const off = bridge.onEvent(onEvent);
	session = { repo, space, id, title, labels: l, lines: [], last: null, recorded: true, off };
	set({ phase: "starting", id, space, lang: lang.startsWith("auto:") ? null : lang });
	const started = await settled(bridge.start(lang));
	if (started.ok) {
		set({ ...state, phase: "recording", since: Date.now() });
		return;
	}
	const s = session;
	s.off();
	session = null;
	set({ phase: "idle" });
	// the call it was for ended before it recorded
	notify(started.code === "cancelled" ? tr("meeting.callOver") : errorText(started.code));
	dropIfUntouched(s.repo, s.id, title, l);
}

/** The note made for a meeting that gave no text goes again, unless it was changed meanwhile. */
function dropIfUntouched(repo: Repo, id: string, title: string, l: MeetingLabels) {
	const item = repo.get(id);
	const untouched =
		item?.title === title &&
		item.body === meetingBody(l) &&
		!item.type &&
		!item.tags.length &&
		!item.pinned &&
		!Object.keys(item.parents).length &&
		!repo.index().childrenOf(id).length;
	if (!untouched) return;
	repo.remove(id);
	if (location.hash.includes(itemPath(id))) leavePage();
}

/** Ends the recording and writes the summary into the note. */
export async function stopMeeting() {
	if (!bridge || state.phase !== "recording") return;
	set({ ...state, phase: "stopping", live: undefined });
	await bridge.stop().catch(() => undefined);
	await finish();
}

/** A failure for a call to the desktop app that threw (a full disk there): the phase must not hang. */
const settled = <T>(call: Promise<MeetingResult<T>>): Promise<MeetingResult<T>> =>
	call.catch((e: unknown) => ({ ok: false, code: "failed", message: String(e) }));

/** Shorter than this and with nothing recognized, a recording is not worth keeping. */
const KEEP_SECONDS = 15;

/**
 * The recording goes into the note: the file below it in its workspace, shown at the top of the
 * transcript. Whether it is there now.
 */
async function keepRecording(s: NonNullable<typeof session>): Promise<boolean> {
	if (!s.audio) return false;
	const blob = new Blob([s.audio.data.slice()], { type: "audio/mp4" });
	const space = s.space;
	let file: { id: string; name: string } | undefined;
	try {
		// below the note, so it goes along when the note moves to another workspace
		file = await replica(space).files.add(blob, `${s.title}.m4a`, { parent: s.id });
		// the note moved meanwhile: the file goes after it
		if (file && s.space !== space)
			file = { ...file, id: await moveToSpace(file.id, space, s.space, s.id) };
	} catch (e) {
		// the text and the summary still come; only the sound is lost
		console.error(e);
		notify.error(tr("meeting.error.keep"));
		return false;
	}
	if (!file) return false;
	s.repo.ownStep(() =>
		s.repo.change(s.id, (doc) => {
			const body = doc.getText("body");
			const { at, insert } = placeRecording(body.toString(), file.name, s.labels);
			body.insert(at, insert);
		}),
	);
	return true;
}

async function finish() {
	// kept until the summary is in: the note may move meanwhile
	const s = session;
	if (!bridge || !s || state.phase === "summarizing") return;
	s.off();
	if (!s.lines.length) {
		const keep = (s.audio?.seconds ?? 0) >= KEEP_SECONDS && (await keepRecording(s));
		session = null;
		set({ phase: "idle" });
		notify(tr(keep ? "meeting.nothingSaidKept" : "meeting.nothingSaid"));
		if (!keep) dropIfUntouched(s.repo, s.id, s.title, s.labels);
		return;
	}
	await keepRecording(s);
	await summarize(s);
}

/** The summary on top of the note, from what `s` heard. */
async function summarize(s: NonNullable<typeof session>) {
	if (!bridge) return;
	set({ ...state, phase: "summarizing", live: undefined, progress: undefined });
	// the summary's own events (progress) come through a listener of their own
	const off = bridge.onEvent(onEvent);
	const result = await settled(bridge.summarize(transcriptText(s.lines, s.labels), getLang()));
	off();
	session = null;
	set({ phase: "idle" });
	if (!result.ok) {
		notify(`${tr("meeting.noSummary")} ${errorText(result.code)}`);
		return;
	}
	s.repo.ownStep(() =>
		s.repo.change(s.id, (doc) => {
			const body = doc.getText("body");
			if (s.recorded) {
				const { at, insert } = placeSummary(body.toString(), result.value, s.labels);
				body.insert(at, insert);
				return;
			}
			// transcribed again: in place of the summary before
			const next = replaceSummary(body.toString(), result.value, s.labels, known());
			body.delete(0, body.length);
			body.insert(0, next);
		}),
	);
	notify(tr("meeting.summarized"));
}

/**
 * The recording of note `id`: the audio file below it that its text shows (keepRecording put it
 * there). A file put into the text (a voice memo, a screenshot) is not below it.
 */
export function recordingOf(repo: Repo, id: string) {
	const ix = repo.index();
	const below = new Set(ix.childrenOf(id));
	const body = repo.get(id)?.body ?? "";
	// and shown in its text (keepRecording does both): an audio file put below it by hand is not;
	// one shown in the transcript comes before one shown above it
	const at = Math.max(0, transcriptStart(body, labels(), known()));
	for (const link of parseWikiLinks(`${body.slice(at)}\n${body.slice(0, at)}`)) {
		const target = link.embed ? ix.resolveTitle(link.target) : undefined;
		const file = target && below.has(target) ? ix.get(target)?.file : undefined;
		if (file?.filetype === "audio") return file;
	}
}

/**
 * Transcribes the recording in note `id` again, in `lang` (or "auto:…"): its transcript and
 * summary are made anew; what else is in the note stays.
 */
export async function transcribeAgain(space: string, id: string, lang: string) {
	if (!bridge || state.phase !== "idle") return;
	const { repo, files } = replica(space);
	const file = recordingOf(repo, id);
	if (!file) return;
	// the session from the start: the note may move while its recording loads
	const title = repo.get(id)?.title ?? "";
	const s = {
		repo,
		space,
		id,
		title,
		labels: labels(),
		lines: [] as MeetingLine[],
		last: null,
		recorded: false,
		off: (): void => undefined,
	};
	session = s;
	set({ phase: "transcribing", id, space, lang: lang.startsWith("auto:") ? null : lang });
	const blob = await files.content(file.hash).catch(() => undefined);
	if (!blob) {
		session = null;
		set({ phase: "idle" });
		notify(tr("meeting.error.file"));
		return;
	}
	const audio = await blob.arrayBuffer().catch(() => undefined);
	if (!audio) {
		session = null;
		set({ phase: "idle" });
		notify(tr("meeting.error.file"));
		return;
	}
	s.off = bridge.onEvent(onEvent);
	const result = await settled(bridge.transcribe(new Uint8Array(audio), lang));
	s.off();
	if (!result.ok || !s.lines.length) {
		session = null;
		set({ phase: "idle" });
		notify(result.ok ? tr("meeting.nothingSaid") : errorText(result.code));
		return;
	}
	s.repo.ownStep(() =>
		s.repo.change(s.id, (doc) => {
			const body = doc.getText("body");
			const next = replaceTranscript(body.toString(), s.lines, s.labels, known());
			body.delete(0, body.length);
			body.insert(0, next);
		}),
	);
	await summarize(s);
}

connect(desktop?.meeting);
