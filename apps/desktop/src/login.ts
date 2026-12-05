// Starting with the Mac: a launch agent (~/Library/LaunchAgents) starts the app at login with
// --hidden, so it starts without a window and watches for calls from the start.
// A launch agent rather than Electron's login item: only it can pass the app an argument, and
// without one the app cannot tell a start at login from a click on its icon.

import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
export const HIDDEN = "--hidden";

/** Starting with the Mac, where the app can. */
export interface LoginItem {
	readonly enabled: boolean;
	set(on: boolean): void;
}

const xml = (s: string) =>
	s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const unxml = (s: string) =>
	s
		.replace(/&quot;/g, '"')
		.replace(/&gt;/g, ">")
		.replace(/&lt;/g, "<")
		.replace(/&amp;/g, "&");

/** The launch agent's plist: `program` with --hidden, once at login. */
export function launchAgent(label: string, program: string, bundleId: string): string {
	return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
	<key>Label</key>
	<string>${xml(label)}</string>
	<key>ProgramArguments</key>
	<array>
		<string>${xml(program)}</string>
		<string>${HIDDEN}</string>
	</array>
	<key>RunAtLoad</key>
	<true/>
	<key>LimitLoadToSessionType</key>
	<string>Aqua</string>
	<key>AssociatedBundleIdentifiers</key>
	<string>${xml(bundleId)}</string>
</dict>
</plist>
`;
}

/**
 * The app's launch agent in `dir` (~/Library/LaunchAgents) for the program `program`. Every
 * installed Orbis (Orbis, Orbis Dev) has the same bundle id and so the same file: each counts it
 * as its own only while it starts that installation, so one does not turn off or take over the
 * other's.
 */
export class LaunchAgent implements LoginItem {
	private file: string;

	constructor(
		dir: string,
		private bundleId: string,
		private program: string,
	) {
		this.file = `${dir}/${bundleId}.login.plist`;
	}

	/** The program the file starts, or null without one. */
	private starts(): string | null {
		try {
			const plist = readFileSync(this.file, "utf8");
			const first = /<key>ProgramArguments<\/key>\s*<array>\s*<string>([^<]*)<\/string>/.exec(
				plist,
			);
			return first ? unxml(first[1] ?? "") : null;
		} catch {
			return null;
		}
	}

	get enabled() {
		return this.starts() === this.program;
	}

	set(on: boolean) {
		if (!on) {
			if (this.enabled) rmSync(this.file, { force: true });
			return;
		}
		mkdirSync(dirname(this.file), { recursive: true });
		writeFileSync(this.file, launchAgent(`${this.bundleId}.login`, this.program, this.bundleId));
	}

	/** Takes the file over when the app it starts is gone (moved, or deleted for this one). */
	refresh() {
		const other = this.starts();
		if (other && other !== this.program && !existsSync(other)) this.set(true);
	}
}
