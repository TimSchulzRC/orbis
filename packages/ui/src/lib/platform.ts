import { type Lang, translate } from "@orbis/core/i18n";

export const MOD = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent) ? "⌘" : "Ctrl";

/** Whether the key that `shortcut` names is held. Ctrl on a Mac is another: there Ctrl+B moves the caret. */
export const modHeld = (e: KeyboardEvent) => (MOD === "⌘" ? e.metaKey : e.ctrlKey);

/** "⌘J" on Apple devices, "Ctrl J" elsewhere (in the language's own name for the key). */
export function shortcut(key: string, lang: Lang): string {
	return MOD === "⌘" ? `⌘${key}` : `${modName(lang)} ${key}`;
}
export function modName(lang: Lang): string {
	return MOD === "⌘" ? "⌘" : translate(lang, "key.ctrl");
}

/** Below Tailwind `md`. */
export const PHONE = "(max-width: 767px)";

/** Touch as the main pointer: use bigger targets and pickers instead of typing. */
export const isCoarse = () => matchMedia("(pointer: coarse)").matches;

/** First match wins: an iPad's agent also says "Mac", Chrome's also says "Safari". */
const OS_NAMES: [RegExp, string][] = [
	[/iPhone|iPad/, "iOS"],
	[/Android/, "Android"],
	[/Mac/, "macOS"],
	[/Windows/, "Windows"],
	[/Linux/, "Linux"],
];
const BROWSER_NAMES: [RegExp, string][] = [
	[/Edg\//, "Edge"],
	[/Firefox\//, "Firefox"],
	[/Chrome\//, "Chrome"],
	[/Safari\//, "Safari"],
];

/** Names a passkey in the list: "Firefox · Linux". */
export function deviceLabel(): string {
	const nameIn = (names: [RegExp, string][]) =>
		names.find(([pattern]) => pattern.test(navigator.userAgent))?.[1];
	return [nameIn(BROWSER_NAMES), nameIn(OS_NAMES)].filter(Boolean).join(" · ") || "Passkey";
}
