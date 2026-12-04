// Calls on this Mac: the meeting helper (`orbis-meeting calls`) watches which apps use the
// microphone, and reports a call app (Teams, Zoom, a browser, …) that starts or stops. While a call
// runs, Orbis offers to record it; once the last one ends, a recording made during it stops by
// itself a few seconds later (AfterCall). Without electron, so the tests can load it.

import { type ChildProcess, spawn } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { createInterface } from "node:readline";
import type { MeetingPhase } from "@orbis/ui/platform";

/** A call's app: its bundle ID and the name it shows. */
export interface Call {
	app: string;
	name: string;
}

type Line = { type: "call"; active: boolean } & Call;

/** After the last call ended: the recording stops unless another one began meanwhile. */
export const STOP_AFTER_MS = 5000;
/** A recording that starts this long after the offer was taken is not the offer's (the page was busy). */
const ASKED_MS = 60_000;

/**
 * When a recording stops because its call ended: told of every change to the page's phase and to
 * the number of calls going on, it stops a recording that ran during a call once the last call has
 * been over for `ms`. A call that ended while the recording still started stops it as soon as it
 * records; a recording that ended takes its timer with it, so the next one is not stopped.
 */
export class AfterCall {
	private phase: MeetingPhase = "idle";
	private calls = 0;
	/** a call ran while this recording did */
	private during = false;
	/** when a call's offer was taken: the next recording, if it starts soon, belongs to the call */
	private asked = 0;
	private timer: ReturnType<typeof setTimeout> | null = null;

	constructor(
		private stop: () => void,
		/** a recording still starting is called off instead: its call is over before it recorded */
		private cancel: () => void,
		private ms = STOP_AFTER_MS,
	) {}

	update(change: { phase?: MeetingPhase; calls?: number }) {
		this.phase = change.phase ?? this.phase;
		this.calls = change.calls ?? this.calls;
		const recording = ["starting", "preparing", "recording"].includes(this.phase);
		if (!recording || this.calls) this.clear();
		if (recording && this.asked) {
			if (Date.now() - this.asked < ASKED_MS) this.during = true;
			this.asked = 0;
		}
		if (!recording) this.during = false;
		else if (this.calls) this.during = true;
		else if (this.during && !this.timer)
			this.timer = setTimeout(() => {
				this.timer = null;
				if (this.calls) return;
				if (this.phase === "recording") this.stop();
				// still starting: called off; if it records meanwhile, update() comes again with
				// "recording" and its timer stops it
				else if (this.phase === "starting" || this.phase === "preparing") this.cancel();
			}, this.ms);
	}

	/** The offer of a call was taken: the recording it starts belongs to the call, also if it ends first. */
	forCall() {
		this.asked = Date.now();
	}

	/** The offer's recording did not come (the call ended before the page took it). */
	notForCall() {
		this.asked = 0;
	}

	private clear() {
		if (this.timer) clearTimeout(this.timer);
		this.timer = null;
	}
}

/** Started again at most this often within a minute; then it stays off. */
const RESTARTS = 3;

export class CallWatch {
	private proc: ChildProcess | null = null;
	private running = new Map<string, Call>();
	private restarts: number[] = [];

	constructor(
		private helper: string,
		private on: { start(call: Call): void; end(call: Call): void },
	) {}

	/** The calls going on now. */
	get calls(): Call[] {
		return [...this.running.values()];
	}

	/** Watches until `stop`; started again when the helper ends by itself. */
	start() {
		if (this.proc) return;
		const proc = spawn(this.helper, ["calls"], { stdio: ["pipe", "pipe", "ignore"] });
		this.proc = proc;
		if (proc.stdout)
			createInterface({ input: proc.stdout }).on("line", (text) => {
				// what a stopped one still had to say is too late
				if (this.proc !== proc) return;
				let line: Line;
				try {
					line = JSON.parse(text);
				} catch {
					return;
				}
				if (line.type !== "call") return;
				const call = { app: line.app, name: line.name };
				if (line.active && !this.running.has(call.app)) {
					this.running.set(call.app, call);
					this.on.start(call);
				} else if (!line.active && this.running.delete(call.app)) this.on.end(call);
			});
		proc.on("error", () => undefined);
		proc.on("close", () => {
			if (this.proc !== proc) return;
			this.proc = null;
			// what it knew is gone with it: the calls count as ended
			for (const call of this.calls) {
				this.running.delete(call.app);
				this.on.end(call);
			}
			const now = Date.now();
			this.restarts = [...this.restarts.filter((t) => now - t < 60_000), now];
			if (this.restarts.length <= RESTARTS) this.start();
		});
	}

	/** Stops watching: the calls it knew of count as ended. */
	stop() {
		const proc = this.proc;
		this.proc = null;
		const ended = this.calls;
		this.running.clear();
		for (const call of ended) this.on.end(call);
		proc?.stdin?.on("error", () => undefined);
		proc?.stdin?.end();
		proc?.kill();
	}
}

/** This Mac's choices for meetings that the app needs without a window: whether calls are watched. */
export interface MeetingPrefs {
	detectCalls: boolean;
}

export function readMeetingPrefs(file: string): MeetingPrefs {
	try {
		const saved = JSON.parse(readFileSync(file, "utf8"));
		return { detectCalls: typeof saved.detectCalls === "boolean" ? saved.detectCalls : true };
	} catch {
		return { detectCalls: true };
	}
}

export function writeMeetingPrefs(file: string, prefs: MeetingPrefs) {
	writeFileSync(file, JSON.stringify(prefs));
}
