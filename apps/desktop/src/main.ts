// The desktop app: the web app's interface (apps/web, built with --mode desktop) in a window of
// its own, served from orbis://app, and the server on this device for local workspaces
// (local.ts). Further servers are connected in the app itself, like on the web.

import { existsSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join, normalize, sep } from "node:path";
import { pathToFileURL } from "node:url";
import { LANGS, type Lang, makeT } from "@orbis/core/i18n";
import type { MeetingCommand, MeetingStatus } from "@orbis/ui/platform";
import {
	app,
	BrowserWindow,
	ipcMain,
	Notification,
	nativeTheme,
	net,
	protocol,
	shell,
} from "electron";
import { iconPath } from "../../server/src/icons";
import { AfterCall, type Call, CallWatch, readMeetingPrefs, writeMeetingPrefs } from "./calls";
import { appBundle, install, replaceableApp } from "./install";
import { LocalServer } from "./local";
import { HIDDEN, LaunchAgent } from "./login";
import { Meetings } from "./meeting";
import { MeetingPill } from "./pill";
import { pickUpdate, RELEASES, type Release, type Update } from "./updates";

const SCHEME = "orbis";
/** The app's pages: their origin is orbis://app, which every Orbis server lets call its API. */
const APP_URL = `${SCHEME}://app/`;
/** In development the pages come from Vite (`bun run dev` in apps/desktop) instead. */
const DEV_URL = process.env.ORBIS_RENDERER_URL;

// standard and secure: storage, IndexedDB and the origin private file system work as on https
protocol.registerSchemesAsPrivileged([
	{
		scheme: SCHEME,
		privileges: {
			standard: true,
			secure: true,
			supportFetchAPI: true,
			corsEnabled: true,
			stream: true,
		},
	},
]);

if (!app.requestSingleInstanceLock()) app.quit();

const userData = app.getPath("userData");
const mac = process.platform === "darwin";
/** The language of the first workspace's name (the app's own is chosen in its settings). */
const lang = () => (app.getLocale().startsWith("de") ? "de" : "en");
/** dist/ of apps/desktop, inside the packaged app's archive or not. */
const here = join(app.getAppPath(), "dist");
const renderer = join(here, "renderer");
/**
 * The icon in the colour of this version's channel (scripts/build.ts). A package has it from
 * electron-builder; outside one, Electron would show its own, so the window and the Dock get it.
 */
const icon = join(here, "icon.png");
/**
 * The build version, the way the server takes it (ORBIS_BUILD_VERSION): a release's
 * (release.yml), or "dev" outside a package and in builds of the Desktop workflow
 * (package.json: 0.0.0-dev).
 */
const version = app.isPackaged && !app.getVersion().endsWith("-dev") ? app.getVersion() : "dev";
const exe = process.platform === "win32" ? "orbis-server.exe" : "orbis-server";
const server = new LocalServer(
	join(userData, "server"),
	app.isPackaged
		? { cmd: join(process.resourcesPath, "server", exe), args: [] }
		: { cmd: process.env.BUN ?? "bun", args: [join(app.getAppPath(), "../server/src/index.ts")] },
	{
		ORBIS_BUILD_VERSION: version,
		...(DEV_URL ? { ORBIS_APP_ORIGINS: new URL(DEV_URL).origin } : {}),
	},
);

/** The meeting helper next to the server (electron-builder.yml), in development from build/native. */
const helper = app.isPackaged
	? join(process.resourcesPath, "native", "orbis-meeting")
	: join(app.getAppPath(), "build/native", `mac-${process.arch}`, "orbis-meeting");
/** Recordings on their way to the page, and recordings being transcribed again. */
const recordings = join(userData, "recordings");
const meetings = new Meetings(helper, (e) => win?.webContents.send("orbis:meeting", e), recordings);

// ---------- the app's language, starting with the Mac ----------

/** The app's language as the page last said (orbis:language); the system's until then. */
const prefsFile = join(userData, "desktop.json");
let uiLang: Lang = (() => {
	try {
		const saved = JSON.parse(readFileSync(prefsFile, "utf8")).lang;
		return LANGS.find((l) => l === saved) ?? lang();
	} catch {
		return lang();
	}
})();

/** Starting with the Mac: only an installed app (the launch agent starts its program). */
const login =
	mac && app.isPackaged && appBundle(process.execPath)
		? new LaunchAgent(
				join(app.getPath("home"), "Library/LaunchAgents"),
				"app.orbis.desktop",
				process.execPath,
			)
		: undefined;

// ---------- meetings: calls, the pill, the page without a window ----------

const meetingPrefsFile = join(userData, "meetings.json");
let meetingPrefs = readMeetingPrefs(meetingPrefsFile);
/** How the page is doing (orbis:meeting-status). */
let meetingStatus: MeetingStatus = { phase: "idle", recorded: false };
/** Quitting closes the window for good, also while a recording runs. */
let quitting = false;
/**
 * Quitting while a meeting records or is summarized: it ends first (its recording and summary go
 * into the note), then Orbis quits; after `QUIT_WAIT_MS` at the latest.
 */
let quitAfterMeeting: NodeJS.Timeout | null = null;
const QUIT_WAIT_MS = 120_000;
app.on("before-quit", (e) => {
	if (meetingStatus.phase !== "idle" && !quitAfterMeeting) {
		e.preventDefault();
		if (meetingStatus.phase === "recording") meetingCommand("stop");
		quitAfterMeeting = setTimeout(() => {
			meetingStatus = { phase: "idle", recorded: false };
			app.quit();
		}, QUIT_WAIT_MS);
		return;
	}
	quitting = true;
});
/** A command the page has not had yet (its window was closed or still loading): it asks for it. */
let pendingCommand: MeetingCommand | null = null;

/** Tells the page; without one, a window comes for it. A recording starts without showing it. */
function meetingCommand(command: MeetingCommand) {
	if (command === "open") showWindow();
	if (win && !win.webContents.isLoading())
		win.webContents.send("orbis:meeting", { type: "command", command });
	else {
		pendingCommand = command;
		if (!win) createWindow(command === "open");
	}
}

/** The notification that offers to record the call going on. */
let offer: Notification | null = null;
/** The same offer in the pill, where macOS shows no notifications for Orbis (not allowed, a dev build). */
let pillOffer: string | null = null;
function offerRecording(call: Call) {
	const t = makeT(uiLang);
	const title = t("meeting.callTitle", { app: call.name });
	const inPill = () => {
		pillOffer = title;
		updatePill();
	};
	offer?.close();
	if (!Notification.isSupported()) return inPill();
	offer = new Notification({
		title,
		body: t("meeting.callBody"),
		actions: [{ type: "button", text: t("meeting.callRecord") }],
		silent: true,
	});
	offer.on("action", recordCall);
	offer.on("click", recordCall);
	offer.on("failed", inPill);
	offer.show();
}
/** The offer taken: the recording belongs to the call and stops when it ends. */
function recordCall() {
	offer?.close();
	offer = null;
	pillOffer = null;
	afterCall.forCall();
	meetingCommand("record");
}
function withdrawOffer() {
	offer?.close();
	offer = null;
	pillOffer = null;
	updatePill();
}

/** A recording that ran during a call stops once the calls are over. */
const afterCall = new AfterCall(
	() => meetingCommand("stop"),
	// one that records already (the page has not said so yet) is stopped once it has
	() => meetings.cancel(),
);
const calls = new CallWatch(helper, {
	start(call) {
		afterCall.update({ calls: calls.calls.length });
		if (meetingStatus.phase === "idle") offerRecording(call);
	},
	end() {
		afterCall.update({ calls: calls.calls.length });
		if (calls.calls.length) return;
		withdrawOffer();
		// taken, but the page has not started it yet (its window was closed): it is too late now
		if (pendingCommand === "record") {
			pendingCommand = null;
			afterCall.notForCall();
		}
	},
});
function watchCalls() {
	if (meetings.available && meetingPrefs.detectCalls) calls.start();
	else calls.stop();
}

const pill = new MeetingPill(
	() => {
		const t = makeT(uiLang);
		return {
			stop: t("meeting.stop"),
			open: t("meeting.openNote"),
			record: t("meeting.callRecord"),
			dismiss: t("meeting.callDismiss"),
		};
	},
	{
		stop: () => meetingCommand("stop"),
		open: () => meetingCommand("open"),
		// the pill shows the start right away (updatePill: starting)
		record: recordCall,
		dismiss: withdrawOffer,
	},
);
/** While a recording runs and while its summary is made; before, a call's offer if it has one. */
function updatePill() {
	const s = meetingStatus;
	const t = makeT(uiLang);
	if (s.phase === "idle" && pillOffer) return pill.set({ offer: pillOffer });
	if (!s.recorded || s.phase === "idle" || s.phase === "transcribing") return pill.set(null);
	if (s.phase === "recording")
		return pill.set({ since: s.since, lang: s.lang ? s.lang.split("-")[0]!.toUpperCase() : "…" });
	// from the start on: after a click on the offer it does not go away for a moment
	pill.set({ busy: t(`meeting.${s.phase}`) });
}
function meetingStatusChanged(next: MeetingStatus) {
	meetingStatus = next;
	if (quitAfterMeeting && next.phase === "idle") {
		clearTimeout(quitAfterMeeting);
		setImmediate(() => app.quit());
	}
	afterCall.update({ phase: next.phase });
	if (next.phase !== "idle") {
		offer?.close();
		offer = null;
		pillOffer = null;
	}
	updatePill();
}

function showWindow() {
	if (!win) return createWindow();
	if (mac) void app.dock?.show();
	if (win.isMinimized()) win.restore();
	win.show();
	win.focus();
}

/**
 * The app's files for orbis://app/<path>; every other path is the app itself (index.html).
 * /icon.svg & co. in the colour of this version's channel, like the server answers them.
 */
function serve(req: Request): Promise<Response> {
	const asked = iconPath(decodeURIComponent(new URL(req.url).pathname), version);
	const path = normalize(join(renderer, asked));
	const inside = path.startsWith(renderer + sep) && existsSync(path) && statSync(path).isFile();
	return net.fetch(pathToFileURL(inside ? path : join(renderer, "index.html")).toString());
}

// ---------- the window ----------

const stateFile = join(userData, "window.json");
type Bounds = { x?: number; y?: number; width: number; height: number; maximized?: boolean };
const readBounds = (): Bounds => {
	try {
		return JSON.parse(readFileSync(stateFile, "utf8"));
	} catch {
		return { width: 1280, height: 840 };
	}
};

let win: BrowserWindow | null = null;

// no title bar: the app's top row is the window's (packages/ui: titlebar in styles.css). On a Mac
// the traffic lights sit in it; elsewhere the window's buttons are drawn over its right end
const TOP_ROW = 44;
/** The page's background (packages/ui/src/theme.css) under the window's buttons, and their colour. */
const overlay = () =>
	nativeTheme.shouldUseDarkColors
		? { color: "#121212", symbolColor: "#a3a3a3", height: TOP_ROW }
		: { color: "#f7f6f3", symbolColor: "#6b6b6b", height: TOP_ROW };
nativeTheme.on("updated", () => {
	if (win && !mac) win.setTitleBarOverlay(overlay());
});

/** `show` false: for the page alone (a recording asked for while no window was open). */
function createWindow(show = true) {
	if (mac && show) void app.dock?.show();
	const bounds = readBounds();
	win = new BrowserWindow({
		...bounds,
		minWidth: 360,
		minHeight: 480,
		show: false,
		title: "Orbis",
		titleBarStyle: "hidden",
		...(mac ? { trafficLightPosition: { x: 16, y: 15 } } : { titleBarOverlay: overlay() }),
		backgroundColor: nativeTheme.shouldUseDarkColors ? "#191919" : "#f7f6f3",
		...(process.platform === "linux" || !app.isPackaged ? { icon } : {}),
		webPreferences: {
			preload: join(here, "preload.cjs"),
			contextIsolation: true,
			sandbox: true,
			// servers in the LAN often speak plain http (http://nas:8480); the app's pages are secure
			allowRunningInsecureContent: true,
		},
	});
	if (bounds.maximized) win.maximize();
	if (show) win.once("ready-to-show", () => win?.show());
	win.on("close", (e) => {
		if (!win) return;
		// the page writes the recording into its note: it goes on without the window
		if (!quitting && meetingStatus.phase !== "idle") {
			e.preventDefault();
			win.hide();
			return;
		}
		writeFileSync(
			stateFile,
			JSON.stringify({ ...win.getNormalBounds(), maximized: win.isMaximized() }),
		);
	});
	win.on("closed", () => {
		win = null;
		meetings.kill();
		meetingStatusChanged({ phase: "idle", recorded: false });
	});
	// a page that crashed can neither stop a recording nor write it: it ends with it
	win.webContents.on("render-process-gone", () => {
		meetings.kill();
		meetingStatusChanged({ phase: "idle", recorded: false });
	});
	// a page that starts anew (a reload) knows of no recording: it ends with the page before
	win.webContents.on("did-navigate", () => {
		meetings.kill();
		meetingStatusChanged({ phase: "idle", recorded: false });
	});
	// in full screen a Mac shows no traffic lights: the row needs no room for them
	const fullScreen = (on: boolean) =>
		void win?.webContents.executeJavaScript(
			`document.documentElement.toggleAttribute("data-fullscreen", ${on})`,
		);
	win.on("enter-full-screen", () => fullScreen(true));
	win.on("leave-full-screen", () => fullScreen(false));

	// links to elsewhere open in the browser; the window stays the app
	win.webContents.setWindowOpenHandler(({ url }) => {
		if (/^(https?|mailto):/.test(url)) void shell.openExternal(url);
		return { action: "deny" };
	});
	win.webContents.on("will-navigate", (e, url) => {
		if (url.startsWith(APP_URL) || (DEV_URL && url.startsWith(DEV_URL))) return;
		e.preventDefault();
		if (/^(https?|mailto):/.test(url)) void shell.openExternal(url);
	});
	void win.loadURL(DEV_URL ?? APP_URL);
}

// what the page asks for (preload.ts)
ipcMain.on("orbis:local", (e) => (e.returnValue = server.local));
ipcMain.handle("orbis:renew", () => server.signIn(lang(), true));
// a newer release of this version's channel with an installer for this system (updates.ts)
let found: Update | null = null;
ipcMain.handle("orbis:update", async () => {
	if (version === "dev") return null;
	const res = await net.fetch(RELEASES, { headers: { accept: "application/vnd.github+json" } });
	if (!res.ok) throw new Error(`GitHub: ${res.status}`);
	found = pickUpdate((await res.json()) as Release[], version, {
		platform: process.platform,
		arch: process.arch,
		appImage: !!process.env.APPIMAGE,
	});
	return found;
});
// the app installs the update itself, then starts again (install.ts): on a Mac, when it may
// replace its .app; elsewhere the page opens the installer in the browser
const replaceable = version === "dev" ? null : replaceableApp(process.platform, process.execPath);
const updateDir = join(userData, "update");
ipcMain.on("orbis:can-install", (e) => (e.returnValue = !!replaceable));
// one installation at a time, also when a new window asks again (macOS keeps the app without one)
let installing: Promise<void> | null = null;
ipcMain.handle("orbis:install", () => {
	if (!replaceable || !found) throw new Error("no update to install");
	installing ??= install(found, {
		app: replaceable,
		dir: updateDir,
		pid: process.pid,
		args: process.argv.slice(1),
		fetch: net.fetch,
	}).then(
		() => {
			setImmediate(() => app.quit());
		},
		(e) => {
			installing = null;
			throw e;
		},
	);
	return installing;
});
// meetings (meeting.ts): only where the helper runs
ipcMain.on("orbis:meeting-available", (e) => (e.returnValue = meetings.available));
ipcMain.handle("orbis:meeting-start", (_e, lang: string) => meetings.start(lang));
ipcMain.handle("orbis:meeting-stop", () => meetings.stop());
ipcMain.handle("orbis:meeting-languages", () => meetings.languages());
ipcMain.handle("orbis:meeting-transcribe", (_e, audio: Uint8Array, lang: string) =>
	meetings.transcribe(audio, lang),
);
ipcMain.on("orbis:meeting-status", (_e, status: MeetingStatus) => meetingStatusChanged(status));
ipcMain.handle("orbis:meeting-take", () => {
	const command = pendingCommand;
	pendingCommand = null;
	return command;
});
ipcMain.handle("orbis:meeting-detect", () => meetingPrefs.detectCalls);
ipcMain.handle("orbis:meeting-set-detect", (_e, on: boolean) => {
	meetingPrefs = { ...meetingPrefs, detectCalls: !!on };
	writeMeetingPrefs(meetingPrefsFile, meetingPrefs);
	watchCalls();
	// calls are noticed only while Orbis runs: it starts with the Mac, into the background
	login?.set(!!on);
});
ipcMain.handle("orbis:meeting-summarize", (_e, transcript: string, lang: string) =>
	meetings.summarize(transcript, lang),
);
// the app's language: the meeting's pill and the offer to record a call speak it
ipcMain.on("orbis:language", (_e, choice: unknown) => {
	const next = LANGS.find((l) => l === choice);
	if (!next || next === uiLang) return;
	uiLang = next;
	writeFileSync(prefsFile, JSON.stringify({ lang: uiLang }));
	pill.relabel();
});
// the theme chosen in the app (system, light, dark): the window's buttons and menus follow it
ipcMain.on("orbis:theme", (_e, choice: unknown) => {
	if (choice === "system" || choice === "light" || choice === "dark")
		nativeTheme.themeSource = choice;
});

app.on("second-instance", () => showWindow());

app.on("window-all-closed", () => {
	// on a Mac it goes on without a window, in the Dock (and watches for calls, if asked to)
	if (!mac) app.quit();
});
app.on("activate", () => {
	// hidden while a recording went on without it (closed), or made for a call's recording
	if (win) showWindow();
	else if (server.local) createWindow();
});
app.on("will-quit", () => {
	calls.stop();
	pill.destroy();
	meetings.kill();
	server.stop();
});

/** Started at login (login.ts) with call watching on: without a window, the Dock keeps it at hand. */
const hidden = process.argv.includes(HIDDEN) && meetings.available && meetingPrefs.detectCalls;

app.whenReady().then(async () => {
	if (mac && !app.isPackaged) app.dock?.setIcon(icon);
	login?.refresh();
	// what the last update left (its DMG), and recordings a crash left on their way
	rmSync(updateDir, { recursive: true, force: true });
	rmSync(recordings, { recursive: true, force: true });
	watchCalls();
	protocol.handle(SCHEME, serve);
	try {
		await server.start(lang());
	} catch (e) {
		const { dialog } = await import("electron");
		dialog.showErrorBox("Orbis", (e as Error).message);
		app.exit(1);
		return;
	}
	if (!hidden) createWindow();
});
