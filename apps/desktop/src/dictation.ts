// Dictation in any app on a Mac: the Mac's helper (native/meeting, `orbis-meeting dictate`) runs
// for as long as dictation is on. It watches the shortcut, listens, and pastes the text into the
// app in front by itself; this side keeps the settings (with the dictionary, and the words the
// helper learned from corrections) and the history of what was dictated, starts it again when it
// ends, and tells the menu bar and the page how it is doing. Without electron, so the tests can
// load it.

import { type ChildProcess, spawn } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { createInterface } from "node:readline";
import {
	DEFAULT_SHORTCUT,
	type DictationEntry,
	HISTORY_SIZE,
	learnWord,
	readHistory,
	readInputDevices,
	readMicrophone,
	readShortcut,
	readWords,
} from "@orbis/core/dictation";
import type { DictationPatch, DictationSettings, DictationStatus } from "@orbis/ui/platform";

/** macOS 26 (Darwin 25) brought SpeechAnalyzer and the on-device model. */
export const dictationSupported = (platform: string, darwin: string) =>
	platform === "darwin" && Number(darwin.split(".")[0]) >= 25;

/** The languages the helper's speech recognition knows on this Mac (BCP 47); none if it fails. */
export function helperLanguages(helper: string): Promise<string[]> {
	const proc = spawn(helper, ["languages"], { stdio: ["ignore", "pipe", "ignore"] });
	return new Promise((resolve) => {
		let found: string[] = [];
		lines(proc, (e) => {
			const event = e as { type?: string; languages?: unknown };
			if (event.type === "languages" && Array.isArray(event.languages))
				found = event.languages.filter((l): l is string => typeof l === "string");
		});
		proc.on("close", () => resolve(found));
		proc.on("error", () => resolve([]));
	});
}

export const DICTATION_DEFAULTS: DictationSettings = {
	enabled: false,
	lang: null,
	microphone: null,
	shortcut: DEFAULT_SHORTCUT,
	clean: true,
	words: [],
	learn: true,
};

/** The settings in `file`; what is missing or wrong there is the default. */
export function readDictationSettings(file: string): DictationSettings {
	let saved: Record<string, unknown> = {};
	try {
		saved = JSON.parse(readFileSync(file, "utf8"));
	} catch {
		// none yet
	}
	const d = DICTATION_DEFAULTS;
	return {
		enabled: typeof saved.enabled === "boolean" ? saved.enabled : d.enabled,
		lang: typeof saved.lang === "string" && saved.lang ? saved.lang : d.lang,
		microphone: readMicrophone(saved.microphone),
		shortcut: readShortcut(saved.shortcut) ?? d.shortcut,
		clean: typeof saved.clean === "boolean" ? saved.clean : d.clean,
		words: readWords(saved.words),
		learn: typeof saved.learn === "boolean" ? saved.learn : d.learn,
	};
}

/** The history kept next to the settings: "dictation.json" has "dictation-history.json". */
export const historyFile = (settings: string) => settings.replace(/(\.json)?$/, "-history.json");

/** The history in `file`, newest first; none when it is missing or wrong. */
export function readDictationHistory(file: string): DictationEntry[] {
	try {
		return readHistory(JSON.parse(readFileSync(file, "utf8")));
	} catch {
		return [];
	}
}

/** Starting with the Mac (login.ts), where the app can. */
export interface LoginItem {
	readonly enabled: boolean;
	set(on: boolean): void;
}

type HelperEvent =
	| { type: "permission"; accessibility: boolean; microphone?: boolean }
	| { type: "preparing" }
	| { type: "ready"; lang: string; clean: boolean }
	| { type: "state"; state: "listening" | "processing" | "idle" }
	| { type: "text"; text: string }
	| { type: "shortcut"; key?: number; mods?: string[]; char?: string; cancelled?: boolean }
	| { type: "learned"; word: string; heard: string }
	| { type: "lang"; lang: string }
	| { type: "microphones"; microphones: unknown }
	| { type: "warning" | "error"; code: string; message?: string };

/** Started again at most this often within a minute; then it stays off with an error. */
const RESTARTS = 3;

export class Dictation {
	private settings: DictationSettings;
	private proc: ChildProcess | null = null;
	/** What the helper reports, next to the settings. */
	private live: Omit<DictationStatus, keyof DictationSettings | "login"> = {
		accessibility: null,
		microphoneAllowed: null,
		microphones: [],
		state: "off",
		active: null,
		canClean: null,
		error: null,
		recording: false,
	};
	private restarts: number[] = [];
	private languageList: Promise<string[]> | null = null;
	/** What was dictated, newest first (also across restarts of the app). */
	private entries: DictationEntry[];

	constructor(
		/** The helper's program; when it is missing (Intel, not built) there is no dictation. */
		private helper: string,
		/** Where the settings are kept (JSON). */
		private file: string,
		private opts: {
			available: boolean;
			/** The app's language: the default for dictation and the pill's words. */
			ui: () => string;
			login?: LoginItem;
			/** The helper's languages (helperLanguages). */
			languages: () => Promise<string[]>;
			onStatus: (status: DictationStatus) => void;
			/** The history changed: a text was dictated, or one was removed. */
			onHistory?: (history: DictationEntry[]) => void;
			/** Before it is started again after it ended on its own. */
			restartDelay?: number;
		},
	) {
		this.settings = readDictationSettings(file);
		this.entries = readDictationHistory(historyFile(file));
	}

	/** The last dictated text: the menu bar copies it again. */
	get last(): string | null {
		return this.entries[0]?.text ?? null;
	}

	/** What was dictated, newest first. */
	history(): DictationEntry[] {
		return this.entries;
	}

	/** Removes the text dictated `at`, or (without) all of them. */
	forget(at?: number): DictationEntry[] {
		this.saveHistory(at === undefined ? [] : this.entries.filter((e) => e.at !== at));
		// the menu bar's "copy last" follows
		this.changed();
		return this.entries;
	}

	get available() {
		return this.opts.available;
	}

	status(): DictationStatus {
		return { ...this.settings, ...this.live, login: this.opts.login?.enabled ?? null };
	}

	/** Runs the helper when dictation is on (at the app's start). */
	start() {
		if (this.available && this.settings.enabled) this.spawn();
	}

	set(patch: DictationPatch): DictationStatus {
		const { login, ...rest } = patch;
		const turnedOn = rest.enabled === true && !this.settings.enabled;
		const next = { ...this.settings };
		if (typeof rest.enabled === "boolean") next.enabled = rest.enabled;
		if (rest.lang !== undefined) next.lang = rest.lang || null;
		if (rest.microphone !== undefined) next.microphone = readMicrophone(rest.microphone);
		if (rest.shortcut) next.shortcut = readShortcut(rest.shortcut) ?? next.shortcut;
		if (typeof rest.clean === "boolean") next.clean = rest.clean;
		if (rest.words) next.words = readWords(rest.words);
		if (typeof rest.learn === "boolean") next.learn = rest.learn;
		this.save(next);
		// on, it starts with the Mac too (unless asked otherwise); off, there is nothing to start for
		const startAtLogin = login ?? (turnedOn ? true : rest.enabled === false ? false : undefined);
		if (startAtLogin !== undefined) this.opts.login?.set(startAtLogin);

		if (!this.available) return this.changed();
		if (!next.enabled) {
			this.stop();
		} else if (!this.proc) {
			this.restarts = [];
			this.spawn();
			// turned on just now: macOS asks for what is missing
			if (turnedOn) this.send({ type: "ask" });
		} else {
			this.configure();
		}
		return this.changed();
	}

	/** The languages of the speech recognition on this Mac, asked once. */
	languages(): Promise<string[]> {
		if (!this.available) return Promise.resolve([]);
		this.languageList ??= this.opts.languages().then((found) => {
			// none (the helper failed): asked again next time
			if (!found.length) this.languageList = null;
			return found;
		});
		return this.languageList;
	}

	/** Asks macOS for the permissions that are missing. */
	grant() {
		this.send({ type: "ask" });
	}

	/** Starts a hands-free dictation, or ends the one running (the menu bar's item). */
	toggle() {
		this.send({ type: "toggle" });
	}

	/** The next keys pressed become the shortcut; the helper reads them (it sees fn, and both sides). */
	recordShortcut() {
		if (!this.proc || this.live.accessibility !== true) return;
		this.send({ type: "record" });
		this.live = { ...this.live, recording: true };
		this.changed();
	}

	/** The app's language changed: a dictation without a language of its own follows it. */
	languageChanged() {
		this.configure();
	}

	/** Ends the helper (the app quits). */
	kill() {
		const proc = this.proc;
		this.proc = null;
		proc?.kill();
	}

	private stop() {
		this.kill();
		this.live = { ...this.live, state: "off", active: null, error: null, recording: false };
	}

	private save(next: DictationSettings) {
		this.settings = next;
		mkdirSync(dirname(this.file), { recursive: true });
		writeFileSync(this.file, JSON.stringify(this.settings, null, "\t"));
	}

	private saveHistory(next: DictationEntry[]) {
		this.entries = next.slice(0, HISTORY_SIZE);
		const file = historyFile(this.file);
		mkdirSync(dirname(file), { recursive: true });
		writeFileSync(file, JSON.stringify(this.entries, null, "\t"));
		this.opts.onHistory?.(this.entries);
	}

	private spawn() {
		const proc = spawn(this.helper, ["dictate"], { stdio: ["pipe", "pipe", "ignore"] });
		this.proc = proc;
		this.live = { ...this.live, state: "starting", error: null, recording: false };
		proc.stdin?.on("error", () => undefined);
		lines(proc, (e) => this.event(e as HelperEvent));
		proc.on("error", () => undefined);
		proc.on("close", () => {
			if (this.proc !== proc) return;
			this.proc = null;
			// it ended on its own: again, unless it keeps ending
			const now = Date.now();
			this.restarts = [...this.restarts.filter((t) => now - t < 60_000), now];
			if (this.restarts.length > RESTARTS) {
				this.live = { ...this.live, state: "off", error: "crashed" };
				this.changed();
				return;
			}
			this.live = { ...this.live, state: "starting" };
			this.changed();
			setTimeout(() => {
				if (!this.proc && this.settings.enabled) this.spawn();
			}, this.opts.restartDelay ?? 1000);
		});
		this.configure();
		this.changed();
	}

	private configure() {
		this.send({
			type: "config",
			lang: this.settings.lang ?? this.opts.ui(),
			microphone: this.settings.microphone?.id ?? null,
			shortcut: this.settings.shortcut,
			clean: this.settings.clean,
			words: this.settings.words,
			learn: this.settings.learn,
			ui: this.opts.ui(),
		});
	}

	private send(command: Record<string, unknown>) {
		if (this.proc?.stdin?.writable) this.proc.stdin.write(`${JSON.stringify(command)}\n`);
	}

	private event(e: HelperEvent) {
		switch (e.type) {
			case "permission":
				this.live = {
					...this.live,
					accessibility: e.accessibility,
					microphoneAllowed: e.microphone ?? this.live.microphoneAllowed,
				};
				break;
			case "preparing":
				this.live = { ...this.live, state: "preparing" };
				break;
			case "ready":
				this.live = {
					...this.live,
					state: "ready",
					active: e.lang,
					canClean: e.clean,
					error: null,
				};
				break;
			case "state":
				this.live = { ...this.live, state: e.state === "idle" ? "ready" : e.state };
				break;
			case "text":
				if (!e.text) return;
				// two in the same millisecond would share their key: the later one a little later
				this.saveHistory([
					{ text: e.text, at: Math.max(Date.now(), (this.entries[0]?.at ?? 0) + 1) },
					...this.entries,
				]);
				break;
			case "shortcut": {
				this.live = { ...this.live, recording: false };
				const shortcut = e.cancelled ? null : readShortcut(e);
				if (shortcut) {
					this.save({ ...this.settings, shortcut });
					this.configure();
				}
				break;
			}
			case "learned":
				if (!this.settings.learn) return;
				this.save({ ...this.settings, words: learnWord(this.settings.words, e.word, e.heard) });
				this.configure();
				break;
			case "microphones":
				this.live = { ...this.live, microphones: readInputDevices(e.microphones) };
				break;
			case "lang":
				// picked in the pill: kept like one picked here
				this.set({ lang: e.lang });
				return;
			case "error":
				this.live = { ...this.live, error: e.code };
				// a dictation that failed leaves it ready for the next; a language it cannot load does not
				if (e.code === "microphone") this.live.state = "ready";
				break;
			default:
				return;
		}
		this.changed();
	}

	private changed() {
		const status = this.status();
		this.opts.onStatus(status);
		return status;
	}
}

/** One JSON object per line; anything else (a crash report) is left out. */
function lines(proc: ChildProcess, on: (e: unknown) => void) {
	if (!proc.stdout) return;
	createInterface({ input: proc.stdout }).on("line", (line) => {
		try {
			on(JSON.parse(line));
		} catch {
			// not one of its lines
		}
	});
}
