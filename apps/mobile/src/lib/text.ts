// Text edits the app makes in a page's Markdown.

import { replaceBody, touch } from "@orbis/core/model";
import type { Repo } from "@orbis/sync";

/**
 * Writes the page's new text and moves its "changed" time, as typing in the web app's editor does
 * (touchOnTextEdit); repo.setBody alone leaves the time as it was.
 */
export function writeBody(repo: Pick<Repo, "change">, id: string, body: string) {
	repo.change(id, (doc) => {
		replaceBody(doc, body);
		touch(doc);
	});
}

/** A checkbox list item, also inside a quote: "- [ ] …", "1. [x] …", "> - [ ] …". */
const TASK = /^((?:[ \t]*>)*[ \t]*(?:[-*+]|\d+[.)])[ \t]+\[)([ xX])(\])/;
/** A code fence, also inside a quote. */
const FENCE = /^(?:[ \t]*>)*[ \t]*(```|~~~)/;

/** What follows a checkbox on its line. */
const label = (line: string) => line.replace(TASK, "").trim();

/**
 * Ticks or unticks the n-th checkbox of the text, counted from the top as the page shows them:
 * lines in code blocks are not checkboxes. With `raw`, the source of the list item the page shows
 * there, a line that says something else stays as it is.
 */
export function toggleTask(body: string, n: number, raw?: string): string {
	const expected = raw === undefined ? undefined : label(raw.split("\n")[0] ?? "");
	let i = 0;
	let fence: string | null = null;
	return body
		.split("\n")
		.map((line) => {
			const f = line.match(FENCE)?.[1];
			if (f && (!fence || fence === f)) fence = fence ? null : f;
			if (fence || f) return line;
			const m = line.match(TASK);
			if (!m || i++ !== n) return line;
			if (expected !== undefined && label(line) !== expected) return line;
			return line.replace(TASK, `${m[1]}${m[2] === " " ? "x" : " "}${m[3]}`);
		})
		.join("\n");
}

// ---- writing Markdown on the phone's keyboard ----------------------------------------------

export interface Sel {
	start: number;
	end: number;
}
export interface Edit {
	text: string;
	sel: Sel;
}

/** What starts a list line: indentation or quote, then "- ", "- [ ] " or "1. ". */
const ITEM = /^((?:[ \t]*>)*[ \t]*)(?:([-*+])|(\d+)([.)]))([ \t]+)(\[[ xX]\][ \t]+)?/;

const lineStart = (text: string, at: number) => text.lastIndexOf("\n", at - 1) + 1;
const lineEnd = (text: string, at: number) => {
	const end = text.indexOf("\n", at);
	return end < 0 ? text.length : end;
};

/**
 * Return inside a list goes on with the next item (an open checkbox, the next number); on an item
 * without text it ends the list. `sel` is the selection before the key. null: an ordinary change.
 */
export function continueList(prev: string, next: string, sel: Sel): Edit | null {
	if (next !== `${prev.slice(0, sel.start)}\n${prev.slice(sel.end)}`) return null;
	const start = lineStart(prev, sel.start);
	const line = prev.slice(start, sel.start);
	const m = line.match(ITEM);
	if (!m) return null;
	if (line.length === m[0].length) {
		if (prev.slice(sel.end, lineEnd(prev, sel.end)).trim()) return null;
		// a blank line, or what follows would still belong to the last item
		const at = start + 1;
		return {
			text: `${prev.slice(0, start)}\n${prev.slice(sel.end)}`,
			sel: { start: at, end: at },
		};
	}
	const marker = m[2] ?? `${Number(m[3]) + 1}${m[4]}`;
	const add = `${m[1]}${marker}${m[5]}${m[6] ? "[ ] " : ""}`;
	const at = sel.start + 1 + add.length;
	return {
		text: `${prev.slice(0, sel.start)}\n${add}${prev.slice(sel.end)}`,
		sel: { start: at, end: at },
	};
}

export type LineKind = "task" | "bullet" | "heading";
const PREFIX: Record<LineKind, string> = { task: "- [ ] ", bullet: "- ", heading: "## " };
/** Any start of a line the bar's buttons put there. */
const ANY = /^([ \t]*)(?:#{1,6}[ \t]+|(?:[-*+]|\d+[.)])[ \t]+(?:\[[ xX]\][ \t]+)?)?/;

function kindOf(line: string): LineKind | null {
	if (/^[ \t]*#{1,6}[ \t]/.test(line)) return "heading";
	const m = line.match(ITEM);
	return m ? (m[6] ? "task" : "bullet") : null;
}

/** Turns the selected lines into checkboxes, bullets or headings, or back into plain lines. */
export function toggleLines(text: string, sel: Sel, kind: LineKind): Edit {
	const from = lineStart(text, sel.start);
	const to = lineEnd(text, sel.end);
	const lines = text.slice(from, to).split("\n");
	// blank lines between the selected ones stay blank
	const counts = (l: string) => lines.length === 1 || !!l.trim();
	const off = lines.filter(counts).every((l) => kindOf(l) === kind);
	const done = lines.map((l) =>
		counts(l) ? l.replace(ANY, (_, indent: string) => indent + (off ? "" : PREFIX[kind])) : l,
	);
	const out = done.join("\n");
	const moved = Math.max(from, sel.start + done[0]!.length - lines[0]!.length);
	return {
		text: text.slice(0, from) + out + text.slice(to),
		sel: { start: moved, end: Math.max(moved, sel.end + out.length - (to - from)) },
	};
}

/** Puts `mark` around the selection, or takes it away again. */
export function wrap(text: string, sel: Sel, mark: string): Edit {
	const { start, end } = sel;
	const n = mark.length;
	if (text.slice(start - n, start) === mark && text.slice(end, end + n) === mark)
		return {
			text: text.slice(0, start - n) + text.slice(start, end) + text.slice(end + n),
			sel: { start: start - n, end: end - n },
		};
	return {
		text: text.slice(0, start) + mark + text.slice(start, end) + mark + text.slice(end),
		sel: { start: start + n, end: end + n },
	};
}

/** The title being typed after "[[" left of the caret, and where the brackets start. */
export function openLink(text: string, caret: number): { start: number; query: string } | null {
	const start = text.lastIndexOf("[[", caret - 1);
	if (start < 0 || start + 2 > caret) return null;
	const query = text.slice(start + 2, caret);
	return /[\]\n|]/.test(query) ? null : { start, query };
}

/** Replaces "[[que" by the whole link; closing brackets already there are not doubled. */
export function closeLink(text: string, caret: number, start: number, target: string): Edit {
	const rest = text.slice(caret);
	const link = `[[${target}]]`;
	const at = start + link.length;
	return {
		text: text.slice(0, start) + link + (rest.startsWith("]]") ? rest.slice(2) : rest),
		sel: { start: at, end: at },
	};
}
