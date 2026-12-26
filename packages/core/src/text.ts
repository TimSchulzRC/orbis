const TWO: Record<string, string> = { ä: "ae", ö: "oe", ü: "ue", ß: "ss" };
const PLAIN: Record<string, string> = { ä: "a", ö: "o", ü: "u", ß: "ss" };

/** ä → ae, ß → ss, so "Jürgen" and "Juergen" match. */
export function foldUmlauts(s: string): string {
	return s.toLowerCase().replace(/[äöüß]/g, (c) => TWO[c]!);
}

export const firstWord = (s: string) => s.trim().split(/\s+/)[0]!;

export function plainVowels(s: string): string {
	return s.toLowerCase().replace(/[äöüß]/g, (c) => PLAIN[c]!);
}

/** Orders names as people read them: "Sprint 9" before "Sprint 10". One collator, since making one is slow. */
export const compareNames = new Intl.Collator(undefined, { numeric: true }).compare;

export function escapeRe(s: string): string {
	return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** The text with each range (in text order) replaced by what `fn` returns for it. */
export function replaceRanges<R extends { from: number; to: number }>(
	text: string,
	ranges: R[],
	fn: (r: R) => string,
): string {
	let out = "";
	let pos = 0;
	for (const r of ranges) {
		out += text.slice(pos, r.from) + fn(r);
		pos = r.to;
	}
	return out + text.slice(pos);
}
