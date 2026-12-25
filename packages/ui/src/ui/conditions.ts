// The conditions of a query as the interface shows them: a field, how it compares, with what.

import type { Index } from "@orbis/core/graph";
import { fmtDate, type Lang, type T } from "@orbis/core/i18n";
import { ME } from "@orbis/core/people";
import { type Cond, type FieldValue, fieldPaths, type Op, STATUS_KEYS } from "@orbis/core/query";
import { printQuery } from "@orbis/core/query-text";
import { fieldLabel } from "./groups";
import { sameField, type ViewField } from "./view-fields";

export type Ctx = { ix: Index; t: T; lang: Lang; fields: ViewField[] };

/** How a condition on a field compares: the query's operators, and "has a value". */
export type Mode = Op | "filled";
/** A condition on one field, as its pill shows it: several values mean "one of them". */
export interface FieldCond {
	prop: string;
	mode: Mode;
	values: FieldValue[];
}
/** What a field holds decides how it can be compared and how its value is chosen. */
type Shape = "options" | "person" | "date" | "number" | "check" | "ref" | "text";

export const MODES: Record<Shape, Mode[]> = {
	options: [":", "!=", "empty", "filled"],
	person: [":", "!=", "empty", "filled"],
	text: [":", "!=", "empty", "filled"],
	ref: [":", "!=", "empty", "filled"],
	number: [":", "!=", "<", ">", "<=", ">=", "empty", "filled"],
	date: [":", "<", ">", "<=", ">=", "empty", "filled"],
	check: [":", "!="],
};
const SIGN: Partial<Record<Mode, string>> = {
	":": "=",
	"!=": "≠",
	"<": "<",
	">": ">",
	"<=": "≤",
	">=": "≥",
};
/** Dates that move with today, as the query stores them. */
export const DAYS = [
	["+0d", "today"],
	["+1d", "tomorrow"],
	["+7d", "in7"],
	["-7d", "ago7"],
	["+30d", "in30"],
] as const;
/** The groups of statuses a list can be filtered by. */
export const STATUS_FILTERS = ["open", "active", "done"] as const;
const BUILTIN_DATES = ["due", "done", "created", "updated"];
const BUILTIN_NUMBERS = ["progress", "subtasks"];

export function shapeOf(f: ViewField): Shape {
	if ((f.kind === "select" || f.kind === "status") && f.prop?.options?.length) return "options";
	if (f.kind === "date" || f.kind === "builtin-date") return "date";
	if (f.kind === "number" || f.kind === "computed") return "number";
	if (f.kind === "checkbox") return "check";
	if (f.kind === "relation" || f.kind === "item") return "ref";
	if (f.kind === "person") return "person";
	return "text";
}

/** The field a condition names: one of the view's, or a built-in one ("due", "title"). */
export function fieldFor(prop: string, { fields, t }: Ctx): ViewField {
	const known = fields.find((f) => sameField(f.key, prop, fields));
	if (known) return known;
	const kind = BUILTIN_DATES.includes(prop)
		? "builtin-date"
		: BUILTIN_NUMBERS.includes(prop)
			? "number"
			: "text";
	return { key: prop, label: fieldLabel(prop, t, fields), kind };
}

/** "Project.status" as a field, "Project › Status"; undefined when the first is none that points to entries. */
function linkedField(prop: string, ctx: Ctx): ViewField | undefined {
	const field = (key: string) => ctx.fields.find((f) => sameField(f.key, key, ctx.fields));
	if (field(prop)) return;
	for (const [first, rest] of fieldPaths(prop)) {
		const by = field(first);
		if (!by || shapeOf(by) !== "ref") continue;
		// not the view's own field of that name: it belongs to the other entry
		const end = linkedField(rest, ctx) ?? fieldFor(rest, { ...ctx, fields: [] });
		return { ...end, key: prop, label: `${by.label} › ${end.label}` };
	}
	return;
}

/** A condition on one field of the entry itself: it has its own editor. */
export function isOwnField(c: Cond, ctx: Ctx): boolean {
	const read = readField(c);
	return !!read && !linkedField(read.prop, ctx);
}

export function modeLabel(shape: Shape, mode: Mode, t: T): string {
	if (mode === "empty") return t("filter.empty");
	if (mode === "filled") return t("filter.filled");
	if (shape === "check") return t(mode === ":" ? "filter.checked" : "filter.unchecked");
	if (shape === "number") return SIGN[mode]!;
	if (shape === "date")
		return t(
			{ ":": "filter.is", "<": "filter.before", ">": "filter.after", "<=": "filter.until" }[
				mode as string
			] ?? "filter.from",
		);
	if (shape === "options" || shape === "person")
		return t(mode === ":" ? "filter.is" : "filter.isNot");
	return t(mode === ":" ? "filter.contains" : "filter.containsNot");
}

const TRUE_WORDS = ["ja", "yes", "true", "1", "wahr", "x"];
/** A checkbox is checked or not: "is false" and "is not true" both read as "is not checked". */
export function checkCond(c: FieldCond): FieldCond {
	if (c.mode !== ":" && c.mode !== "!=") return c; // "is empty", as typed in the text form
	const word = typeof c.values[0] === "string" ? c.values[0].toLowerCase() : "true";
	const checked = (c.mode === ":") === TRUE_WORDS.includes(word);
	return { prop: c.prop, mode: checked ? ":" : "!=", values: ["true"] };
}

/** The condition as "field, comparison, values" – where it is one on a single field. */
export function readField(c: Cond): FieldCond | undefined {
	if ("prop" in c)
		return {
			prop: c.prop,
			mode: c.op,
			values: c.value === undefined || c.value === "" ? [] : [c.value],
		};
	if ("or" in c) {
		const parts = c.or.map(readField);
		const first = parts[0];
		const same = parts.filter((p) => p?.mode === ":" && p.prop === first?.prop) as FieldCond[];
		if (!first || same.length !== parts.length) return;
		return { prop: first.prop, mode: ":", values: same.flatMap((p) => p.values) };
	}
	if ("not" in c) {
		const inner = readField(c.not);
		if (inner?.mode === ":") return { ...inner, mode: "!=" };
		if (inner?.mode === "empty") return { ...inner, mode: "filled" };
	}
	return;
}

export function writeField({ prop, mode, values }: FieldCond): Cond {
	const one = (value: FieldValue | undefined): Cond => ({ prop, op: ":", value });
	if (mode === "empty") return { prop, op: "empty" };
	if (mode === "filled") return { not: { prop, op: "empty" } };
	if (values.length > 1) {
		const any: Cond = { or: values.map(one) };
		return mode === "!=" ? { not: any } : any;
	}
	return { prop, op: mode, value: values[0] };
}

export function valueText(v: FieldValue, shape: Shape, { ix, t, lang }: Ctx): string {
	if (typeof v === "object" && "person" in v)
		return v.person === ME ? t("person.me") : (ix.peopleIn([v.person])[0]?.name ?? "?");
	if (typeof v === "object")
		return "this" in v.ref ? t("filter.thisPage") : (ix.get(v.ref.id)?.title ?? "?");
	if (shape === "date") {
		const day = DAYS.find(([token]) => token === v);
		if (day) return t(`filter.date.${day[1]}`);
		return /^\d{4}-\d{2}-\d{2}$/.test(v) ? fmtDate(lang, v) : v;
	}
	return v;
}

/** Compares with something: a filter just added has no value yet and lets everything through. */
export const isSet = (c: FieldCond) =>
	c.mode === "empty" || c.mode === "filled" || c.values.length > 0;

/** What a condition on this field says without the field's name: "Open, Paused", "is empty". */
export function condText(field: ViewField, c: Cond, ctx: Ctx): string {
	const { t } = ctx;
	if ("status" in c) return t(c.status === "new" ? "group.todo" : `query.status.${c.status}`);
	const read = readField(c);
	if (!read || !isSet(read)) return "";
	const shape = shapeOf(field);
	const { mode, values } = shape === "check" ? checkCond(read) : read;
	if (shape === "check" || !values.length) return modeLabel(shape, mode, t);
	const text = values
		.map((v) => {
			const group = field.key.endsWith(".status") && STATUS_KEYS.find((s) => s === v);
			return group ? condText(field, { status: group }, ctx) : valueText(v, shape, ctx);
		})
		.join(", ");
	return mode === ":" ? text : `${modeLabel(shape, mode, t)} ${text}`;
}

/** How any other condition than one on a field of the entry itself reads on its pill. */
export function condLabel(c: Cond, ctx: Ctx): string {
	const { ix, t, lang } = ctx;
	const read = readField(c);
	const linked = read && linkedField(read.prop, ctx);
	if (linked)
		return `${linked.label}${read.mode === ":" ? ":" : ""} ${condText(linked, c, ctx)}`.trim();
	if ("not" in c) return `${t("query.not")} ${condLabel(c.not, ctx)}`;
	if ("type" in c) return `${t("group.type")}: ${ix.typeName(c.type) ?? c.type}`;
	if ("tag" in c) return `#${c.tag}`;
	if ("under" in c)
		return "this" in c.under
			? t("query.cond.underThis")
			: `${t("filter.under")}: ${ix.get(c.under.id)?.title ?? "?"}`;
	if ("status" in c && c.status !== "new")
		return `${t("group.status")}: ${t(`query.status.${c.status}`)}`;
	return printQuery({ where: c }, lang, ix);
}

/** No condition, the only one, or several joined by `join` ("and", "or"). */
export function combine(conds: Cond[], join: (list: Cond[]) => Cond): Cond | undefined {
	return conds.length <= 1 ? conds[0] : join(conds);
}
