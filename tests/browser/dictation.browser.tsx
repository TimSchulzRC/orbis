// Settings › Dictation with a stand-in for the desktop app: turning it on, the missing permission,
// the shortcut, the language and the dictionary go to the desktop app, and what it reports shows;
// the history copies a text and removes it.

import { afterEach, beforeEach, expect, test } from "vitest";
import { page, userEvent } from "vitest/browser";
import { cleanup, render } from "vitest-browser-react";
import { setLang } from "../../packages/ui/src/i18n";
import type {
	DictationBridge,
	DictationEntry,
	DictationStatus,
	DictationSettings as Settings,
} from "../../packages/ui/src/platform";
import { ConfirmHost } from "../../packages/ui/src/ui/feedback";
import {
	DictationHistory,
	DictationSettings,
} from "../../packages/ui/src/views/settings/Dictation";
import { DictionarySettings } from "../../packages/ui/src/views/settings/Dictionary";

let status: DictationStatus;
let patches: unknown[];
let granted: number;
let recorded: number;
let push: (s: DictationStatus) => void;
let history: DictationEntry[];
let pushHistory: (h: DictationEntry[]) => void;
let fake: DictationBridge;

beforeEach(() => {
	setLang("de");
	patches = [];
	granted = 0;
	recorded = 0;
	status = {
		enabled: false,
		lang: null,
		microphone: null,
		microphones: [],
		shortcut: { key: 63, mods: [] },
		clean: true,
		words: [],
		learn: true,
		recording: false,
		login: false,
		accessibility: null,
		microphoneAllowed: null,
		state: "off",
		active: null,
		canClean: null,
		error: null,
	};
	const listeners = new Set<(s: DictationStatus) => void>();
	push = (s) => {
		status = s;
		for (const l of listeners) l(s);
	};
	history = [];
	const historyListeners = new Set<(h: DictationEntry[]) => void>();
	pushHistory = (h) => {
		history = h;
		for (const l of historyListeners) l(h);
	};
	fake = {
		status: () => Promise.resolve(status),
		set: (patch: Partial<Settings> & { login?: boolean }) => {
			patches.push(patch);
			const { login, ...rest } = patch;
			status = {
				...status,
				...rest,
				...(login === undefined ? {} : { login }),
				...(patch.enabled ? { state: "starting", login: true } : {}),
			};
			return Promise.resolve(status);
		},
		languages: () => Promise.resolve(["en-US", "de-DE", "fr-FR"]),
		grant: () => {
			granted++;
		},
		recordShortcut: () => {
			recorded++;
		},
		onStatus: (l) => {
			listeners.add(l);
			return () => listeners.delete(l);
		},
		history: () => Promise.resolve(history),
		forget: (at) => {
			history = at === undefined ? [] : history.filter((e) => e.at !== at);
			return Promise.resolve(history);
		},
		onHistory: (l) => {
			historyListeners.add(l);
			return () => historyListeners.delete(l);
		},
	};
});
afterEach(() => cleanup());

test("off: only the switch; on: the permission it lacks, then the settings", async () => {
	await render(<DictationSettings bridge={fake} />);
	await expect.element(page.getByRole("switch", { name: "Diktieren in jeder App" })).toBeVisible();
	expect(page.getByRole("button", { name: "Ändern …" }).query()).toBeNull();

	await page.getByRole("switch", { name: "Diktieren in jeder App" }).click();
	expect(patches).toEqual([{ enabled: true }]);
	// what the helper reports: no Accessibility yet
	push({
		...status,
		accessibility: false,
		microphoneAllowed: true,
		state: "ready",
		active: "de-DE",
	});
	await expect
		.element(page.getByText("Orbis braucht die Erlaubnis für Bedienungshilfen"))
		.toBeVisible();
	await page.getByRole("button", { name: "Erlauben …" }).click();
	expect(granted).toBe(1);

	// granted in System Settings: the state instead of the warning
	push({ ...status, accessibility: true });
	await expect.element(page.getByRole("status")).toHaveTextContent("Bereit: fn halten");
	expect(page.getByRole("button", { name: "Erlauben …" }).query()).toBeNull();
	// it starts with the Mac (turned on with it)
	await expect.element(page.getByRole("switch", { name: "Beim Anmelden starten" })).toBeChecked();
});

test("language and tidying go to the desktop app; the shortcut is pressed, not picked", async () => {
	await render(<DictationSettings bridge={fake} />);
	push({
		...status,
		enabled: true,
		accessibility: true,
		microphoneAllowed: true,
		state: "ready",
		canClean: true,
	});
	const language = page.getByRole("combobox", { name: "Sprache" });
	await expect.element(language).toBeVisible();
	// the app's language first, then every language by its name
	const options = [...(language.element() as HTMLSelectElement).options].map((o) => o.text);
	expect(options).toEqual([
		"Wie die App (Deutsch)",
		"Deutsch (Deutschland)",
		"Englisch (Vereinigte Staaten)",
		"Französisch (Frankreich)",
	]);
	await language.selectOptions("en-US");
	await page.getByRole("switch", { name: "Text glätten" }).click();
	expect(patches).toEqual([{ lang: "en-US" }, { clean: false }]);

	// "Change": the desktop app waits for the keys, then reports the new shortcut
	await page.getByRole("button", { name: "Ändern …" }).click();
	expect(recorded).toBe(1);
	push({ ...status, recording: true });
	await expect.element(page.getByText("Neuen Kurzbefehl drücken … (Esc bricht ab)")).toBeVisible();
	await expect.element(page.getByRole("button", { name: "Ändern …" })).toBeDisabled();
	push({ ...status, recording: false, shortcut: { key: 2, mods: ["ctrl", "opt"], char: "d" } });
	await expect.element(page.getByRole("status")).toHaveTextContent("Bereit: ⌃⌥D halten");

	// without Apple Intelligence for the language: tidying is off and says why
	push({ ...status, canClean: false });
	await expect.element(page.getByRole("switch", { name: "Text glätten" })).toBeDisabled();
	await expect.element(page.getByText(/kein Apple Intelligence/)).toBeVisible();
});

test("the microphone: the Mac's own or one connected; a picked one stays while unplugged", async () => {
	await render(<DictationSettings bridge={fake} />);
	push({
		...status,
		enabled: true,
		accessibility: true,
		microphoneAllowed: true,
		state: "ready",
		microphones: [
			{ id: "BuiltIn", name: "MacBook Pro-Mikrofon", default: true },
			{ id: "USB-1", name: "Yeti" },
		],
	});
	const microphone = page.getByRole("combobox", { name: "Mikrofon" });
	await expect.element(microphone).toHaveValue("");
	const options = () => [...(microphone.element() as HTMLSelectElement).options].map((o) => o.text);
	expect(options()).toEqual(["Wie der Mac (MacBook Pro-Mikrofon)", "MacBook Pro-Mikrofon", "Yeti"]);
	await microphone.selectOptions("USB-1");
	await microphone.selectOptions("");
	expect(patches).toEqual([{ microphone: { id: "USB-1", name: "Yeti" } }, { microphone: null }]);

	// the picked one unplugged: still picked, marked; the Mac's own without a name until known
	push({ ...status, microphone: { id: "USB-1", name: "Yeti" }, microphones: [] });
	await expect.element(microphone).toHaveValue("USB-1");
	expect(options()).toEqual(["Wie der Mac", "Yeti (nicht verbunden)"]);
});

test("the dictionary: a word added on its own, a wrong spelling only when wanted, a row removed", async () => {
	await render(<DictionarySettings bridge={fake} />);
	// a section of its own, there while dictation is off too; learning from corrections with it
	await page.getByRole("switch", { name: "Korrekturen lernen" }).click();
	expect(patches).toEqual([{ learn: false }]);
	patches = [];
	// one field: the word as it is spelled, then Enter
	await page.getByRole("textbox", { name: "Wort hinzufügen" }).fill("Seeburger");
	await pressEnter();
	expect(patches.at(-1)).toEqual({ words: [{ word: "Seeburger", heard: [] }] });
	await expect.element(page.getByRole("textbox", { name: "Wort hinzufügen" })).toHaveValue("");
	await expect
		.element(page.getByRole("textbox", { name: "Wird erkannt als" }))
		.not.toBeInTheDocument();

	// the same word again stays one row
	await page.getByRole("textbox", { name: "Wort hinzufügen" }).fill("seeburger");
	await pressEnter();
	expect(patches).toHaveLength(1);
	await expect
		.element(page.getByRole("textbox", { name: "Wort", exact: true }))
		.toHaveValue("Seeburger");

	// what comes out instead, split at commas, only after asking for the field
	await page.getByRole("button", { name: "Kommt falsch an?" }).click();
	await page.getByRole("textbox", { name: "Wird erkannt als" }).fill("See Burger,  Seeburg ,");
	await pressEnter();
	expect(patches.at(-1)).toEqual({
		words: [{ word: "Seeburger", heard: ["See Burger", "Seeburg"] }],
	});
	await expect
		.element(page.getByRole("button", { name: "Ersetzt: See Burger, Seeburg" }))
		.toBeVisible();

	// a word learned from a correction shows up, marked
	push({
		...status,
		words: [
			{ word: "Seeburger", heard: ["See Burger", "Seeburg"] },
			{ word: "Tippern", heard: ["Zickern"], learned: true },
		],
	});
	await expect.element(page.getByText("gelernt")).toBeVisible();
	await page.getByRole("button", { name: "„Tippern“ entfernen" }).click();
	expect(patches.at(-1)).toEqual({
		words: [{ word: "Seeburger", heard: ["See Burger", "Seeburg"] }],
	});
});

test("the history: newest first, a text copied with one click, one removed, all cleared", async () => {
	const copied: string[] = [];
	Object.defineProperty(navigator, "clipboard", {
		configurable: true,
		value: { writeText: (text: string) => Promise.resolve(void copied.push(text)) },
	});
	const now = Date.now();
	history = [
		{ text: "Bis morgen, Tim", at: now - 60_000 },
		{ text: "Der Termin ist am Freitag.", at: now - 3 * 3600_000 },
	];
	await render(
		<>
			<DictationHistory bridge={fake} />
			<ConfirmHost />
		</>,
	);
	const items = page.getByRole("listitem");
	const texts = () => items.elements().map((e) => e.querySelector("p")?.textContent);
	await expect.poll(texts).toEqual(["Bis morgen, Tim", "Der Termin ist am Freitag."]);

	await items.nth(1).getByRole("button", { name: "Kopieren" }).click();
	expect(copied).toEqual(["Der Termin ist am Freitag."]);

	// a new dictation comes in on top
	pushHistory([{ text: "Neu diktiert", at: now }, ...history]);
	await expect
		.poll(texts)
		.toEqual(["Neu diktiert", "Bis morgen, Tim", "Der Termin ist am Freitag."]);

	await items.first().getByRole("button", { name: "Aus dem Verlauf entfernen" }).click();
	await expect.poll(texts).toEqual(["Bis morgen, Tim", "Der Termin ist am Freitag."]);
	expect(history.map((e) => e.text)).toEqual(texts());

	// clearing asks first
	await page.getByRole("button", { name: "Verlauf leeren" }).click();
	await page.getByRole("dialog").getByRole("button", { name: "Verlauf leeren" }).click();
	await expect.element(page.getByText("Noch nichts diktiert.")).toBeVisible();
	expect(history).toEqual([]);
	expect(page.getByRole("button", { name: "Verlauf leeren" }).query()).toBeNull();
});

/** Enter in the focused field: it saves the row. */
const pressEnter = () => userEvent.keyboard("{Enter}");
