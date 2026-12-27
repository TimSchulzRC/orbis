// A member named in a text: "[@Mia Bergmann](person:<account id>)". A Markdown link, so the text reads
// well wherever it goes; the app shows the name the person has now.

import type { Person } from "./origin";
import { escapeRe, firstWord } from "./text";

/** What the address of such a link starts with. */
export const PERSON = "person:";
const MENTION = /\[@[^\]\n]+\]\(person:([^)\s]+)\)/g;

export const mentionOf = (p: Person) => `[@${p.name.replace(/[[\]\n]/g, "")}](${PERSON}${p.id})`;

/** The account ids a text names, each as often as it does. */
export const mentionsIn = (text: string): string[] =>
	text.includes(PERSON) ? [...text.matchAll(MENTION)].map((m) => m[1]!) : [];
export const mentionedIn = (text: string): string[] => [...new Set(mentionsIn(text))];

/** Code and links, where an "@" names nobody. */
const APART =
	/^(```|~~~)[\s\S]*?(?:^\1[ \t]*$|$(?![\s\S]))|`[^`\n]+`|\[\[[^\]\n]*\]\]|\[[^\]\n]*\]\([^)\n]*\)/;

function lineAt(text: string, at: number): string {
	const end = text.indexOf("\n", at);
	return text.slice(text.lastIndexOf("\n", at - 1) + 1, end < 0 ? undefined : end);
}

/**
 * "@Mia" as an agent writes it, made a mention: by full name, or by a first name only one member has.
 * What `before` has too stays as it is, whole lines and names in a line that changed: the agent did
 * not write them.
 */
export function withMentions(text: string, members: Person[], before = ""): string {
	if (!text.includes("@") || !members.length) return text;
	const called = new Map<string, Person | null>(); // null: several
	for (const spell of [firstWord, (name: string) => name]) {
		const seen = new Set<string>();
		for (const p of members) {
			const name = spell(p.name).toLowerCase();
			called.set(name, seen.has(name) ? null : p);
			seen.add(name);
		}
	}
	const names = [...called.keys()].sort((a, b) => b.length - a.length).map(escapeRe);
	// "@mia/ui" and "@mia.com" name nobody
	const plain = new RegExp(
		`${APART.source}|(?<=^|[\\s(,;:])@(${names.join("|")})(?![\\p{L}\\p{N}_/-]|\\.\\p{L})`,
		"gimu",
	);
	const [had, has] = [before, text].map((s) => new Set(s.split("\n")));
	const named = [...before.matchAll(plain)].flatMap(({ 2: name, index }) => {
		const p = name && called.get(name.toLowerCase());
		return p && !has!.has(lineAt(before, index)) ? [p] : [];
	});
	return text.replace(plain, (raw, _fence, name: string | undefined, at: number) => {
		const p = name && called.get(name.toLowerCase());
		if (!p || had!.has(lineAt(text, at))) return raw;
		const was = named.indexOf(p);
		if (was < 0) return mentionOf(p);
		named.splice(was, 1);
		return raw;
	});
}
