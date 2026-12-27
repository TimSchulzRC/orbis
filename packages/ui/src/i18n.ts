// UI language per device; defaults to the device language.

import { detectLang, LANGS, type Lang, makeT, type T, type Values } from "@orbis/core/i18n";
import { displayTitle, type Item } from "@orbis/core/model";
import { createStore } from "./lib/store";
import { desktop } from "./platform";
import { KEYS } from "./ui/storage";

function start(): Lang {
	const saved = localStorage.getItem(KEYS.lang);
	return LANGS.find((l) => l === saved) ?? detectLang(navigator.language);
}

function announce(lang: Lang) {
	document.documentElement.lang = lang;
	desktop?.language(lang);
}

const withT = (lang: Lang) => ({ lang, t: makeT(lang) });
const current = createStore(withT(start()));
announce(getLang());

export function getLang() {
	return current.get().lang;
}
export function setLang(lang: Lang) {
	localStorage.setItem(KEYS.lang, lang);
	announce(lang);
	current.set(withT(lang));
}
export const useT = current.use;

/** For use outside React (confirm dialogs, editor widgets). */
export function tr(key: string, values?: Values) {
	return current.get().t(key, values);
}

export function titleOf(
	item: Pick<Item, "title" | "file"> & { kind?: Item["kind"] },
	translate: T = tr,
): string {
	return displayTitle(item) || translate("untitled");
}
