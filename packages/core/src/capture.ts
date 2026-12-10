// Quick capture in an inbox view: one typed line becomes an entry with its place and due date, as
// fast as a checklist line. "Garten: Hecke schneiden morgen" or "Hecke schneiden @Garten Fr". What
// is not recognized for sure stays in the title as typed.

import { todayISO } from "./date";
import type { Index } from "./graph";
import { parseDate } from "./input";
import { type Item, type ItemInit, isContent, META_TYPE, titleKey } from "./model";
import { type Cond, initFromWhere, runQuery } from "./query";
import { dueProp } from "./traits";

/** A place a line can name: an entry and its title. */
export interface PlaceCandidate {
	id: string;
	title: string;
}

export interface Captured {
	/** The line without what was recognized. */
	title: string;
	/** The place it names; `token` is the text it was named with ("Garten:" or "@Garten"). */
	place?: PlaceCandidate & { token: string };
	/** The due date at its end (YYYY-MM-DD); `token` is the text it was given with ("morgen"). */
	due?: { date: string; token: string };
}

export interface CaptureOptions {
	/** The places the line may name (placeCandidates). */
	places: PlaceCandidate[];
	/** Whether to read a due date: only for a type that has one. */
	dates: boolean;
	today?: string;
	/** Tokens taken back by the user: they stay text. */
	keep?: { place?: string; due?: string };
}

const squash = (s: string) => s.replace(/\s+/g, " ").trim();

/** The one candidate whose title is `name`, ignoring case; none if no or several. */
function exact(places: PlaceCandidate[], name: string): PlaceCandidate | undefined {
	const key = titleKey(name);
	const hits = places.filter((p) => titleKey(p.title) === key);
	return hits.length === 1 ? hits[0] : undefined;
}

/** The one candidate whose title starts with `name`; none if no or several. */
function byStart(places: PlaceCandidate[], name: string): PlaceCandidate | undefined {
	const key = titleKey(name);
	const hits = places.filter((p) => titleKey(p.title).startsWith(key));
	return hits.length === 1 ? hits[0] : undefined;
}

/** "Name: rest" at the start of the line: the name must be a place's whole title. */
function prefixPlace(line: string, places: PlaceCandidate[]) {
	const m = /^([^:]{1,80}?):\s+(\S.*)$/.exec(line);
	if (!m) return;
	const place = exact(places, m[1]!);
	return place && { place: { ...place, token: `${m[1]!.trim()}:` }, rest: m[2]! };
}

/**
 * "@Name" anywhere: the longest run of words after it that is a place's whole title, else the one
 * place whose title starts with the first word ("@Gar" for "Garten").
 */
function atPlace(line: string, places: PlaceCandidate[]) {
	const words = line.split(" ");
	for (const [i, word] of words.entries()) {
		if (!word.startsWith("@") || word.length < 2) continue;
		const after = [word.slice(1), ...words.slice(i + 1)];
		for (let n = Math.min(after.length, 5); n >= 1; n--) {
			// a comma or colon after the name belongs to the sentence
			const name = after
				.slice(0, n)
				.join(" ")
				.replace(/[,;:.!?]+$/, "");
			const place = exact(places, name) ?? (n === 1 ? byStart(places, name) : undefined);
			if (!place) continue;
			const token = words.slice(i, i + n).join(" ");
			const rest = [...words.slice(0, i), ...words.slice(i + n)].join(" ");
			return { place: { ...place, token }, rest };
		}
	}
	return;
}

/**
 * The due date at the end of the line, as the server reads dates (parseDate). A short weekday
 * ("Fr", "Do", "Sun") only with a capital: "so" and "do" are words too. A day before today is no
 * due date ("gestern", "-2d"), except a day without a year, which means the next one ("5.1." in
 * December).
 */
function dueAt(words: string[], today: string): { date: string; token: string } | undefined {
	// the longest first: "in 3 Tagen", "day after tomorrow"; a word stays for the title
	for (let n = Math.min(words.length - 1, 3); n >= 1; n--) {
		const token = words.slice(-n).join(" ");
		if (/^[a-z]{2,3}$/.test(token)) continue;
		let date = parseDate(token, today);
		if (date && date < today && /^\d{1,2}\.\d{1,2}\.$/.test(token))
			date = parseDate(`${token}${Number(today.slice(0, 4)) + 1}`, today);
		if (date && date >= today) return { date, token };
	}
	return undefined;
}

/** Reads a line: its place (a leading "Name:" or "@Name") and its due date (the last words). */
export function parseCapture(text: string, opts: CaptureOptions): Captured {
	let rest = squash(text);
	const out: Captured = { title: rest };
	const found = prefixPlace(rest, opts.places) ?? atPlace(rest, opts.places);
	if (found && found.place.token !== opts.keep?.place && squash(found.rest)) {
		out.place = found.place;
		rest = squash(found.rest);
	}
	if (opts.dates) {
		const due = dueAt(rest.split(" "), opts.today ?? todayISO());
		if (due && due.token !== opts.keep?.due) {
			out.due = due;
			rest = squash(rest.slice(0, -due.token.length));
		}
	}
	out.title = rest;
	return out;
}

/**
 * Where entries like a view's go: what entries of its type (or, without one, those its filter
 * matches) already lie in, and every entry of the types those places have. A relation of the type
 * that follows the place (a task's project) adds its type. The app gives no type a role, so the
 * places come from what the user did so far.
 */
export function placeCandidates(ix: Index, where: Cond | undefined): Item[] {
	const type = initFromWhere(where, ix)?.type;
	const sources = type
		? ix.live.filter((i) => i.type === type)
		: where
			? runQuery({ where }, { ix }).items
			: ix.live;
	const out = new Map<string, Item>();
	const types = new Set<string>();
	for (const s of sources)
		for (const p of ix.items(ix.parentsOf(s.id))) {
			out.set(p.id, p);
			if (p.type) types.add(p.type);
		}
	for (const p of ix.types.get(type ?? "")?.schema.properties ?? [])
		if (p.above) types.add(p.above);
	// a sub-task's task is a place, the type's other entries are not
	if (type) types.delete(type);
	types.delete(META_TYPE);
	for (const i of ix.live) if (i.type && types.has(i.type)) out.set(i.id, i);
	return [...out.values()].filter((i) => isContent(i) && i.kind === "note" && !i.deleted);
}

/**
 * What a line typed into a view creates: what the view's filter asks for (initFromWhere), the
 * place it names as its home and its due date. Undefined while the filter names a type that is gone.
 */
export function captureInit(
	ix: Index,
	where: Cond | undefined,
	text: string,
	keep?: CaptureOptions["keep"],
	today = todayISO(),
): { init: ItemInit; captured: Captured } | undefined {
	const init = initFromWhere(where, ix);
	if (!init) return undefined;
	const due = dueProp(ix.types.get(init.type ?? "")?.schema);
	const places = placeCandidates(ix, where).map(({ id, title }) => ({ id, title }));
	const captured = parseCapture(text, { places, dates: !!due, today, keep });
	const parents = init.parents ?? [];
	return {
		captured,
		init: {
			...init,
			title: captured.title,
			parents: captured.place
				? [captured.place.id, ...parents.filter((p) => p !== captured.place!.id)]
				: parents,
			props:
				due && captured.due ? { ...init.props, [due.id]: captured.due.date } : { ...init.props },
		},
	};
}
