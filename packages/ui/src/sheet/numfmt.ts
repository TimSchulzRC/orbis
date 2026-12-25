// Excel number formats ("#,##0.00", "dd.mm.yyyy", "0%", "[Red]-0.0" …): a cell's value as Excel shows
// it. The codes are stored in the en-US form; the separators come from the language, as in Excel.
// Covered: sections (positive;negative;zero;text) with conditions, colours, literals, digits,
// grouping and scaling, percent, exponents, fractions, dates, times and elapsed time. Not
// covered: fill characters (`*`) and the width of `_x` (a space), East Asian calendars.

import type { Lang } from "@orbis/core/i18n";
import type { CellValue } from "./worksheet";

export interface Formatted {
	text: string;
	/** A colour from the format ("[Red]"), as CSS. */
	color?: string;
}

export interface FormatOptions {
	lang: Lang;
	/** The workbook counts days from 1904 (old Mac files). */
	date1904?: boolean;
}

/** Built-in formats by id; 5–8, 14 and 22 follow the language. */
const BUILTIN: Record<number, string> = {
	0: "General",
	1: "0",
	2: "0.00",
	3: "#,##0",
	4: "#,##0.00",
	9: "0%",
	10: "0.00%",
	11: "0.00E+00",
	12: "# ?/?",
	13: "# ??/??",
	15: "d-mmm-yy",
	16: "d-mmm",
	17: "mmm-yy",
	18: "h:mm AM/PM",
	19: "h:mm:ss AM/PM",
	20: "h:mm",
	21: "h:mm:ss",
	37: "#,##0 ;(#,##0)",
	38: "#,##0 ;[Red](#,##0)",
	39: "#,##0.00;(#,##0.00)",
	40: "#,##0.00;[Red](#,##0.00)",
	45: "mm:ss",
	46: "[h]:mm:ss",
	47: "mm:ss.0",
	48: "##0.0E+0",
	49: "@",
};
const BUILTIN_DE: Record<number, string> = {
	5: '#,##0 "€";-#,##0 "€"',
	6: '#,##0 "€";[Red]-#,##0 "€"',
	7: '#,##0.00 "€";-#,##0.00 "€"',
	8: '#,##0.00 "€";[Red]-#,##0.00 "€"',
	14: "dd.mm.yyyy",
	22: "dd.mm.yyyy hh:mm",
};
const BUILTIN_EN: Record<number, string> = {
	5: '"$"#,##0_);("$"#,##0)',
	6: '"$"#,##0_);[Red]("$"#,##0)',
	7: '"$"#,##0.00_);("$"#,##0.00)',
	8: '"$"#,##0.00_);[Red]("$"#,##0.00)',
	14: "m/d/yyyy",
	22: "m/d/yyyy h:mm",
};

/** The code of a built-in format; ids Excel reserves for East Asian dates read as the short date. */
export function builtinFormat(id: number, lang: Lang): string {
	const own = (lang === "de" ? BUILTIN_DE : BUILTIN_EN)[id] ?? BUILTIN[id];
	if (own) return own;
	if ((id >= 27 && id <= 36) || (id >= 50 && id <= 58)) return builtinFormat(14, lang);
	return "General";
}

const COLORS: Record<string, string> = {
	black: "#000000",
	blue: "#0000ff",
	cyan: "#00ffff",
	green: "#008000",
	magenta: "#ff00ff",
	red: "#ff0000",
	white: "#ffffff",
	yellow: "#ffff00",
};

interface Condition {
	op: string;
	value: number;
}

interface Section {
	/** The code without colour and condition. */
	code: string;
	color?: string;
	cond?: Condition;
}

/** Where the part that starts at `i` closes with `mark`; the code's end when it does not. */
function closing(code: string, mark: string, i: number): number {
	const end = code.indexOf(mark, i + 1);
	return end < 0 ? code.length : end;
}

const parsed = new Map<string, Section[]>();

/** The sections of a code, split at `;` outside quotes and brackets. */
function sections(code: string): Section[] {
	const hit = parsed.get(code);
	if (hit) return hit;
	const parts = [""];
	for (let i = 0; i < code.length; i++) {
		const ch = code[i]!;
		if (ch === ";") {
			parts.push("");
			continue;
		}
		let stop = i;
		if (ch === '"') stop = closing(code, '"', i);
		else if (ch === "[") stop = closing(code, "]", i);
		else if (ch === "\\" || ch === "_" || ch === "*") stop = i + 1;
		parts[parts.length - 1] += code.slice(i, stop + 1);
		i = stop;
	}
	const out = parts.map(section);
	if (parsed.size > 500) parsed.clear();
	parsed.set(code, out);
	return out;
}

/** A section with what its brackets say taken out of the code; elapsed time ("[h]") stays in it. */
function section(part: string): Section {
	const s: Section = { code: "" };
	s.code = part.replace(/\[([^\]]*)\]/g, (all, inner: string) => {
		const low = inner.toLowerCase();
		if (COLORS[low]) {
			s.color = COLORS[low];
			return "";
		}
		if (/^color\s*\d+$/.test(low)) return "";
		const cond = /^(<=|>=|<>|<|>|=)\s*(-?[\d.]+)$/.exec(inner);
		if (cond) {
			s.cond = { op: cond[1]!, value: Number(cond[2]) };
			return "";
		}
		// [$€-407], [$-407]: the symbol before the language
		if (inner.startsWith("$")) {
			const symbol = inner.slice(1).split("-")[0];
			return symbol ? `"${symbol.replace(/"/g, "")}"` : "";
		}
		return all;
	});
	return s;
}

const COMPARE: Record<string, (v: number, to: number) => boolean> = {
	"<": (v, to) => v < to,
	"<=": (v, to) => v <= to,
	">": (v, to) => v > to,
	">=": (v, to) => v >= to,
	"=": (v, to) => v === to,
	"<>": (v, to) => v !== to,
};

const separators = (lang: Lang) =>
	lang === "de" ? { dec: ",", grp: "." } : { dec: ".", grp: "," };

/** A number as Excel's "General" shows it: up to about 11 characters, else in exponent form. */
export function general(v: number, lang: Lang): string {
	if (!Number.isFinite(v)) return String(v);
	if (v === 0) return "0";
	const abs = Math.abs(v);
	let s: string;
	if (abs >= 1e11 || abs < 1e-9) {
		const [mantissa, e] = v.toExponential(5).split("e");
		const exp = Number(e);
		s = `${mantissa!.replace(/\.?0+$/, "")}E${exp < 0 ? "-" : "+"}${String(Math.abs(exp)).padStart(2, "0")}`;
	} else {
		const places = abs >= 1 ? 10 - Math.floor(Math.log10(abs)) : 9;
		const fixed = v.toFixed(Math.max(0, places));
		s = String(Number(fixed));
		if (s.includes("e")) s = fixed.replace(/\.?0+$/, "");
	}
	return s.replace(".", separators(lang).dec);
}

/**
 * A number in a format code. Text gets `@`'s section if the code has one; a boolean or an error
 * is not passed here.
 */
export function formatNumber(value: number, code: string, opts: FormatOptions): Formatted {
	if (!code || GENERAL.test(code)) return { text: general(value, opts.lang) };
	const { sec, signed } = sectionFor(value, sections(code));
	const v = signed ? value : Math.abs(value);
	if (GENERAL.test(sec.code.trim())) return { text: general(v, opts.lang), color: sec.color };
	const text = tokens(sec.code).some((t) => t.kind === "date" || t.kind === "elapsed")
		? formatDate(v, sec.code, opts)
		: formatPlain(v, sec.code, opts.lang);
	return { text, color: sec.color };
}

const GENERAL = /^general$/i;

/** The section for a number, and whether the minus is the number's (else the section writes it). */
function sectionFor(v: number, secs: Section[]): { sec: Section; signed: boolean } {
	const [first, second, third] = secs as [Section, Section?, Section?];
	if (secs.some((s) => s.cond)) {
		const hit = [first, second].find((s) => s?.cond && COMPARE[s.cond.op]!(v, s.cond.value));
		if (hit) return { sec: hit, signed: !["<", "<="].includes(hit.cond!.op) };
		return { sec: secs.slice(0, 3).find((s) => !s.cond) ?? first, signed: true };
	}
	if (v < 0 && second && !second.code.includes("@")) return { sec: second, signed: false };
	if (v === 0 && third && !third.code.includes("@")) return { sec: third, signed: true };
	return { sec: first, signed: true };
}

/** Text in a format's text section (the fourth, or one with `@`); else the text itself. */
export function formatText(s: string, code: string): Formatted {
	const sec = code.includes("@") && sections(code).find((x) => x.code.includes("@"));
	if (!sec) return { text: s };
	const text = tokens(sec.code)
		.map((t) => (t.kind === "lit" ? t.s : t.kind === "at" ? s : ""))
		.join("");
	return { text, color: sec.color };
}

interface Token {
	kind: "lit" | "at" | "date" | "ampm" | "elapsed" | "num";
	s: string;
}

const tokenCache = new Map<string, Token[]>();

/** A section's tokens: literals, date parts, number characters. */
function tokens(code: string): Token[] {
	const hit = tokenCache.get(code);
	if (hit) return hit;
	const out: Token[] = [];
	const lit = (s: string) => {
		const last = out.at(-1);
		if (last?.kind === "lit") last.s += s;
		else out.push({ kind: "lit", s });
	};
	for (let i = 0; i < code.length; i++) {
		const ch = code[i]!;
		const rest = code.slice(i);
		const ampm = /^(am\/pm|a\/p)/i.exec(rest)?.[0];
		if (ch === '"') {
			const stop = closing(code, '"', i);
			lit(code.slice(i + 1, stop));
			i = stop;
		} else if (ch === "\\") {
			lit(code[i + 1] ?? "");
			i++;
		} else if (ch === "_") {
			lit(" ");
			i++;
		} else if (ch === "*") {
			i++; // fill: no room to fill here
		} else if (ch === "@") out.push({ kind: "at", s: ch });
		else if (ch === "[") {
			const stop = closing(code, "]", i);
			const inner = code.slice(i + 1, stop);
			if (/^(h+|m+|s+)$/i.test(inner)) out.push({ kind: "elapsed", s: inner.toLowerCase() });
			i = stop;
		} else if (ampm) {
			out.push({ kind: "ampm", s: ampm });
			i += ampm.length - 1;
		} else if (/^e[+-]/i.test(rest)) {
			out.push({ kind: "num", s: rest.slice(0, 2).toUpperCase() });
			i++;
		} else if (/[ymdhseg]/i.test(ch)) {
			const run = new RegExp(`^${ch}+`, "i").exec(rest)![0];
			if (/e|g/i.test(ch)) lit(run);
			else out.push({ kind: "date", s: run.toLowerCase() });
			i += run.length - 1;
		} else if (ch === "." && out.at(-1)?.kind === "date" && /^\.0+/.test(rest)) {
			const run = /^\.0+/.exec(rest)![0];
			out.push({ kind: "date", s: run });
			i += run.length - 1;
		} else if (/[0#?.,%/]/.test(ch)) {
			out.push({ kind: "num", s: ch });
		} else if (/\d/.test(ch)) {
			// digits after "/" are a fixed denominator; elsewhere a literal
			const prev = out.at(-1);
			if (prev?.kind === "num" && /[/\d]/.test(prev.s.at(-1) ?? "")) {
				const run = /^\d+/.exec(rest)![0];
				out.push({ kind: "num", s: run });
				i += run.length - 1;
			} else lit(ch);
		} else lit(ch);
	}
	if (tokenCache.size > 500) tokenCache.clear();
	tokenCache.set(code, out);
	return out;
}

// ---------- numbers ----------

const isNum = (t: Token, s: string) => t.kind === "num" && t.s === s;
/** A place for a digit: "0" always shows one, "?" a space instead of a zero, "#" nothing. */
const isPlace = (t: Token) => t.kind === "num" && /^[0#?]$/.test(t.s);
const count = (toks: Token[], s: string) => toks.filter((t) => isNum(t, s)).length;
const places = (toks: Token[]) => toks.filter(isPlace).map((t) => t.s);
const literals = (toks: Token[]) => toks.map((t) => (t.kind === "lit" ? t.s : "")).join("");
/** What a place shows without a digit of its own. */
const blank = (place: string) => (place === "0" ? "0" : place === "?" ? " " : "");

function formatPlain(v: number, code: string, lang: Lang): string {
	const toks = tokens(code);
	// only literals ("-", "Total"): the value is not shown
	if (!toks.some((t) => t.kind === "num")) return literals(toks) || (v < 0 ? "-" : "");
	const minus = v < 0 ? "-" : "";
	if (toks.some((t) => isNum(t, "/"))) return minus + formatFraction(Math.abs(v), toks);

	const { dec, grp } = separators(lang);
	const expAt = toks.findIndex((t) => t.kind === "num" && /^E[+-]$/.test(t.s));
	const main = expAt < 0 ? toks : toks.slice(0, expAt);
	const dotAt = main.findIndex((t) => isNum(t, "."));
	const before = dotAt < 0 ? main : main.slice(0, dotAt);
	const after = dotAt < 0 ? [] : main.slice(dotAt + 1);
	const intPlaces = places(before);
	const decPlaces = places(after);
	// a comma between digits groups them, one after the last integer digit ("0,", "0.0,") divides by 1000
	const lastInt = before.findLastIndex(isPlace);
	const group = count(before.slice(0, lastInt + 1), ",") > 0;
	const scale = count(before.slice(lastInt + 1), ",") + (expAt < 0 ? count(after, ",") : 0);

	let x = (Math.abs(v) * 100 ** count(toks, "%")) / 1000 ** scale;
	let exp = 0;
	if (expAt >= 0 && x !== 0) {
		const n = Math.max(1, intPlaces.length);
		exp = Math.floor(Math.log10(x));
		// engineering ("##0.0E+0"): an exponent that n divides
		exp = n > 1 && intPlaces.includes("#") ? Math.floor(exp / n) * n : exp - n + 1;
		x /= 10 ** exp;
	}
	let fixed = roundFixed(x, decPlaces.length);
	if (expAt >= 0 && intPlaces.length <= 1 && Number(fixed) >= 10) {
		exp++;
		fixed = roundFixed(x / 10, decPlaces.length);
	}
	const [whole = "", fraction = ""] = fixed.split(".");
	const decimals = decimalDigits(fraction, decPlaces);
	const ints = integerDigits(whole === "0" ? "" : whole, intPlaces, group ? grp : undefined);

	let out = "";
	let i = 0;
	let d = 0;
	let afterDot = false;
	for (const t of main) {
		if (t.kind === "lit" || isNum(t, "%")) out += t.s;
		else if (isPlace(t)) out += (afterDot ? decimals[d++] : ints[i++]) ?? "";
		else if (isNum(t, ".") && !afterDot) {
			out += dec;
			afterDot = true;
		}
	}
	// ".00": the integer digits have no place and stand in front
	if (!intPlaces.length && whole !== "0") out = whole + out;
	if (expAt >= 0) {
		const rest = toks.slice(expAt + 1);
		const sign = exp < 0 ? "-" : toks[expAt]!.s === "E+" ? "+" : "";
		out += `E${sign}${String(Math.abs(exp)).padStart(places(rest).length || 1, "0")}${literals(rest)}`;
	}
	return minus + out;
}

/** The decimals to show: "#" drops zeros at the end, "?" turns them into spaces. */
function decimalDigits(digits: string, places: string[]): string {
	let end = digits.length;
	while (end > 0 && digits[end - 1] === "0" && places[end - 1] !== "0") end--;
	return digits.slice(0, end) + places.slice(end).map(blank).join("");
}

/** The integer digits for each place, from the right; those left over go to the first place. */
function integerDigits(digits: string, places: string[], grp?: string): string[] {
	if (grp) {
		const zero = places.indexOf("0");
		const padded = digits.padStart(zero < 0 ? 0 : places.length - zero, "0");
		return [padded.replace(/\B(?=(\d{3})+(?!\d))/g, grp)];
	}
	const extra = Math.max(0, digits.length - places.length);
	const padded = digits.padStart(places.length);
	return places.map(
		(place, k) => (k ? padded[k + extra]! : padded.slice(0, extra + 1)).trim() || blank(place),
	);
}

/** `x` with `places` decimals, rounded half away from zero, without exponent form. */
function roundFixed(x: number, places: number): string {
	if (x >= 1e21) return BigInt(Math.round(x)).toString() + (places ? `.${"0".repeat(places)}` : "");
	// toFixed rounds 1.005 down; nudge by the representation error
	const f = 10 ** places;
	const r = Math.round(x * f * (1 + Number.EPSILON)) / f;
	return r.toFixed(places);
}

function formatFraction(v: number, toks: Token[]): string {
	const slash = toks.findIndex((t) => isNum(t, "/"));
	const before = toks.slice(0, slash);
	const after = toks.slice(slash + 1);
	// "# ?/?": a whole part when a space parts its digits from the numerator
	const space = before.findLastIndex((t) => t.kind === "lit" && /\s/.test(t.s));
	const hasWhole = before.slice(0, Math.max(0, space)).some(isPlace);
	let whole = hasWhole ? Math.floor(v) : 0;
	const x = v - whole;
	// "?/8": the denominator is given
	const fixed = after.find((t) => t.kind === "num" && /^\d+$/.test(t.s) && t.s !== "0");
	let [num, den] = fixed
		? [Math.round(x * Number(fixed.s)), Number(fixed.s)]
		: approximate(x, 10 ** Math.max(1, places(after).length) - 1);
	if (hasWhole && num === den) {
		whole++;
		num = 0;
	}
	const parts: string[] = [];
	if (hasWhole && (whole || num === 0)) parts.push(String(whole));
	if (num !== 0 || !hasWhole) parts.push(`${num}/${den}`);
	return parts.join(" ");
}

/** The closest fraction with a denominator up to `max` (Stern–Brocot / continued fractions). */
function approximate(x: number, max: number): [number, number] {
	if (x === 0) return [0, 1];
	let [a, b, c, d] = [0, 1, 1, 0];
	let best: [number, number] = [Math.round(x), 1];
	let err = Math.abs(x - best[0]);
	let y = x;
	for (let k = 0; k < 64; k++) {
		const n = Math.floor(y);
		const nc = n * c + a;
		const nd = n * d + b;
		if (nd > max) break;
		[a, b, c, d] = [c, d, nc, nd];
		const e = Math.abs(x - nc / nd);
		if (e < err) {
			best = [nc, nd];
			err = e;
		}
		if (y - n < 1e-12) break;
		y = 1 / (y - n);
	}
	return best;
}

// ---------- dates ----------

const DAY_MS = 86_400_000;

/** A serial date as UTC parts; Excel's 29 Feb 1900 (serial 60) is kept. */
function serialToParts(serial: number, date1904 = false) {
	let day = Math.floor(serial);
	let ms = Math.round((serial - day) * DAY_MS);
	if (ms >= DAY_MS) {
		ms -= DAY_MS;
		day++;
	}
	const base = date1904 ? Date.UTC(1904, 0, 1) : Date.UTC(1899, 11, day < 60 ? 31 : 30);
	const date = new Date(base + day * DAY_MS);
	return {
		...(day === 60 && !date1904
			? { y: 1900, mo: 1, d: 29, weekday: 3 }
			: {
					y: date.getUTCFullYear(),
					mo: date.getUTCMonth(),
					d: date.getUTCDate(),
					weekday: date.getUTCDay(),
				}),
		h: Math.floor(ms / 3_600_000),
		mi: Math.floor(ms / 60_000) % 60,
		s: Math.floor(ms / 1000) % 60,
		ms: ms % 1000,
	};
}

const names = new Map<string, string[]>();
function nameList(lang: Lang, kind: "month" | "weekday", width: "long" | "short"): string[] {
	const key = `${lang}${kind}${width}`;
	const hit = names.get(key);
	if (hit) return hit;
	const fmt = new Intl.DateTimeFormat(lang, { [kind]: width, timeZone: "UTC" });
	// January 2021, and Sunday, 3 January 2021
	const list = Array.from({ length: kind === "month" ? 12 : 7 }, (_, i) =>
		fmt
			.format(new Date(kind === "month" ? Date.UTC(2021, i, 1) : Date.UTC(2021, 0, 3 + i)))
			.replace(/\.$/, ""),
	);
	names.set(key, list);
	return list;
}

const pad = (n: number, width: number) => String(n).padStart(width, "0");

/** What Excel shows for a number no date stands for. */
const NO_DATE = "########";

/** Milliseconds in the unit of an elapsed time ("[h]", "[mm]", "[s]"). */
const ELAPSED_MS: Record<string, number> = { h: 3_600_000, m: 60_000, s: 1000 };

function formatDate(v: number, code: string, opts: FormatOptions): string {
	const toks = tokens(code);
	const ampm = toks.some((t) => t.kind === "ampm");
	// rounded to what the format shows: whole seconds, or the decimals of ".00"
	const fraction = toks.find((t) => t.kind === "date" && t.s.startsWith("."));
	const unit = 1000 / 10 ** Math.min(3, (fraction?.s.length ?? 1) - 1);
	const rounded = Math.round((v * DAY_MS) / unit) * unit;
	const p = serialToParts(rounded / DAY_MS, opts.date1904);
	// after 31 December 9999 there are no dates (from the year 275760 on not even in JavaScript); a
	// time that counts on ("[h]") needs none
	if (!(p.y <= 9999) && !toks.some((t) => t.kind === "elapsed")) return NO_DATE;
	const isTime = (t: Token) => t.kind === "date" || t.kind === "elapsed";
	/** "m" and "mm" mean minutes right after an hour or before a second. */
	const isMinutes = (i: number) =>
		toks[i]!.s.length <= 2 &&
		(toks.slice(0, i).findLast(isTime)?.s[0] === "h" ||
			toks.slice(i + 1).find(isTime)?.s[0] === "s");
	return toks
		.map((t, i) => {
			if (t.kind === "ampm") {
				const word = p.h >= 12 ? "PM" : "AM";
				return t.s.length > 3 ? word : t.s[p.h >= 12 ? 2 : 0];
			}
			if (t.kind === "elapsed") {
				const n = Math.floor(Math.abs(rounded) / ELAPSED_MS[t.s[0]!]!);
				return (rounded < 0 ? "-" : "") + pad(n, t.s.length);
			}
			if (t.kind !== "date") return t.kind === "at" ? "" : t.s; // "." and "/" between date parts
			const n = t.s.length;
			switch (t.s[0]) {
				case ".":
					return separators(opts.lang).dec + pad(p.ms, 3).slice(0, n - 1);
				case "y":
					return n <= 2 ? pad(p.y % 100, 2) : p.y;
				case "m": {
					if (isMinutes(i)) return pad(p.mi, n);
					if (n <= 2) return pad(p.mo + 1, n);
					const name = nameList(opts.lang, "month", "long")[p.mo]!;
					return n === 3 ? name.slice(0, 3) : n === 4 ? name : name[0];
				}
				case "d":
					return n <= 2
						? pad(p.d, n)
						: nameList(opts.lang, "weekday", n === 3 ? "short" : "long")[p.weekday];
				case "h":
					return pad(ampm ? p.h % 12 || 12 : p.h, Math.min(2, n));
				default:
					return pad(p.s, Math.min(2, n));
			}
		})
		.join("");
}

/** A cell as Excel shows it, with the colour its format gives. */
export function cellText(cell: CellValue, fmt: string, opts: FormatOptions): Formatted {
	switch (cell.t) {
		case "n":
			return formatNumber(cell.v, fmt, opts);
		case "s":
			return formatText(cell.v, fmt);
		case "b":
			if (opts.lang === "de") return { text: cell.v ? "WAHR" : "FALSCH" };
			return { text: cell.v ? "TRUE" : "FALSE" };
		case "e":
			return { text: cell.v };
	}
}
