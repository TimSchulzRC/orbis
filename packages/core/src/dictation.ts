// Dictation in any app (apps/desktop: the settings, native/meeting: the helper): the shortcut that
// dictates while held, the microphone, and the dictionary of words the speech recognition gets
// wrong otherwise.
// Here what both sides and the page share: the shapes, reading them tolerantly, and a shortcut as
// the keys on the keyboard show it.

import type { T } from "./i18n";

/** A modifier that has to be held with a shortcut's key. fn never is: arrows and F keys carry it. */
export type DictationMod = "ctrl" | "opt" | "shift" | "cmd";
export const DICTATION_MODS: DictationMod[] = ["ctrl", "opt", "shift", "cmd"];

/**
 * The keys that dictate while held: a key (its macOS key code) with modifiers. The key may be a
 * modifier itself (right ⌘ alone, fn): then it types nothing, and together with another key it
 * stays a shortcut. A modifier with `mods` is modifiers together (⌃⌥): held in any order, on
 * either side; with fn among them the key is fn.
 */
export interface DictationShortcut {
	key: number;
	mods: DictationMod[];
	/** What the key types on the keyboard layout it was recorded with ("D"), for its label. */
	char?: string;
}

/** fn (the Globe key) alone. */
export const DEFAULT_SHORTCUT: DictationShortcut = { key: 63, mods: [] };

/** A word the recognition should write this way. */
export interface DictationWord {
	word: string;
	/** What it recognized instead ("See Burger"): replaced by `word` wherever it comes. */
	heard: string[];
	/** Taken from a correction in the text (not typed into the dictionary). */
	learned?: boolean;
}

/** A microphone the dictation listens to: its Core Audio UID, and its name when it was picked. */
export interface DictationMicrophone {
	id: string;
	name: string;
}

/** A microphone connected now, as the helper reports it; `default`: the one macOS uses. */
export interface InputDevice extends DictationMicrophone {
	default?: boolean;
}

/** A picked microphone from stored JSON or the page; null: the one macOS uses. */
export function readMicrophone(value: unknown): DictationMicrophone | null {
	if (!value || typeof value !== "object") return null;
	const { id, name } = value as Record<string, unknown>;
	if (typeof id !== "string" || !id) return null;
	return { id, name: typeof name === "string" && name ? name : id };
}

/** The microphones connected now, from what the helper reports; what is odd is left out. */
export function readInputDevices(value: unknown): InputDevice[] {
	if (!Array.isArray(value)) return [];
	return value.flatMap((entry) => {
		const mic = readMicrophone(entry);
		if (!mic) return [];
		return (entry as { default?: unknown }).default === true ? [{ ...mic, default: true }] : [mic];
	});
}

/**
 * What to pick from: the one macOS uses (null, with its name once known), every microphone
 * connected, and the picked one also while it is not (unplugged headphones).
 */
export function microphoneChoices(
	picked: DictationMicrophone | null,
	connected: InputDevice[],
	t: T,
): { microphone: DictationMicrophone | null; label: string }[] {
	const mac = connected.find((d) => d.default);
	return [
		{
			microphone: null,
			label: mac
				? t("dictation.microphoneMac", { name: mac.name })
				: t("dictation.microphoneMacPlain"),
		},
		...connected.map(({ id, name }) => ({ microphone: { id, name }, label: name })),
		...(picked && !connected.some((d) => d.id === picked.id)
			? [{ microphone: picked, label: t("dictation.microphoneGone", { name: picked.name }) }]
			: []),
	];
}

/** The modifier keys by key code: which one, and on which side. */
export const MODIFIER_KEYS: Record<number, { mod: DictationMod | "fn"; side?: "left" | "right" }> =
	{
		55: { mod: "cmd", side: "left" },
		54: { mod: "cmd", side: "right" },
		56: { mod: "shift", side: "left" },
		60: { mod: "shift", side: "right" },
		58: { mod: "opt", side: "left" },
		61: { mod: "opt", side: "right" },
		59: { mod: "ctrl", side: "left" },
		62: { mod: "ctrl", side: "right" },
		63: { mod: "fn" },
		179: { mod: "fn" },
	};

const SYMBOL: Record<DictationMod, string> = { ctrl: "⌃", opt: "⌥", shift: "⇧", cmd: "⌘" };

/** Keys whose label is not what they type. */
const NAMED: Record<number, string> = {
	36: "↩",
	48: "⇥",
	51: "⌫",
	53: "esc",
	71: "⌧",
	76: "⌤",
	115: "↖",
	116: "⇞",
	117: "⌦",
	119: "↘",
	121: "⇟",
	123: "←",
	124: "→",
	125: "↓",
	126: "↑",
	122: "F1",
	120: "F2",
	99: "F3",
	118: "F4",
	96: "F5",
	97: "F6",
	98: "F7",
	100: "F8",
	101: "F9",
	109: "F10",
	103: "F11",
	111: "F12",
	105: "F13",
	107: "F14",
	113: "F15",
	106: "F16",
	64: "F17",
	79: "F18",
	80: "F19",
	90: "F20",
};

/** The shortcut as the keys show it: "fn", "right ⌘", "⌃⌥", "fn ⌃", "⌃⌥D", "F5", "⌥ Space". */
export function shortcutLabel(s: DictationShortcut, t: T): string {
	const mods = DICTATION_MODS.filter((m) => s.mods.includes(m))
		.map((m) => SYMBOL[m])
		.join("");
	const modifier = MODIFIER_KEYS[s.key];
	if (modifier) {
		// modifiers together: either side counts, so none is named
		if (s.mods.length) {
			const all = DICTATION_MODS.filter((m) => s.mods.includes(m) || m === modifier.mod)
				.map((m) => SYMBOL[m])
				.join("");
			return modifier.mod === "fn" ? `fn ${all}` : all;
		}
		return modifier.mod === "fn"
			? "fn"
			: t(`dictation.side.${modifier.side}`, { key: SYMBOL[modifier.mod] });
	}
	const key =
		s.key === 49
			? t("dictation.space")
			: (NAMED[s.key] ?? (s.char?.trim() ? s.char.toUpperCase() : `#${s.key}`));
	return key.length > 1 && mods ? `${mods} ${key}` : `${mods}${key}`;
}

/** A language's name in the app's language ("Deutsch (Deutschland)"). */
export function languageName(tag: string, ui: string): string {
	try {
		return new Intl.DisplayNames([ui], { type: "language" }).of(tag) ?? tag;
	} catch {
		return tag;
	}
}

/** The speech recognition's languages with their names, sorted by name. */
export function languageNames(tags: string[], ui: string): { tag: string; name: string }[] {
	return tags
		.map((tag) => ({ tag, name: languageName(tag, ui) }))
		.sort((a, b) => a.name.localeCompare(b.name, ui));
}

/** A shortcut from stored JSON, or null when it is none. */
export function readShortcut(value: unknown): DictationShortcut | null {
	if (!value || typeof value !== "object") return null;
	const { key, mods, char } = value as Record<string, unknown>;
	if (typeof key !== "number" || !Number.isInteger(key) || key < 0 || key > 255) return null;
	const list = Array.isArray(mods) ? mods : [];
	return {
		key,
		mods: DICTATION_MODS.filter((m) => list.includes(m)),
		...(typeof char === "string" && char ? { char } : {}),
	};
}

/**
 * The dictionary from stored JSON or the page: trimmed, without empty entries, each word once
 * (a later entry's spellings join the first one's).
 */
export function readWords(value: unknown): DictationWord[] {
	if (!Array.isArray(value)) return [];
	const out: DictationWord[] = [];
	for (const entry of value) {
		if (!entry || typeof entry !== "object") continue;
		const e = entry as Record<string, unknown>;
		const word = typeof e.word === "string" ? e.word.trim().replace(/\s+/g, " ") : "";
		if (!word) continue;
		const heard = (Array.isArray(e.heard) ? e.heard : [])
			.filter((h): h is string => typeof h === "string")
			.map((h) => h.trim().replace(/\s+/g, " "))
			.filter((h) => h && h.toLowerCase() !== word.toLowerCase());
		const same = out.find((w) => w.word.toLowerCase() === word.toLowerCase());
		if (same) {
			for (const h of heard)
				if (!same.heard.some((x) => x.toLowerCase() === h.toLowerCase())) same.heard.push(h);
			continue;
		}
		out.push({
			word,
			heard: heard.filter(
				(h, i) => heard.findIndex((x) => x.toLowerCase() === h.toLowerCase()) === i,
			),
			...(e.learned === true ? { learned: true } : {}),
		});
	}
	return out;
}

/** The dictionary with what was learned from a correction: `heard` was written `word`. */
export function learnWord(words: DictationWord[], word: string, heard: string): DictationWord[] {
	const known = words.find((w) => w.word.toLowerCase() === word.toLowerCase());
	if (known)
		return readWords(
			words.map((w) => (w === known ? { ...w, word, heard: [...w.heard, heard] } : w)),
		);
	return readWords([...words, { word, heard: [heard], learned: true }]);
}

/** A text dictated before, newest first in the history: copied again from the settings. */
export interface DictationEntry {
	text: string;
	/** When it went into the app in front (ms since 1970). */
	at: number;
}

/** The history keeps this many texts; older ones drop out. */
export const HISTORY_SIZE = 50;

/** The history from stored JSON: what is odd is left out, at most HISTORY_SIZE. */
export function readHistory(value: unknown): DictationEntry[] {
	if (!Array.isArray(value)) return [];
	return value
		.flatMap((entry) => {
			const { text, at } = (entry ?? {}) as Record<string, unknown>;
			return typeof text === "string" && text && typeof at === "number" && Number.isFinite(at)
				? [{ text, at }]
				: [];
		})
		.slice(0, HISTORY_SIZE);
}
