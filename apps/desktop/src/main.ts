// The desktop app: the web app's interface (apps/web, built with --mode desktop) in a window of
// its own, served from orbis://app, and the server on this device for local workspaces
// (local.ts). Further servers are connected in the app itself, like on the web.

import { existsSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { release } from "node:os";
import { join, normalize, sep } from "node:path";
import { pathToFileURL } from "node:url";
import { LANGS, type Lang, makeT } from "@orbis/core/i18n";
import type { DictationPatch } from "@orbis/ui/platform";
import {
	app,
	BrowserWindow,
	clipboard,
	ipcMain,
	Menu,
	nativeImage,
	nativeTheme,
	net,
	protocol,
	shell,
	Tray,
} from "electron";
import { iconPath } from "../../server/src/icons";
import { Dictation, dictationSupported, helperLanguages } from "./dictation";
import { appBundle, install, replaceableApp } from "./install";
import { FIRST_PORT, LocalServer } from "./local";
import { HIDDEN, LaunchAgent } from "./login";
import { trayMenu } from "./tray";
import {
	changesSince,
	installedChanges,
	pickUpdate,
	RELEASES,
	type Release,
	type Update,
} from "./updates";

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
 * (release.yml), or "dev" outside a package and in builds of the Desktop and PR build workflows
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
	version === "dev" ? FIRST_PORT.dev : FIRST_PORT.release,
);

/** The Mac's helper next to the server (electron-builder.yml), in development from build/native. */
const helper = app.isPackaged
	? join(process.resourcesPath, "native", "orbis-meeting")
	: join(app.getAppPath(), "build/native", `mac-${process.arch}`, "orbis-meeting");

// ---------- dictation and the menu bar ----------

/** What the app itself remembers: its language, the version that ran last and the one it replaced. */
const prefsFile = join(userData, "desktop.json");
let prefs: { lang?: string; version?: string; previous?: string } = (() => {
	try {
		return JSON.parse(readFileSync(prefsFile, "utf8"));
	} catch {
		return {};
	}
})();
function savePrefs(patch: typeof prefs) {
	prefs = { ...prefs, ...patch };
	writeFileSync(prefsFile, JSON.stringify(prefs));
}
// not a second start, which quits right away: an older copy would count as the version replaced
if (version !== "dev" && prefs.version !== version && app.hasSingleInstanceLock())
	savePrefs({ version, previous: prefs.version });

/** The app's language as the page last said (orbis:language); the system's until then. */
let uiLang: Lang = LANGS.find((l) => l === prefs.lang) ?? lang();

const APP_ID = "app.orbis.desktop";
/** The installed app's bundle id: Orbis Dev has one of its own, and so its own launch agent. */
function bundleId(bundle: string): string {
	try {
		const plist = readFileSync(join(bundle, "Contents/Info.plist"), "utf8");
		return /<key>CFBundleIdentifier<\/key>\s*<string>([^<]+)<\/string>/.exec(plist)?.[1] ?? APP_ID;
	} catch {
		return APP_ID;
	}
}

/** Starting with the Mac: only an installed app (the launch agent starts its program). */
const bundle = mac && app.isPackaged ? appBundle(process.execPath) : null;
const login = bundle
	? new LaunchAgent(
			join(app.getPath("home"), "Library/LaunchAgents"),
			bundleId(bundle),
			process.execPath,
		)
	: undefined;

const dictation = new Dictation(helper, join(userData, "dictation.json"), {
	available: dictationSupported(process.platform, release()) && existsSync(helper),
	ui: () => uiLang,
	login,
	languages: () => helperLanguages(helper),
	onStatus: (status) => {
		win?.webContents.send("orbis:dictation", status);
		updateTray();
	},
	onHistory: (history) => win?.webContents.send("orbis:dictation-history", history),
});

/** Where System Settings grants what dictation lacks. */
const PRIVACY = "x-apple.systempreferences:com.apple.preference.security?Privacy_";
function grantDictation() {
	const s = dictation.status();
	// macOS asks itself for what it was never asked for (the microphone, the first time)
	dictation.grant();
	if (s.accessibility === false) void shell.openExternal(`${PRIVACY}Accessibility`);
	else if (s.microphoneAllowed === false) void shell.openExternal(`${PRIVACY}Microphone`);
}

/** The menu bar's icon while dictation is on (tray.ts). */
let tray: Tray | null = null;
let languages: string[] = [];
function updateTray() {
	const s = dictation.status();
	if (!mac || !dictation.available || !s.enabled) {
		// turned off without a window: the Dock icon comes back, or nothing would show Orbis runs
		if (tray) void app.dock?.show();
		tray?.destroy();
		tray = null;
		return;
	}
	if (!tray) {
		// "Template": black and clear, macOS colours it for the menu bar (and takes the @2x)
		tray = new Tray(nativeImage.createFromPath(join(here, "trayTemplate.png")));
		tray.setToolTip("Orbis");
		void dictation.languages().then((found) => {
			languages = found;
			updateTray();
		});
	}
	const last = dictation.last;
	tray.setContextMenu(
		Menu.buildFromTemplate(
			trayMenu(s, languages, uiLang, makeT(uiLang), {
				set: (patch) => dictation.set(patch),
				grant: grantDictation,
				toggle: () => dictation.toggle(),
				record: () => dictation.recordShortcut(),
				// the settings over Heute (SettingsRedirect in the page)
				settings: (section) => showWindow(`#/settings/${section}`),
				copyLast: last ? () => clipboard.writeText(last) : undefined,
				open: () => showWindow(),
				quit: () => app.quit(),
			}),
		),
	);
}

/** A window asked for from the menu bar before the local server was there: opened once it is. */
let wanted: string | null = null;

/** The window, at `hash` ("#/settings/history") if given. */
function showWindow(hash = "") {
	// the window only once the local server is there (the menu bar is there before it)
	if (!win) {
		if (server.local) createWindow(hash);
		else wanted = hash;
		return;
	}
	if (win.isMinimized()) win.restore();
	win.show();
	win.focus();
	if (hash) void win.webContents.executeJavaScript(`location.hash = ${JSON.stringify(hash)}`);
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

function createWindow(hash = "") {
	if (mac) void app.dock?.show();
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
	win.once("ready-to-show", () => win?.show());
	win.on("close", () => {
		if (!win) return;
		writeFileSync(
			stateFile,
			JSON.stringify({ ...win.getNormalBounds(), maximized: win.isMaximized() }),
		);
	});
	win.on("closed", () => (win = null));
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
	void win.loadURL((DEV_URL ?? APP_URL) + hash);
}

// what the page asks for (preload.ts)
ipcMain.on("orbis:local", (e) => (e.returnValue = server.local));
ipcMain.handle("orbis:renew", () => server.signIn(lang(), true));
// a newer release of this version's channel with an installer for this system (updates.ts)
let found: Update | null = null;
ipcMain.handle("orbis:update", async () => {
	if (version === "dev") return { update: null, installed: [] };
	const res = await net.fetch(RELEASES, { headers: { accept: "application/vnd.github+json" } });
	if (!res.ok) throw new Error(`GitHub: ${res.status}`);
	const releases = (await res.json()) as Release[];
	found = pickUpdate(releases, version, {
		platform: process.platform,
		arch: process.arch,
		appImage: !!process.env.APPIMAGE,
	});
	return {
		// what it brings, shown on hovering the update button
		update: found && { ...found, changes: changesSince(releases, version, found.version) },
		// what the last one brought, listed in the settings
		installed: installedChanges(releases, version, prefs.previous),
	};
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
// dictation (dictation.ts): only where the helper runs
ipcMain.on("orbis:dictation-available", (e) => (e.returnValue = dictation.available));
ipcMain.handle("orbis:dictation-status", () => dictation.status());
ipcMain.handle("orbis:dictation-set", (_e, patch: DictationPatch) => dictation.set(patch));
ipcMain.handle("orbis:dictation-languages", () => dictation.languages());
ipcMain.on("orbis:dictation-grant", () => grantDictation());
ipcMain.on("orbis:dictation-record", () => dictation.recordShortcut());
ipcMain.handle("orbis:dictation-history", () => dictation.history());
ipcMain.handle("orbis:dictation-forget", (_e, at?: number) =>
	dictation.forget(typeof at === "number" ? at : undefined),
);
// the app's language: the menu bar and the dictation's pill speak it
ipcMain.on("orbis:language", (_e, choice: unknown) => {
	const next = LANGS.find((l) => l === choice);
	if (!next || next === uiLang) return;
	uiLang = next;
	savePrefs({ lang: uiLang });
	dictation.languageChanged();
	updateTray();
});
// the theme chosen in the app (system, light, dark): the window's buttons and menus follow it
ipcMain.on("orbis:theme", (_e, choice: unknown) => {
	if (choice === "system" || choice === "light" || choice === "dark")
		nativeTheme.themeSource = choice;
});

app.on("second-instance", () => showWindow());

app.on("window-all-closed", () => {
	if (!mac) app.quit();
	// with dictation it lives on in the menu bar: no Dock icon without a window
	else if (tray) app.dock?.hide();
});
app.on("activate", () => {
	if (!win && server.local) createWindow();
});
app.on("will-quit", () => {
	dictation.kill();
	server.stop();
});

/** Started at login (login.ts) with dictation on: into the menu bar, without a window. */
const hidden = process.argv.includes(HIDDEN) && dictation.available && dictation.status().enabled;

app.whenReady().then(async () => {
	if (mac && !app.isPackaged) app.dock?.setIcon(icon);
	if (hidden) app.dock?.hide();
	login?.refresh();
	dictation.start();
	updateTray();
	// what the last update left (its DMG)
	rmSync(updateDir, { recursive: true, force: true });
	protocol.handle(SCHEME, serve);
	try {
		await server.start(lang());
	} catch (e) {
		const { dialog } = await import("electron");
		dialog.showErrorBox("Orbis", (e as Error).message);
		app.exit(1);
		return;
	}
	if (!hidden || wanted !== null) createWindow(wanted ?? "");
});
