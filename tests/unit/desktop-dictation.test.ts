// The desktop app's side of dictation (apps/desktop/src/dictation.ts, login.ts, tray.ts) with a
// stand-in for the Swift helper: a shell script that answers like `orbis-meeting dictate`.
import { afterAll, expect, test } from "bun:test";
import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { makeT } from "@orbis/core/i18n";
import type { DictationStatus } from "@orbis/ui/platform";
import {
	Dictation,
	dictationSupported,
	helperLanguages,
	historyFile,
	type LoginItem,
	readDictationHistory,
	readDictationSettings,
} from "../../apps/desktop/src/dictation";
import { HIDDEN, LaunchAgent, launchAgent } from "../../apps/desktop/src/login";
import { trayMenu, trayStatus } from "../../apps/desktop/src/tray";
import { removeTempDirs, tempDir } from "../support/helpers";

const dir = tempDir("orbis-dictation-");
afterAll(removeTempDirs);

function helper(name: string, script: string) {
	const path = join(dir, name);
	writeFileSync(path, `#!/bin/sh\n${script}\n`);
	chmodSync(path, 0o755);
	return path;
}

// dictate: reports its permissions, then answers each line on stdin
const log = join(dir, "commands.log");
const fake = helper(
	"fake",
	`case "$1" in
languages)
  echo 'not json'
  echo '{"type":"languages","languages":["de-DE","en-US",3]}' ;;
dictate)
  echo '{"type":"permission","accessibility":false}'
  echo '{"type":"microphones","microphones":[{"id":"BuiltIn","name":"MacBook Pro-Mikrofon","default":true},{"id":"USB-1","name":"Yeti"},{"name":"no id"}]}'
  while read line; do
    echo "$line" >> "${log}"
    case "$line" in
      *'"config"'*)
        lang=$(echo "$line" | sed 's/.*"lang":"\\([^"]*\\)".*/\\1/')
        echo '{"type":"ready","lang":"'"$lang"'","clean":true}' ;;
      *'"ask"'*)
        echo '{"type":"permission","accessibility":true,"microphone":true}' ;;
      *'"record"'*)
        echo '{"type":"shortcut","key":2,"mods":["opt","ctrl"],"char":"d"}' ;;
      *'"toggle"'*)
        echo '{"type":"state","state":"listening"}'
        echo '{"type":"text","text":"Hallo Welt."}'
        echo '{"type":"state","state":"idle"}'
        echo '{"type":"learned","word":"Seeburger","heard":"See Burger"}'
        echo '{"type":"lang","lang":"fr-FR"}' ;;
    esac
  done ;;
esac`,
);

const until = async (check: () => boolean, ms = 3000) => {
	const end = Date.now() + ms;
	while (!check()) {
		if (Date.now() > end) throw new Error("timed out");
		await Bun.sleep(10);
	}
};

class FakeLogin implements LoginItem {
	enabled = false;
	set(on: boolean) {
		this.enabled = on;
	}
}

function make(
	file: string,
	program = fake,
	login?: LoginItem,
	languages: () => Promise<string[]> = () => Promise.resolve(["de-DE", "en-US"]),
) {
	const seen: DictationStatus[] = [];
	const d = new Dictation(program, file, {
		available: true,
		ui: () => "de",
		login,
		languages,
		onStatus: (s) => seen.push(s),
		restartDelay: 10,
	});
	return { d, seen };
}

test("settings: defaults, and what is wrong in the file falls back to them", () => {
	expect(readDictationSettings(join(dir, "missing.json"))).toEqual({
		enabled: false,
		lang: null,
		microphone: null,
		shortcut: { key: 63, mods: [] },
		clean: true,
		words: [],
		learn: true,
	});
	const file = join(dir, "odd.json");
	writeFileSync(
		file,
		JSON.stringify({
			enabled: true,
			shortcut: "capsLock",
			lang: "",
			microphone: { id: "USB-1" },
			clean: "yes",
			words: [{ word: " Seeburger ", heard: ["See Burger", "seeburger", 3] }, { word: "" }, "x"],
		}),
	);
	expect(readDictationSettings(file)).toEqual({
		enabled: true,
		lang: null,
		// without its name, the UID stands in for it
		microphone: { id: "USB-1", name: "USB-1" },
		shortcut: { key: 63, mods: [] },
		clean: true,
		words: [{ word: "Seeburger", heard: ["See Burger"] }],
		learn: true,
	});
});

test("turned on: the helper runs, is asked for permissions and gets the app's language", async () => {
	rmSync(log, { force: true });
	const file = join(dir, "on.json");
	const login = new FakeLogin();
	const { d } = make(file, fake, login);
	expect(d.status()).toMatchObject({ enabled: false, state: "off", login: false });

	d.set({ enabled: true });
	// on: it starts with the Mac too
	expect(login.enabled).toBe(true);
	await until(() => d.status().state === "ready");
	expect(d.status()).toMatchObject({
		enabled: true,
		active: "de",
		canClean: true,
	});
	// the answer to "ask": by then the helper has logged both lines
	await until(() => d.status().accessibility === true);
	const sent = readFileSync(log, "utf8")
		.trim()
		.split("\n")
		.map((l) => JSON.parse(l));
	expect(sent[0]).toEqual({
		type: "config",
		lang: "de",
		microphone: null,
		shortcut: { key: 63, mods: [] },
		clean: true,
		words: [],
		learn: true,
		ui: "de",
	});
	expect(sent[1]).toEqual({ type: "ask" });
	// kept for the next start of the app
	expect(readDictationSettings(file).enabled).toBe(true);

	// the microphones the helper reports; the one picked goes to it, and is kept with its name
	expect(d.status().microphones).toEqual([
		{ id: "BuiltIn", name: "MacBook Pro-Mikrofon", default: true },
		{ id: "USB-1", name: "Yeti" },
	]);
	d.set({ microphone: { id: "USB-1", name: "Yeti" } });
	expect(readDictationSettings(file).microphone).toEqual({ id: "USB-1", name: "Yeti" });
	await until(() => readFileSync(log, "utf8").includes('"microphone":"USB-1"'));
	d.set({ microphone: null });
	expect(d.status().microphone).toBeNull();

	// another language goes to the running helper
	d.set({ lang: "en-US", words: [{ word: "Orbis", heard: ["Orbit"] }] });
	await until(() => d.status().active === "en-US");
	expect(readFileSync(log, "utf8")).toContain('"words":[{"word":"Orbis","heard":["Orbit"]}]');

	// a new shortcut: the helper reads it, this side keeps it and passes it on
	d.recordShortcut();
	expect(d.status().recording).toBe(true);
	await until(() => !d.status().recording);
	expect(d.status().shortcut).toEqual({ key: 2, mods: ["ctrl", "opt"], char: "d" });
	expect(readDictationSettings(file).shortcut).toEqual({
		key: 2,
		mods: ["ctrl", "opt"],
		char: "d",
	});

	// a dictation from the menu bar: its text goes into the history (and "copy last"), a
	// correction is learned
	d.toggle();
	await until(() => d.last === "Hallo Welt.");
	expect(d.history().map((e) => e.text)).toEqual(["Hallo Welt."]);
	expect(readDictationHistory(historyFile(file))).toEqual(d.history());
	await until(() => d.status().words.length === 2);
	expect(d.status().words[1]).toEqual({ word: "Seeburger", heard: ["See Burger"], learned: true });
	// another language picked in the pill: kept, and the helper gets it back with the rest
	await until(() => d.status().lang === "fr-FR");
	expect(readDictationSettings(file).lang).toBe("fr-FR");
	await until(() => d.status().active === "fr-FR");
	await until(() => d.status().state === "ready");

	d.set({ enabled: false });
	expect(d.status().state).toBe("off");
	expect(login.enabled).toBe(false);
	d.kill();
});

test("the history: newest first, kept across starts, at most 50, removed one by one or all", async () => {
	const file = join(dir, "history.json");
	expect(historyFile(file)).toBe(join(dir, "history-history.json"));
	const histories: string[][] = [];
	const seen: DictationStatus[] = [];
	const make2 = () =>
		new Dictation(fake, file, {
			available: true,
			ui: () => "de",
			languages: () => Promise.resolve([]),
			onStatus: (s) => seen.push(s),
			onHistory: (h) => histories.push(h.map((e) => e.text)),
			restartDelay: 10,
		});
	const d = make2();
	expect(d.history()).toEqual([]);
	expect(d.last).toBeNull();
	d.set({ enabled: true });
	await until(() => d.status().state === "ready");
	d.toggle();
	await until(() => d.history().length === 1);
	d.toggle();
	await until(() => d.history().length === 2);
	expect(histories).toEqual([["Hallo Welt."], ["Hallo Welt.", "Hallo Welt."]]);
	// two texts in the same millisecond still have keys of their own, the newer one first
	const [newer, older] = d.history();
	expect(newer!.at).toBeGreaterThan(older!.at);
	d.kill();

	// the next start of the app has them, "copy last" too
	const again = make2();
	expect(again.history()).toEqual(d.history());
	expect(again.last).toBe("Hallo Welt.");
	const statuses = seen.length;
	expect(again.forget(newer!.at)).toEqual([older!]);
	// the menu bar hears of it ("copy last")
	expect(seen.length).toBe(statuses + 1);
	expect(readDictationHistory(historyFile(file))).toEqual([older!]);
	expect(again.forget()).toEqual([]);
	expect(again.last).toBeNull();
	expect(readDictationHistory(historyFile(file))).toEqual([]);

	// what is odd in the file is left out, and no more than 50 are read
	writeFileSync(
		historyFile(file),
		JSON.stringify([
			{ text: "ok", at: 2 },
			{ text: "", at: 1 },
			{ text: "no time" },
			"x",
			...Array.from({ length: 60 }, (_, i) => ({ text: `t${i}`, at: -i })),
		]),
	);
	const read = readDictationHistory(historyFile(file));
	expect(read).toHaveLength(50);
	expect(read[0]).toEqual({ text: "ok", at: 2 });
	expect(readDictationHistory(join(dir, "none.json"))).toEqual([]);
});

test("a helper that keeps ending is started again a few times, then gives up", async () => {
	const dying = helper("dying", `echo '{"type":"permission","accessibility":true}'; exit 1`);
	const { d } = make(join(dir, "dying.json"), dying);
	d.set({ enabled: true });
	await until(() => d.status().error === "crashed", 5000);
	expect(d.status().state).toBe("off");
	d.kill();
});

test("languages: asked once, again only when there were none", async () => {
	let asked = 0;
	const answers = [[], ["de-DE", "en-US"]];
	const { d } = make(join(dir, "langs.json"), fake, undefined, () => {
		asked++;
		return Promise.resolve(answers.shift() ?? ["xx"]);
	});
	expect(await d.languages()).toEqual([]);
	expect(await d.languages()).toEqual(["de-DE", "en-US"]);
	expect(await d.languages()).toEqual(["de-DE", "en-US"]);
	expect(asked).toBe(2);
});

test("the launch agent starts the app hidden; each installation keeps to its own", () => {
	const plist = launchAgent(
		"app.orbis.desktop.login",
		"/Applications/Orbis & Co.app/x",
		"app.orbis.desktop",
	);
	expect(plist).toContain("<string>/Applications/Orbis &amp; Co.app/x</string>");
	expect(plist).toContain(`<string>${HIDDEN}</string>`);
	expect(plist).toContain("<key>RunAtLoad</key>");

	const agents = join(dir, "LaunchAgents");
	const file = join(agents, "app.orbis.desktop.login.plist");
	// two installations share the bundle id, so the file: real ones, so that one "is gone" later
	const apps = (name: string) => {
		const path = join(dir, `${name}.app/Contents/MacOS/Orbis`);
		mkdirSync(join(path, ".."), { recursive: true });
		writeFileSync(path, "");
		return new LaunchAgent(agents, "app.orbis.desktop", path);
	};
	const orbis = apps("Orbis & Co");
	const dev = apps("Orbis Dev");
	expect(orbis.enabled).toBe(false);
	orbis.set(true);
	expect(readFileSync(file, "utf8")).toContain("Orbis &amp; Co.app");
	expect(orbis.enabled).toBe(true);
	// the other installation neither counts it as its own, nor takes it over or removes it
	expect(dev.enabled).toBe(false);
	dev.refresh();
	dev.set(false);
	expect(orbis.enabled).toBe(true);
	// once the app it starts is gone, the next one that runs takes it over
	rmSync(join(dir, "Orbis & Co.app"), { recursive: true });
	dev.refresh();
	expect(dev.enabled).toBe(true);
	dev.set(false);
	expect(existsSync(file)).toBe(false);
});

test("the menu bar: state, the missing permission, languages by name, microphones", () => {
	const t = makeT("de");
	const status: DictationStatus = {
		enabled: true,
		lang: "en-US",
		microphone: { id: "AirPods", name: "AirPods Pro" },
		microphones: [
			{ id: "BuiltIn", name: "MacBook Pro-Mikrofon", default: true },
			{ id: "USB-1", name: "Yeti" },
		],
		shortcut: { key: 63, mods: [] },
		clean: true,
		words: [],
		learn: true,
		recording: false,
		login: true,
		accessibility: false,
		microphoneAllowed: true,
		state: "ready",
		active: "en-US",
		canClean: true,
		error: null,
	};
	expect(trayStatus(status, t)).toBe("Orbis braucht die Erlaubnis für Bedienungshilfen");
	expect(trayStatus({ ...status, accessibility: true }, t)).toBe("Bereit: fn halten");
	expect(trayStatus({ ...status, error: "language" }, t)).toContain("keine Spracherkennung");

	const calls: unknown[] = [];
	const menu = trayMenu(status, ["en-US", "de-DE"], "de", t, {
		set: (p) => calls.push(p),
		grant: () => calls.push("grant"),
		toggle: () => calls.push("toggle"),
		record: () => calls.push("record"),
		settings: (section) => calls.push(`settings:${section}`),
		open: () => calls.push("open"),
		quit: () => calls.push("quit"),
	});
	const labels = menu.map((m) => m.label ?? m.type);
	expect(labels).toContain("Erlauben …");
	expect(labels).toContain("Diktat starten");
	expect(labels).toContain("Wörterbuch …");
	// the dictionary and the history open their sections of the settings
	type Clickable = { label?: string; click?: () => void };
	(menu.find((m) => m.label === "Wörterbuch …") as Clickable).click?.();
	(menu.find((m) => m.label === "Verlauf …") as Clickable).click?.();
	expect(calls.splice(0)).toEqual(["settings:dictionary", "settings:history"]);
	// no shortcut to record without the permission to read keys
	expect(menu.find((m) => m.label === "Kurzbefehl ändern (fn) …")?.enabled).toBe(false);
	type Item = { label?: string; checked?: boolean; click?: () => void };
	const languages = (menu.find((m) => m.label === "Sprache")?.submenu ?? []) as Item[];
	// the names come from the runtime's ICU ("Englisch (USA)" or "… (Vereinigte Staaten)")
	const name = (tag: string) => new Intl.DisplayNames(["de"], { type: "language" }).of(tag);
	expect(languages.map((m) => m.label)).toEqual([
		`Wie die App (${name("de")})`,
		undefined,
		name("de-DE"),
		name("en-US"),
	]);
	expect(languages[3]?.checked).toBe(true);
	languages[0]?.click?.();
	expect(calls).toEqual([{ lang: null }]);

	// the Mac's own (by its name), each one connected, the picked one while it is not
	const microphones = (menu.find((m) => m.label === "Mikrofon")?.submenu ?? []) as Item[];
	expect(microphones.map((m) => m.label)).toEqual([
		"Wie der Mac (MacBook Pro-Mikrofon)",
		undefined,
		"MacBook Pro-Mikrofon",
		"Yeti",
		"AirPods Pro (nicht verbunden)",
	]);
	expect(microphones.filter((m) => m.checked).map((m) => m.label)).toEqual([
		"AirPods Pro (nicht verbunden)",
	]);
	microphones[3]?.click?.();
	microphones[0]?.click?.();
	expect(calls.slice(1)).toEqual([
		{ microphone: { id: "USB-1", name: "Yeti" } },
		{ microphone: null },
	]);
});

test("the helper's languages, and where dictation runs at all", async () => {
	expect(await helperLanguages(fake)).toEqual(["de-DE", "en-US"]);
	expect(await helperLanguages(join(dir, "missing"))).toEqual([]);
	expect(dictationSupported("darwin", "25.1.0")).toBe(true);
	expect(dictationSupported("darwin", "24.6.0")).toBe(false);
	expect(dictationSupported("linux", "25.0.0")).toBe(false);
});
