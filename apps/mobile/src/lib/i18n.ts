// The app speaks the phone's language when Orbis has it (German or English), else English. iOS
// restarts an app when its language changes, so it is read once.

import { fmtShortDate, type Lang, makeT, type T } from "@orbis/core/i18n";
import { displayTitle, type Item } from "@orbis/core/model";
import { getLocales } from "expo-localization";

export const lang: Lang =
	getLocales().find((l) => l.languageCode === "de" || l.languageCode === "en")?.languageCode ===
	"de"
		? "de"
		: "en";
export const t: T = makeT(lang);

export function useT() {
	return { t, lang };
}

const NEAR_MS = 300 * 86_400_000;
/** "3. Jan.": the year only when the day is far off, as rows and buttons are narrow. */
export function nearDate(iso: string): string {
	const day = new Date(`${iso.slice(0, 10)}T00:00:00`);
	if (!(Math.abs(day.getTime() - Date.now()) < NEAR_MS)) return fmtShortDate(lang, iso);
	return day.toLocaleDateString(lang, { day: "numeric", month: "short" });
}

/** As in the web app: a file goes by its name, an empty title is "Untitled". */
export function titleOf(item: Pick<Item, "title" | "file">): string {
	return displayTitle(item) || t("untitled");
}
