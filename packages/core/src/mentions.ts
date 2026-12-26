// A member named in a text: "[@Mia Bergmann](person:<account id>)". A Markdown link, so the text reads
// well wherever it goes; the app shows the name the person has now.

import type { Person } from "./origin";
import { escapeRe, firstWord } from "./text";

/** What the address of such a link starts with. */
export const PERSON = "person:";
const MENTION = /\[@[^\]\n]+\]\(person:([^)\s]+)\)/g;

export const mentionOf = (p: Person) => `[@${p.name.replace(/[[\]\n]/g, "")}](${PERSON}${p.id})`;

/** The account ids a text names. */
export const mentionedIn = (text: string): string[] =>
	text.includes(PERSON) ? [...new Set([...text.matchAll(MENTION)].map((m) => m[1]!))] : [];

/** "@Mia" as an agent writes it, made a mention: by full name, or by a first name only one member has. */
export function withMentions(text: string, members: Person[]): string {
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
	return text.replace(
		new RegExp(`(?<=^|[\\s(,;:])@(${names.join("|")})(?![\\p{L}\\p{N}_-])`, "giu"),
		(raw, name: string) => {
			const p = called.get(name.toLowerCase());
			return p ? mentionOf(p) : raw;
		},
	);
}
