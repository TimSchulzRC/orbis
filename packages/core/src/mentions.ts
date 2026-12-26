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

/**
 * "@Mia" as an agent writes it, made a mention: by full name, or by a first name only one member has.
 * Lines that `before` has too stay as they are: the agent did not write them.
 */
export function withMentions(text: string, members: Person[], before = ""): string {
	if (!text.includes("@") || !members.length) return text;
	const had = new Set(before.split("\n"));
	const lineAt = (at: number) => {
		const end = text.indexOf("\n", at);
		return text.slice(text.lastIndexOf("\n", at - 1) + 1, end < 0 ? undefined : end);
	};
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
	return text.replace(
		new RegExp(`${APART.source}|(?<=^|[\\s(,;:])@(${names.join("|")})(?![\\p{L}\\p{N}_-])`, "gimu"),
		(raw, _fence, name: string | undefined, at: number) => {
			const p = name && called.get(name.toLowerCase());
			return p && !had.has(lineAt(at)) ? mentionOf(p) : raw;
		},
	);
}
