// Stored data is language-neutral (keys, ids) and only translated for display. Catalogs hold ICU
// messages; a missing key falls back to English, then to the key itself.
import { IntlMessageFormat, type PrimitiveType } from "intl-messageformat";
import de from "../locales/de.json";
import en from "../locales/en.json";
import { dateOf, diffDays } from "./date";

export type Lang = "de" | "en";
export const LANGS: Lang[] = ["de", "en"];
export const ENDONYMS: Record<Lang, string> = { de: "Deutsch", en: "English" };
const CATALOGS: Record<Lang, Record<string, string>> = { de, en };

const made = new Map<string, unknown>();
/** Makes a formatter once: making one takes longer than formatting a whole list with it. */
function once<F>(key: string, make: () => F): F {
	if (!made.has(key)) made.set(key, make());
	return made.get(key) as F;
}

export type Values = Record<string, PrimitiveType>;

export function translate(lang: Lang, key: string, values?: Values): string {
	const msg = CATALOGS[lang][key] ?? CATALOGS.en[key];
	if (msg === undefined) return key;
	if (!values && !msg.includes("{")) return msg;
	const formatter = once(`text ${lang} ${key}`, () => new IntlMessageFormat(msg, lang));
	try {
		return String(formatter.format(values));
	} catch (e) {
		console.warn(`[i18n] ${lang} ${key}:`, e);
		return msg;
	}
}

export type T = (key: string, values?: Values) => string;
export const makeT =
	(lang: Lang): T =>
	(key, values) =>
		translate(lang, key, values);

/** Query keyword synonyms, comma separated in the catalog; the first is the one printed. */
export function words(lang: Lang, key: string): string[] {
	return (CATALOGS[lang][key] ?? "")
		.split(",")
		.map((w) => w.trim())
		.filter(Boolean);
}

/** The language an HTTP client prefers (Accept-Language, by weight) among ours, else German. */
export function acceptLang(header: string | null | undefined): Lang {
	let best: { lang: Lang; q: number } | undefined;
	for (const part of (header ?? "").split(",")) {
		const [tag = "", ...params] = part.trim().toLowerCase().split(";");
		const lang = LANGS.find((l) => tag === l || tag.startsWith(`${l}-`));
		const q = Number(
			params
				.map((x) => x.trim())
				.find((x) => x.startsWith("q="))
				?.slice(2) ?? 1,
		);
		if (lang && q > 0 && (!best || q > best.q)) best = { lang, q };
	}
	return best?.lang ?? "de";
}

/** `pref` is a device language such as "de-AT". */
export function detectLang(pref?: string | null): Lang {
	const l = (pref ?? "en").toLowerCase();
	return l.startsWith("de") ? "de" : "en";
}

const locale = (lang: Lang) => (lang === "de" ? "de-DE" : "en-US");

/**
 * By time zone too: a formatter keeps the one it was made in, and a laptop travels. Its offsets in
 * winter and in summer tell the zone: two with the same one today may differ in half a year.
 */
function dateFormat(lang: Lang, opts: Intl.DateTimeFormatOptions) {
	const year = new Date().getFullYear();
	const zone = [0, 6].map((month) => new Date(year, month, 1).getTimezoneOffset()).join();
	return once(
		`date ${lang} ${zone} ${JSON.stringify(opts)}`,
		() => new Intl.DateTimeFormat(locale(lang), opts),
	);
}

function numberFormat(lang: Lang, opts: Intl.NumberFormatOptions) {
	return once(
		`number ${lang} ${JSON.stringify(opts)}`,
		() => new Intl.NumberFormat(locale(lang), opts),
	);
}

function relativeFormat(lang: Lang) {
	return once(
		`relative ${lang}`,
		() => new Intl.RelativeTimeFormat(locale(lang), { numeric: "auto" }),
	);
}

/** A stored date value; one with a time (2026-10-30T14:30) shows it too. */
export function fmtDate(
	lang: Lang,
	iso: string | undefined,
	opts: Intl.DateTimeFormatOptions = { day: "2-digit", month: "2-digit", year: "numeric" },
) {
	if (!iso) return "";
	const d = new Date(iso.length === 10 ? `${iso}T00:00:00` : iso);
	if (Number.isNaN(d.getTime())) return iso;
	if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(iso))
		return dateFormat(lang, { ...opts, hour: "2-digit", minute: "2-digit" }).format(d);
	return dateFormat(lang, opts).format(d);
}

/** "28. Okt." / "28 Oct", with the year only if not this year. */
export function fmtShortDate(lang: Lang, iso: string) {
	const d = new Date(`${iso.slice(0, 10)}T00:00:00`);
	if (Number.isNaN(d.getTime())) return iso;
	const sameYear = d.getFullYear() === new Date().getFullYear();
	return dateFormat(lang, {
		day: "numeric",
		month: "short",
		year: sameYear ? undefined : "numeric",
	}).format(d);
}

export function fmtDateTime(lang: Lang, ts: number) {
	return dateFormat(lang, { dateStyle: "medium", timeStyle: "short" }).format(ts);
}

/** "14:05" / "02:05 PM". */
export function fmtTime(lang: Lang, ts: number) {
	return dateFormat(lang, { hour: "2-digit", minute: "2-digit" }).format(ts);
}

export function fmtNumber(lang: Lang, n: number) {
	return numberFormat(lang, { maximumFractionDigits: 6 }).format(n);
}

/** `share` is 0–1; prints whole percent ("42 %", "42%"). */
export function fmtPercent(lang: Lang, share: number) {
	return numberFormat(lang, { style: "percent", maximumFractionDigits: 0 }).format(share);
}

const MINUTE_S = 60;
const HOUR_S = 3600;
const DAY_S = 86400;
/** Below this many seconds a moment reads as "now". */
const NOW_S = 45;
/** Older than this many days: the date gets its year. */
const SHOW_YEAR_DAYS = 300;

export function fmtRelative(lang: Lang, ts: number, now = Date.now()) {
	const rtf = relativeFormat(lang);
	const secs = (ts - now) / 1000;
	const dist = Math.abs(secs);
	if (dist < NOW_S) return translate(lang, "time.now");
	if (dist < HOUR_S) return rtf.format(Math.round(secs / MINUTE_S), "minute");
	if (dist < DAY_S) return rtf.format(Math.round(secs / HOUR_S), "hour");
	if (dist < DAY_S * 7) return rtf.format(Math.round(secs / DAY_S), "day");
	return dateFormat(lang, {
		day: "numeric",
		month: "short",
		year: dist > DAY_S * SHOW_YEAR_DAYS ? "numeric" : undefined,
	}).format(ts);
}

/**
 * Relative while the moment is today or yesterday ("vor 3 Stunden", "gestern"); undefined for
 * older moments, which read better as a date.
 */
export function fmtRecent(lang: Lang, ts: number, now = Date.now()) {
	const days = diffDays(dateOf(ts), dateOf(now));
	if (days > 1) return;
	// fmtRelative counts whole days from now: 40 hours ago would read "vorgestern"
	if (days === 1 && now - ts >= DAY_S * 1000) return relativeFormat(lang).format(-1, "day");
	return fmtRelative(lang, ts, now);
}

/** Seconds as "m:ss". */
export function fmtDuration(s: number) {
	const m = Math.floor(s / 60);
	return `${m}:${String(Math.round(s % 60)).padStart(2, "0")}`;
}

export function fmtBytes(lang: Lang, bytes: number) {
	const units = ["B", "KB", "MB", "GB"];
	let n = bytes;
	let i = 0;
	for (; n >= 1024 && i < units.length - 1; i++) n /= 1024;
	return `${numberFormat(lang, { maximumFractionDigits: i ? 1 : 0 }).format(n)} ${units[i]}`;
}
