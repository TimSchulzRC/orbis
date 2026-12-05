// Recording a meeting (desktop app on a Mac: platform.ts, meeting). Starting makes a note in the
// workspace chosen for meetings (else the open one) and opens it; what is said goes into it as it
// is recognized (packages/core meeting.ts), so nothing is lost if the app ends. Stopping adds the
// summary on top. One recording at a time, kept here, so moving to other pages or workspaces does
// not end it, and moving the note to another workspace takes the recording along.

import { fmtDateTime } from "@orbis/core/i18n";
import {
	appendLine,
	type MeetingLabels,
	type MeetingLine,
	meetingBody,
	type Paragraph,
	placeSummary,
	transcriptText,
} from "@orbis/core/meeting";
import type { Repo } from "@orbis/sync";
import { useSyncExternalStore } from "react";
import { activeSpace, replica, spaceById } from "./accounts";
import { itemPath, leavePage, openItem } from "./hooks";
import { getLang, tr } from "./i18n";
import { createStore } from "./lib/store";
import { onMoved } from "./move";
import { desktop, type MeetingBridge, type MeetingEvent } from "./platform";
import { KEYS, readJSON } from "./ui/storage";
import { notify } from "./ui/toasts";

export type MeetingPhase =
	| "idle"
	| "starting"
	/** the speech model for the language is downloading (once per Mac) */
	| "preparing"
	| "recording"
	| "stopping"
	| "summarizing";

export interface MeetingState {
	phase: MeetingPhase;
	/** the note and its workspace */
	id?: string;
	space?: string;
	/** when recording began (ms) */
	since?: number;
	/** the words being recognized right now, not final yet */
	live?: string;
	/** summarizing a long meeting: its parts */
	progress?: { done: number; total: number };
}

let bridge: MeetingBridge | undefined = desktop?.meeting;
let state: MeetingState = { phase: "idle" };
const listeners = new Set<() => void>();
function set(next: MeetingState) {
	state = next;
	for (const f of listeners) f();
}

/** For tests: a stand-in for the desktop app's helper. */
export function setMeetingBridge(b: MeetingBridge | undefined) {
	bridge = b;
	languages = undefined;
	set({ phase: "idle" });
}

/** This device's choices for meetings; unset, they follow the app's language and the open workspace. */
export interface MeetingSettings {
	/** BCP 47 ("en-GB") */
	lang: string | null;
	space: string | null;
}
const settings = createStore<MeetingSettings>({
	lang: readJSON(KEYS.meetingLang, null),
	space: readJSON(KEYS.meetingSpace, null),
});
export const useMeetingSettings = settings.use;
export function setMeetingSettings(next: Partial<MeetingSettings>) {
	const all = { ...settings.get(), ...next };
	for (const [key, value] of [
		[KEYS.meetingLang, all.lang],
		[KEYS.meetingSpace, all.space],
	] as const)
		if (value) localStorage.setItem(key, JSON.stringify(value));
		else localStorage.removeItem(key);
	settings.set(all);
}

/** The language a meeting is recorded in unless chosen for that one. */
export const meetingLang = () => settings.get().lang ?? getLang();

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
export const meetingState = () => state;
export const useMeeting = () =>
	useSyncExternalStore(
		(f) => {
			listeners.add(f);
			return () => listeners.delete(f);
		},
		() => state,
	);

const labels = (): MeetingLabels => ({
	me: tr("meeting.me"),
	others: tr("meeting.others"),
	transcript: tr("meeting.transcript"),
	summary: tr("meeting.summary"),
	points: tr("meeting.points"),
	decisions: tr("meeting.decisions"),
	tasks: tr("meeting.tasks"),
	notes: tr("meeting.notes"),
});

const KNOWN_ERRORS = new Set([
	"microphone",
	"speech",
	"language",
	"assets",
	"model-off",
	"model-device",
	"model-not-ready",
	"model-language",
]);
const errorText = (code: string) =>
	tr(KNOWN_ERRORS.has(code) ? `meeting.error.${code}` : "meeting.error.failed");

/** The recording in progress: where it writes, and what it heard so far. */
let session: {
	repo: Repo;
	space: string;
	id: string;
	title: string;
	labels: MeetingLabels;
	lines: MeetingLine[];
	last: Paragraph | null;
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
		case "text":
			if (e.final) {
				write({ source: e.source, start: e.start, end: e.end, text: e.text });
				set({ ...state, live: undefined });
			} else set({ ...state, live: e.text });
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

/** Records in `lang` (BCP 47), else in the language for meetings. */
export async function startMeeting(lang = meetingLang()) {
	const space = meetingSpace();
	if (!bridge || state.phase !== "idle" || !space) return;
	const repo = replica(space).repo;
	const l = labels();
	const title = tr("meeting.noteTitle", { date: fmtDateTime(getLang(), Date.now()) });
	const id = repo.create({ title, body: meetingBody(l) });
	openItem(id, { space });
	const off = bridge.onEvent(onEvent);
	session = { repo, space, id, title, labels: l, lines: [], last: null, off };
	set({ phase: "starting", id, space });
	const started = await bridge.start(lang);
	if (started.ok) {
		set({ ...state, phase: "recording", since: Date.now() });
		return;
	}
	const s = session;
	s.off();
	session = null;
	set({ phase: "idle" });
	notify(errorText(started.code));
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
	await bridge.stop();
	await finish();
}

async function finish() {
	// kept until the summary is in: the note may move meanwhile
	const s = session;
	if (!bridge || !s || state.phase === "summarizing") return;
	s.off();
	if (!s.lines.length) {
		session = null;
		set({ phase: "idle" });
		notify(tr("meeting.nothingSaid"));
		dropIfUntouched(s.repo, s.id, s.title, s.labels);
		return;
	}
	set({ ...state, phase: "summarizing", live: undefined });
	// the summary's own events (progress) come through a listener of their own
	const off = bridge.onEvent(onEvent);
	const result = await bridge.summarize(transcriptText(s.lines, s.labels), getLang());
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
			const { at, insert } = placeSummary(body.toString(), result.value, s.labels);
			body.insert(at, insert);
		}),
	);
	notify(tr("meeting.summarized"));
}
