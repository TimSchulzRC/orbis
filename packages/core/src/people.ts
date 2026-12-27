// Members as values: what a person property holds, and who a name means. The names are in the
// workspace's own list (PEOPLE_ID), so they are there offline and for agents too.

import type { Index, KnownPerson } from "./graph";
import { InputError } from "./input";
import { optionNames, type PropDef, type Value } from "./model";
import { parseOrigin } from "./origin";
import { firstWord, foldUmlauts } from "./text";

/** Stands for whoever reads, in the filters of a view: one view shows each their own. */
export const ME = "me";
const ME_WORDS = ["me", "myself", "ich", "mich", "mir"];

export const isMe = (name: string) => ME_WORDS.includes(name.trim().toLowerCase());

type People = Pick<Index, "members" | "former" | "peopleIn" | "me">;

/** Whom a name means: by account id, full name or else first name. Former members come last. */
export function peopleNamed(ix: People, name: string): KnownPerson[] {
	const key = foldUmlauts(name.trim());
	const all = [...ix.members(), ...ix.former()];
	const full = all.filter((p) => p.id === name || foldUmlauts(p.name) === key);
	return full.length ? full : all.filter((p) => foldUmlauts(firstWord(p.name)) === key);
}

/** The member a name or "me" means. Throws InputError if unclear. */
export function matchPerson(ix: People, name: string): string {
	const mine = isMe(name) && ix.me;
	const [hit, ...more] = peopleNamed(ix, mine || name).filter((p) => !p.left);
	if (hit && !more.length) return hit.id;
	const list = (people: KnownPerson[]) => people.map((p) => `${p.name} (id ${p.id})`).join(", ");
	throw new InputError(
		hit
			? `Several members are called "${name}". Use an id: ${list([hit, ...more])}.`
			: `"${name}" is not a member of this workspace. Members: ${list(ix.members()) || "none"}.`,
	);
}

/** Who wrote something (an origin): the person as they are called now, or their agent. */
export function authorOf(
	ix: Pick<Index, "peopleIn">,
	by: string,
): { person?: KnownPerson; agent?: string } {
	const { kind, name, person } = parseOrigin(by);
	return {
		person: person?.id ? (ix.peopleIn([person.id])[0] ?? person) : undefined,
		agent: kind === "agent" ? name : undefined,
	};
}

/** The people of a value as text. */
export const peopleText = (ix: Pick<Index, "peopleIn">, ids: Value) =>
	ix
		.peopleIn(ids)
		.map((p) => p.name)
		.join(", ");

/** What a stored value stands for, by name: options and people. Undefined for one that says itself. */
export function valueNames(ix: People, p: PropDef, v: Value): string[] | undefined {
	if (p.kind === "person") return ix.peopleIn(v).map((x) => x.name);
	return p.options && optionNames(p, v);
}
