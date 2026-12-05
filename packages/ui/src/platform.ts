// Where the app runs. In a browser it belongs to one server: the one that served it, or the one it
// was built for (VITE_ORBIS_SERVER, for a web app served by another host). In the desktop app
// (apps/desktop) it belongs to the server running on this device – its local workspaces work
// without a network – and can connect to further servers.
import type { User } from "@orbis/core/api";
import type { MeetingSummary } from "@orbis/core/meeting";

export type { MeetingSummary };

/** What the desktop app's preload hands the page (apps/desktop/src/preload.ts). */
export interface DesktopBridge {
	/** "darwin", "win32", "linux" */
	os: string;
	/** The server on this device: its address and its one account, signed in. */
	local: { url: string; token: string; user: User };
	/** A new session on the server on this device, when its token stopped counting. */
	renewLocal(): Promise<{ token: string; user: User }>;
	/** The theme chosen in the app: the window's buttons and the system menus follow it. */
	theme(choice: "system" | "light" | "dark"): void;
	/**
	 * A newer release of the app's channel (nightly, stable) with an installer for this system,
	 * from GitHub; null when there is none, and always for a dev build.
	 */
	checkUpdate(): Promise<{ version: string; url: string } | null>;
	/** Whether the app installs an update itself (installUpdate); otherwise the page opens its installer. */
	canInstall: boolean;
	/** Installs the update the last checkUpdate found and starts the app again: it quits right after. */
	installUpdate(): Promise<void>;
	/** Recording meetings, on a Mac with Apple Silicon and macOS 26 or later; elsewhere missing. */
	meeting?: MeetingBridge;
}

/** Records a meeting and summarizes it, all on this device (apps/desktop/src/meeting.ts). */
export interface MeetingBridge {
	/** In `lang` ("de", "en-GB"); resolves once it records, or with why it does not. */
	start(lang: string): Promise<MeetingResult>;
	/** Ends the recording; resolves once the last text has come (as events). */
	stop(): Promise<void>;
	/** The languages it can record in, BCP 47 ("de-DE"). */
	languages(): Promise<MeetingResult<string[]>>;
	summarize(transcript: string, lang: string): Promise<MeetingResult<MeetingSummary>>;
	/** What the recording and the summary report; returns the way to stop listening. */
	onEvent(listener: (e: MeetingEvent) => void): () => void;
}

export type MeetingResult<T = void> =
	| { ok: true; value: T }
	| { ok: false; code: string; message?: string };

/** One line of the helper (apps/desktop/native/meeting/Main.swift), and "ended" when it is gone. */
export type MeetingEvent =
	| { type: "preparing" | "ready" | "done" | "ended" }
	| { type: "warning" | "error"; code: string; message?: string }
	| {
			type: "text";
			/** "me": the microphone; "others": the Mac's sound (the other people in a call) */
			source: "me" | "others";
			/** seconds since the start */
			start: number;
			end: number;
			text: string;
			/** false: may still change; the next text of the same source replaces it */
			final: boolean;
	  }
	| { type: "progress"; done: number; total: number }
	| ({ type: "summary" } & MeetingSummary)
	| { type: "languages"; languages: string[] };

declare global {
	interface Window {
		orbisDesktop?: DesktopBridge;
	}
}

export const desktop: DesktopBridge | undefined =
	typeof window !== "undefined" ? window.orbisDesktop : undefined;

// the app's top row is the window's title bar there (styles.css: titlebar)
if (desktop) document.documentElement.dataset.desktop = desktop.os;

/** The address of the app's own server ("" never: in a browser at least the page's origin). */
export const homeUrl = (): string =>
	desktop
		? desktop.local.url
		: (import.meta.env.VITE_ORBIS_SERVER || location.origin).replace(/\/$/, "");

/** Further servers can be added: only in the desktop app (a web page stays with its server). */
export const canConnect = !!desktop;
