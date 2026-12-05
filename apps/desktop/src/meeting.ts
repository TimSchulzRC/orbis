// Meetings on a Mac: the helper (native/meeting, a Swift program next to the app's server) records,
// transcribes and summarizes, all on this device. One recording at a time; what it writes goes to
// the page line by line (MeetingEvent), the page writes it into a note.

import { type ChildProcess, spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { release } from "node:os";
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

/** One JSON object per line; anything else (a crash report) is left out. */
function lines(proc: ChildProcess, on: (e: MeetingEvent) => void) {
	if (!proc.stdout) return;
	createInterface({ input: proc.stdout }).on("line", (line) => {
		try {
			on(JSON.parse(line) as MeetingEvent);
		} catch {
			// not one of its lines
		}
	});
}

export class Meetings {
	private recording: ChildProcess | null = null;
	private finished: Promise<void> | null = null;

	constructor(
		/** The helper's program; when it is missing (Intel, not built) there are no meetings. */
		private helper: string,
		private send: (e: MeetingEvent) => void,
	) {}

	get available() {
		return meetingsSupported(process.platform, release()) && existsSync(this.helper);
	}

	/** Resolves once it records, or with why it does not. */
	start(lang: string): Promise<MeetingResult> {
		if (this.recording) return Promise.resolve(failure({ code: "busy" }));
		const proc = spawn(this.helper, ["record", lang], { stdio: ["pipe", "pipe", "ignore"] });
		this.recording = proc;
		return new Promise((resolve) => {
			let settled = false;
			const settle = (r: MeetingResult) => {
				if (!settled) resolve(r);
				settled = true;
			};
			lines(proc, (e) => {
				if (e.type === "ready") settle({ ok: true, value: undefined });
				else if (e.type === "error") settle(failure(e));
				this.send(e);
			});
			this.finished = new Promise((done) =>
				proc.on("close", (code) => {
					if (this.recording === proc) this.recording = null;
					settle(failure({ code: "ended", message: `exit ${code}` }));
					this.send({ type: "ended" });
					done();
				}),
			);
			proc.on("error", (e) => settle(failure({ message: e.message })));
		});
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

	/** Ends it at once (the app quits, the page went away): what was said last may be lost. */
	kill() {
		this.recording?.kill();
		this.recording = null;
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
