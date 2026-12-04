// Meetings on a Mac: the helper (native/meeting, a Swift program next to the app's server) records,
// transcribes and summarizes, all on this device. One recording at a time; what it writes goes to
// the page line by line (MeetingEvent), the page writes it into a note. The recording's sound comes
// to the page as bytes, for the note; a recording transcribed again goes to the helper as a file.

import { type ChildProcess, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { release } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import type { MeetingEvent, MeetingResult, MeetingSummary } from "@orbis/ui/platform";

/** macOS 26 (Darwin 25) brought SpeechAnalyzer and the on-device model. */
export const meetingsSupported = (platform: string, darwin: string) =>
	platform === "darwin" && Number(darwin.split(".")[0]) >= 25;

type Failure = Extract<MeetingResult, { ok: false }>;
const failure = (e: { code?: string; message?: string }): Failure => ({
	ok: false,
	code: e.code ?? "failed",
	message: e.message,
});

/** What the helper writes: the page's events, but the recording as a file. */
type HelperLine =
	| Exclude<MeetingEvent, { type: "audio" | "command" }>
	| { type: "audio"; path: string; seconds: number };

/** One JSON object per line; anything else (a crash report) is left out. */
function lines(proc: ChildProcess, on: (e: HelperLine) => void) {
	if (!proc.stdout) return;
	createInterface({ input: proc.stdout }).on("line", (line) => {
		try {
			on(JSON.parse(line) as HelperLine);
		} catch {
			// not one of its lines
		}
	});
}

export class Meetings {
	private recording: ChildProcess | null = null;
	/** the recording was called off before it recorded (its call ended) */
	private cancelled = false;
	/** it records (the helper said "ready") */
	private ready = false;
	private finished: Promise<void> | null = null;
	private transcribing: ChildProcess | null = null;

	constructor(
		/** The helper's program; when it is missing (Intel, not built) there are no meetings. */
		private helper: string,
		private send: (e: MeetingEvent) => void,
		/** Where recordings wait until the page has them, and transcribed ones until the helper is done. */
		private dir: string,
	) {}

	get available() {
		return meetingsSupported(process.platform, release()) && existsSync(this.helper);
	}

	private file() {
		mkdirSync(this.dir, { recursive: true });
		return join(this.dir, `${randomUUID()}.m4a`);
	}

	/** The helper's line for the page: a recording's file as its bytes, the file then gone. */
	private forward(e: HelperLine) {
		if (e.type !== "audio") return this.send(e);
		try {
			this.send({ type: "audio", data: new Uint8Array(readFileSync(e.path)), seconds: e.seconds });
		} catch {
			this.send({ type: "warning", code: "audio" });
		}
		rmSync(e.path, { force: true });
	}

	/**
	 * In `lang` ("de-DE", or "auto:de,en" to find out which), keeping the sound; resolves once it
	 * records, or with why it does not.
	 */
	start(lang: string): Promise<MeetingResult> {
		if (this.recording) return Promise.resolve(failure({ code: "busy" }));
		const proc = spawn(this.helper, ["record", lang, "--audio", this.file()], {
			stdio: ["pipe", "pipe", "ignore"],
		});
		this.recording = proc;
		this.cancelled = false;
		this.ready = false;
		return new Promise((resolve) => {
			let settled = false;
			const settle = (r: MeetingResult) => {
				if (!settled) resolve(r);
				settled = true;
			};
			lines(proc, (e) => {
				if (e.type === "ready") {
					this.ready = true;
					settle({ ok: true, value: undefined });
				} else if (e.type === "error") settle(failure(e));
				this.forward(e);
			});
			this.finished = new Promise((done) =>
				proc.on("close", (code) => {
					if (this.recording === proc) this.recording = null;
					const why = this.cancelled ? "cancelled" : "ended";
					settle(failure({ code: why, message: `exit ${code}` }));
					this.send({ type: "ended" });
					done();
				}),
			);
			proc.on("error", (e) => settle(failure({ message: e.message })));
		});
	}

	get isRecording() {
		return !!this.recording;
	}

	/** Ends the recording; resolves once the last text is out. */
	async stop(): Promise<void> {
		const proc = this.recording;
		if (!proc) return;
		// it may have ended already (its stdin closed): the close handler settles everything
		proc.stdin?.on("error", () => undefined);
		proc.stdin?.end("stop\n");
		await this.finished;
	}

	/**
	 * Calls off a recording that does not record yet (it waits for the microphone or its model).
	 * One that records already is left alone: it is stopped the usual way, so its sound is kept.
	 */
	cancel() {
		if (!this.recording || this.ready) return;
		this.cancelled = true;
		this.recording.kill();
	}

	/** Ends it at once (the app quits, the page went away): what was said last may be lost. */
	kill() {
		this.recording?.kill();
		this.recording = null;
		this.transcribing?.kill();
		this.transcribing = null;
	}

	/**
	 * A recording (`audio`, as kept in its note) transcribed again in `lang`; its lines come as
	 * events, as when it was recorded. Resolves once all are out.
	 */
	transcribe(audio: Uint8Array, lang: string): Promise<MeetingResult> {
		if (this.transcribing) return Promise.resolve(failure({ code: "busy" }));
		// a folder of its own: the helper splits the file into its channels next to it, and all goes
		// at the end, also when the helper was killed (dir itself goes when the app starts)
		const folder = join(this.dir, randomUUID());
		mkdirSync(folder, { recursive: true });
		const path = join(folder, "recording.m4a");
		writeFileSync(path, audio);
		const proc = spawn(this.helper, ["transcribe", path, lang], {
			stdio: ["ignore", "pipe", "ignore"],
		});
		this.transcribing = proc;
		return new Promise((resolve) => {
			let result: MeetingResult = failure({ code: "ended" });
			lines(proc, (e) => {
				if (e.type === "done") result = { ok: true, value: undefined };
				else if (e.type === "error") result = failure(e);
				else this.forward(e);
			});
			const end = (r?: MeetingResult) => {
				if (this.transcribing === proc) this.transcribing = null;
				rmSync(folder, { recursive: true, force: true });
				resolve(r ?? result);
			};
			proc.on("close", () => end());
			proc.on("error", (e) => end(failure({ message: e.message })));
		});
	}

	/** The languages it can record in, BCP 47 ("de-DE"). */
	languages(): Promise<MeetingResult<string[]>> {
		const proc = spawn(this.helper, ["languages"], { stdio: ["ignore", "pipe", "ignore"] });
		return new Promise((resolve) => {
			let result: MeetingResult<string[]> = failure({ code: "ended" });
			lines(proc, (e) => {
				if (e.type === "languages") result = { ok: true, value: e.languages };
				else if (e.type === "error") result = failure(e);
			});
			proc.on("close", () => resolve(result));
			proc.on("error", (e) => resolve(failure({ message: e.message })));
		});
	}

	summarize(transcript: string, lang: string): Promise<MeetingResult<MeetingSummary>> {
		const proc = spawn(this.helper, ["summarize", lang], { stdio: ["pipe", "pipe", "ignore"] });
		return new Promise((resolve) => {
			let result: MeetingResult<MeetingSummary> = failure({ code: "ended" });
			lines(proc, (e) => {
				if (e.type === "summary") {
					const { type: _, ...summary } = e;
					result = { ok: true, value: summary };
				} else if (e.type === "error") result = failure(e);
				else if (e.type === "progress") this.send(e);
			});
			proc.on("close", () => resolve(result));
			proc.on("error", (e) => resolve(failure({ message: e.message })));
			proc.stdin?.on("error", () => undefined);
			proc.stdin?.end(transcript);
		});
	}
}
