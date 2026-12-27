// The due date of an entry, moved with a tap on "Tomorrow" or a day of the month.

import { addDays, dayOf, diffDays, timeOf, withTime } from "@orbis/core/date";
import { formatRange, parseRange, type Value } from "@orbis/core/model";

/**
 * The date `value` so that it is due on `day`: a time stays, and a range moves as a whole, as it is
 * due at its end. `range`: the property holds ranges; one without an end gets `day` as its end.
 */
export function dueOn(value: Value | undefined, day: string, range = false): string {
	const v = typeof value === "string" ? value : "";
	if (!v.includes("/") && (v || !range)) return withTime(day, timeOf(v));
	const { start, end } = parseRange(v);
	if (!end) return formatRange(dayOf(start) <= day ? start : "", day);
	const from = start && withTime(addDays(start, diffDays(end, day)), timeOf(start));
	return formatRange(from, withTime(day, timeOf(end)));
}
