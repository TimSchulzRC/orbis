// Small pieces of text the tool answers share.

import { InputError } from "@orbis/core/input";
import { displayTitle, type Item, type Progress } from "@orbis/core/model";

/** At most `max` characters, the last one "…" when something is cut. */
export const cut = (s: string, max: number) => (s.length > max ? `${s.slice(0, max - 1)}…` : s);

/** "2026-11-01T10:23" (UTC). */
export const minute = (ts: number) => new Date(ts).toISOString().slice(0, 16);

/** "2026-11-01 10:23" (UTC). */
export const minuteText = (ts: number) => minute(ts).replace("T", " ");

export const titleOf = (i: Item) => displayTitle(i) || "(untitled)";

/** "A", "B" */
export const quoted = (items: Item[]) => items.map((i) => `"${i.title}"`).join(", ");

export const progressText = (p: Progress) => `${p.done}/${p.total}${p.numbers ? "" : " done"}`;

/** What a reference means without the brackets of a [[link]]. */
export const bareRef = (ref: string) => ref.trim().replace(/^\[\[|\]\]$/g, "");

/** Where `part` stands in `body`, which must hold it exactly once. `name`: the parameter it came in. */
export function onlyPlace(body: string, part: string, name: string): number {
	const count = body.split(part).length - 1;
	if (count === 0) throw new InputError(`${name} was not found in the body.`);
	if (count > 1) throw new InputError(`${name} occurs ${count} times; include more context.`);
	return body.indexOf(part);
}
