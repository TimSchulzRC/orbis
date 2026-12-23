// Where the app runs. In a browser its own server is the one that served it, or the one it was built
// for (VITE_ORBIS_SERVER, for a web app served by another host). In the desktop app (apps/desktop)
// it is the server running on this device – its local workspaces work without a network. Both can
// connect to further servers (accounts.ts).
import type { User } from "@orbis/core/api";
import type {
	DictationEntry,
	DictationMicrophone,
	DictationShortcut,
	DictationWord,
	InputDevice,
} from "@orbis/core/dictation";
import type { ReleaseChanges } from "@orbis/core/release";

export type { DictationEntry, DictationMicrophone, DictationShortcut, DictationWord, InputDevice };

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
	 * from GitHub, its release page and what it and the releases before it change; null when there
	 * is none, and always for a dev build. `installed`: what the last update brought.
	 */
	checkUpdate(): Promise<{
		update: { version: string; url: string; page?: string; changes: ReleaseChanges[] } | null;
		installed: ReleaseChanges[];
	}>;
	/** Whether the app installs an update itself (installUpdate); otherwise the page opens its installer. */
	canInstall: boolean;
	/** Installs the update the last checkUpdate found and starts the app again: it quits right after. */
	installUpdate(): Promise<void>;
	/** Dictation in any app, on a Mac with Apple Silicon and macOS 26 or later; elsewhere missing. */
	dictation?: DictationBridge;
	/** The app's language: the menu bar and the dictation's pill speak it. */
	language(lang: string): void;
}

/** What the person chooses for dictation (apps/desktop/src/dictation.ts keeps it). */
export interface DictationSettings {
	enabled: boolean;
	/** A language of the speech recognition ("de-DE"); null: the app's language. */
	lang: string | null;
	/** The microphone it listens to while connected; null: the one macOS uses. */
	microphone: DictationMicrophone | null;
	/** The keys that dictate while held. */
	shortcut: DictationShortcut;
	/** Words the recognition writes this way. */
	words: DictationWord[];
	/** Words corrected in the text after a dictation join the dictionary. */
	learn: boolean;
	/** Tidy the text with Apple Intelligence (filler words, corrections). */
	clean: boolean;
}

/** A change to the settings, and whether Orbis starts with the Mac. */
export type DictationPatch = Partial<DictationSettings> & { login?: boolean };

export interface DictationStatus extends DictationSettings {
	/** Orbis starts with the Mac, into the menu bar; null where it cannot (not an installed app). */
	login: boolean | null;
	/** Whether Orbis may read the key and paste (Accessibility); null until known. */
	accessibility: boolean | null;
	/** Whether Orbis may use the microphone; null until known. */
	microphoneAllowed: boolean | null;
	/** The microphones connected to the Mac now, as the helper last reported them. */
	microphones: InputDevice[];
	/** off: not enabled; starting: the helper loads; preparing: the speech model downloads. */
	state: "off" | "starting" | "preparing" | "ready" | "listening" | "processing";
	/** The language the helper recognizes ("de-DE"), once ready. */
	active: string | null;
	/** Whether tidying works for this language on this Mac (Apple Intelligence); null until known. */
	canClean: boolean | null;
	/** Why dictation does not work: the helper's error code ("language", "assets", "crashed", …). */
	error: string | null;
	/** Waiting for the new shortcut to be pressed (recordShortcut). */
	recording: boolean;
}

/** Dictation in any app (apps/desktop/src/dictation.ts). */
export interface DictationBridge {
	status(): Promise<DictationStatus>;
	set(patch: DictationPatch): Promise<DictationStatus>;
	/** The languages the speech recognition knows on this Mac ("de-DE", …). */
	languages(): Promise<string[]>;
	/** Asks macOS for the permissions and opens System Settings where the missing one is granted. */
	grant(): void;
	/** The next keys pressed become the shortcut (Esc keeps the old one); the status follows. */
	recordShortcut(): void;
	onStatus(listener: (status: DictationStatus) => void): () => void;
	/** What was dictated, newest first: kept on this Mac, to copy again. */
	history(): Promise<DictationEntry[]>;
	/** Removes the text dictated `at`, or (without) the whole history; the history follows. */
	forget(at?: number): Promise<DictationEntry[]>;
	onHistory(listener: (history: DictationEntry[]) => void): () => void;
}

declare global {
	interface Window {
		orbisDesktop?: DesktopBridge;
	}
}

export const desktop: DesktopBridge | undefined =
	typeof window !== "undefined" ? window.orbisDesktop : undefined;
/** The Mac app: the window's buttons (traffic lights) are at the start of the top row. */
export const macApp = desktop?.os === "darwin";

// the app's top row is the window's title bar there (styles.css: titlebar)
if (desktop) document.documentElement.dataset.desktop = desktop.os;

/** The address of the app's own server ("" never: in a browser at least the page's origin). */
export const homeUrl = (): string =>
	desktop
		? desktop.local.url
		: (import.meta.env.VITE_ORBIS_SERVER || location.origin).replace(/\/$/, "");
