// The days the calendar and the timeline place entries by: read from a date property, and written
// back when an entry is dragged or made on a day.

import { addDays, dayOf, diffDays, timeOf, withTime } from "@orbis/core/date";
import {
	formatRange,
	type Item,
	type ItemInit,
	type PropDef,
	parseRange,
	propByName,
	type TypeSchema,
} from "@orbis/core/model";
import { type EvalCtx, fieldOf, type QueryDef, viewTypeIds } from "@orbis/core/query";
import { dueProp } from "@orbis/core/traits";
import type { Repo } from "@orbis/sync";

/** First and last day, both "YYYY-MM-DD", so they compare as text. */
export interface Span {
	start: string;
	end: string;
}

/** Of two days the first and the last. */
export const earlier = (a: string, b: string) => (diffDays(a, b) < 0 ? b : a);
export const later = (a: string, b: string) => (diffDays(a, b) > 0 ? b : a);

const isDay = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s);

/** The date a view places entries by: chosen, else the first date property (a due date before others). */
export function dateKey(
	def: QueryDef,
	items: Item[],
	ctx: EvalCtx,
	chosen?: string,
): string | undefined {
	if (chosen) return chosen;
	for (const id of viewTypeIds(def.where, items, ctx.ix, 100)) {
		const schema = ctx.ix.types.get(id)!.schema;
		const prop =
			schema.properties.find((x) => x.kind === "date" && x.range) ??
			dueProp(schema) ??
			schema.properties.find((x) => x.kind === "date");
		if (prop) return prop.name;
	}
	return undefined;
}

/** The stored date of an entry, with its times. */
export function rangeOf(item: Item, key: string, ctx: EvalCtx) {
	const hit = fieldOf(item, key, ctx.ix);
	return parseRange(hit?.kind === "date" ? hit.value : undefined);
}

export function spanOf(item: Item, key: string, ctx: EvalCtx): Span | undefined {
	// a time of day doesn't move the bar: it spans whole days
	const range = rangeOf(item, key, ctx);
	const [from, to] = [dayOf(range.start), dayOf(range.end)];
	const start = isDay(from) ? from : isDay(to) ? to : undefined;
	const end = isDay(to) ? to : start;
	if (!start || !end) return undefined;
	return end < start ? { start: end, end: start } : { start, end };
}

/** The property behind a date key, if it can be written (not "Created", not "Updated"). */
export function dateProp(schema: TypeSchema | undefined, key: string): PropDef | undefined {
	if (key === "due") return dueProp(schema);
	if (key === "created" || key === "updated" || key === "done") return undefined;
	return propByName(schema, key, (p) => p.kind === "date");
}

/** Moving a bar changes the days; a time the value had stays, and so does a side left open. */
export function writeSpan(repo: Repo, item: Item, key: string, span: Span, ctx: EvalCtx) {
	const prop = dateProp(ctx.ix.schemaOf(item), key);
	if (!prop) return;
	const was = parseRange(item.props[prop.id]);
	let start = withTime(span.start, timeOf(was.start));
	let end = withTime(span.end, timeOf(was.end));
	if (prop.range && span.start === span.end) {
		if (!was.end) end = "";
		else if (!was.start) start = "";
	}
	repo.setProp(item.id, prop.id, prop.range ? formatRange(start, end) : start);
}

/** The new entry `init` on this day; undefined where the view's date is nothing its type can take. */
export function dayInit(
	init: ItemInit,
	key: string,
	day: string,
	ctx: EvalCtx,
): ItemInit | undefined {
	const prop = dateProp(ctx.ix.types.get(init.type ?? "")?.schema, key);
	if (!prop) return undefined;
	return { ...init, props: { ...init.props, [prop.id]: prop.range ? formatRange(day, "") : day } };
}

/** A span after dragging by `days`: the whole bar, or one edge (never past the other). */
export function draggedSpan(span: Span, mode: "move" | "start" | "end", days: number): Span {
	// an end in the last year there is ("endless") has no day after it to go to
	const end = addDays(span.end, days);
	const to = isDay(end) ? end : span.end;
	if (mode === "move") return { start: addDays(span.start, days), end: to };
	if (mode === "start")
		return { start: earlier(addDays(span.start, days), span.end), end: span.end };
	return { start: span.start, end: later(to, span.start) };
}

export const spanDays = (span: Span) => diffDays(span.start, span.end) + 1;
