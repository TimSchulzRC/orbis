// Wikilinks in Markdown: [[Page]], ![[file.png]].
import { stripQueryBlocks } from "./query-blocks";
import { escapeRe } from "./text";

/**
 * [[Page]], [[Page#Section]], [[Page|text]], ![[file.png|320]]: groups embed mark, target,
 * "#section", "|text". In a table the "|" is escaped ("[[Page\|text]]"); the "\" belongs to no group.
 */
const WIKILINK = /(!?)\[\[([^\]|#\n]+?)\\?(#[^\]|\n]*?)?\\?(\|[^\]\n]*)?\]\]/g;

/** A fresh copy of the wikilink pattern (its own lastIndex); `anchored` matches only at the start. */
export function wikiLinkRe(anchored = false): RegExp {
	return anchored ? new RegExp(`^${WIKILINK.source}`) : new RegExp(WIKILINK.source, "g");
}

export interface WikiLinkMatch {
	raw: string;
	embed: boolean;
	target: string; // as written, not trimmed
	section: string; // "#Section" or ""
	label?: string; // the text after "|"
}

export function mapWikiLinks(text: string, fn: (l: WikiLinkMatch) => string): string {
	if (!text.includes("[[")) return text;
	return text.replace(
		WIKILINK,
		(raw, bang: string, target: string, section?: string, label?: string) =>
			fn({ raw, embed: bang === "!", target, section: section ?? "", label: label?.slice(1) }),
	);
}

/** Matches `oldTitle` in any case, with or without section or label; null when nothing changes. */
export function renameLinksIn(body: string, oldTitle: string, newTitle: string): string | null {
	if (!newTitle.trim() || !body.includes("[[")) return null;
	const re = new RegExp(`(!?\\[\\[)${escapeRe(oldTitle)}(?=\\\\?[\\]|#])`, "gi");
	const next = body.replace(re, (_m, open: string) => open + newTitle);
	return next === body ? null : next;
}

export interface WikiLink {
	target: string;
	embed: boolean;
	size?: number; // ![[x.png|320]]
	alias?: string;
}

/** Wikilinks outside of ```query blocks. */
export function parseWikiLinks(body: string): WikiLink[] {
	const out: WikiLink[] = [];
	if (!body.includes("[[")) return out;
	const text = stripQueryBlocks(body);
	for (const m of text.matchAll(WIKILINK)) {
		const target = m[2]!.trim();
		const afterPipe = m[4]?.slice(1).trim();
		const size =
			afterPipe && /^\d+(x\d+)?$/.test(afterPipe) ? Number(afterPipe.split("x")[0]) : undefined;
		out.push({
			target,
			embed: m[1] === "!",
			size,
			alias: size ? undefined : afterPipe || undefined,
		});
	}
	return out;
}
