// The fields a view can show, sort, group and filter by: the properties of the types it lists and
// the built-in ones.

import { perIndex } from "@orbis/core/graph";
import { type PropDef, type PropKind, titleKey, type ViewTab } from "@orbis/core/model";
import { type Cond, typesIn, viewTypeIds } from "@orbis/core/query";
import { parseQuery } from "@orbis/core/query-text";
import { dueProp } from "@orbis/core/traits";
import {
	Calendar,
	CheckSquare,
	CircleDashed,
	Clock,
	CornerLeftUp,
	Hash,
	Link,
	Link2,
	ListChecks,
	Sigma,
	Tag,
	Type,
} from "lucide-react";
import type { ComponentType } from "react";
import { useIndex } from "../hooks";
import { useT } from "../i18n";

/** The relations that show on the other entry too ("Blockiert diese"), and the types they point to. */
const mirrored = perIndex((ix) =>
	[...ix.types.values()].flatMap(({ id, schema }) =>
		schema.properties
			.filter((p) => p.kind === "relation" && !p.symmetric && p.inverseName)
			.map((p) => ({
				type: id,
				name: p.inverseName!,
				targets: p.target ? typesIn(parseQuery(p.target, ix).def.where) : [],
			})),
	),
);

type Icon = ComponentType<{ size?: number; className?: string }>;

export const PROP_ICON: Record<PropKind, Icon> = {
	text: Type,
	number: Hash,
	date: Calendar,
	checkbox: CheckSquare,
	url: Link,
	select: ListChecks,
	status: CircleDashed,
	relation: Link2,
	computed: Sigma,
};
const FIELD_ICON: Record<string, Icon> = { item: CornerLeftUp, tags: Tag, "builtin-date": Clock };

export function FieldIcon({ kind, size = 14 }: { kind: ViewField["kind"]; size?: number }) {
	const Icon = FIELD_ICON[kind] ?? PROP_ICON[kind as PropKind] ?? Type;
	return <Icon className="shrink-0 text-muted-foreground" size={size} />;
}

export interface ViewField {
	key: string; // stored in columns / sort / group: a built-in field or the property's name
	label: string;
	kind: PropDef["kind"] | "item" | "tags" | "builtin-date";
	prop?: PropDef;
	builtin?: "status" | "due"; // the built-in field that is this property
}

/** The type's date can be stored as "due" and its status as "status": the same field as the property. */
export function sameField(a: string, b: string, fields: ViewField[]): boolean {
	const own = (key: string) =>
		titleKey(fields.find((f) => f.builtin === titleKey(key))?.key ?? key);
	return own(a) === own(b);
}

/** Fields of the types a view lists (and the built-in ones), for columns, sorting, grouping and dates. */
export function useViewFields(
	where: Cond | undefined,
	sample: { type: string | null }[] = [],
): ViewField[] {
	const ix = useIndex();
	const { t } = useT();
	const typeIds = viewTypeIds(where, sample, ix);
	const out: ViewField[] = [];
	const seen = new Set<string>();
	const push = (f: ViewField) => {
		if (seen.has(titleKey(f.key))) return;
		seen.add(titleKey(f.key));
		out.push(f);
	};
	for (const id of typeIds) {
		const { schema } = ix.types.get(id)!;
		for (const p of schema.properties) {
			const builtin =
				p.kind === "status" ? "status" : dueProp(schema)?.id === p.id ? "due" : undefined;
			push({ key: p.name, label: p.name, kind: p.kind, prop: p, builtin });
		}
	}
	for (const { type, name, targets } of mirrored(ix))
		if (targets.length ? targets.some((x) => typeIds.includes(x)) : typeIds.includes(type))
			push({ key: name, label: name, kind: "relation" });
	push({ key: "above", label: t("field.above"), kind: "item" });
	push({ key: "area", label: t("field.area"), kind: "item" });
	push({ key: "tags", label: t("item.tags"), kind: "tags" });
	push({ key: "created", label: t("field.created"), kind: "builtin-date" });
	push({ key: "updated", label: t("field.updated"), kind: "builtin-date" });
	return out;
}

type Sort = NonNullable<ViewTab["sort"]>;

/**
 * Sorted by this field alone, ascending. Where it is sorted by already, the direction turns, and
 * the other fields stay. `last`: after descending it is no longer sorted by (a click on a column's head).
 */
export function nextSort(sort: Sort, key: string, fields: ViewField[], last?: boolean): Sort {
	const n = sort.findIndex((s) => sameField(s.key, key, fields));
	if (n < 0) return [{ key }];
	if (sort[n]!.desc && last) return sort.filter((_, m) => m !== n);
	return sort.map((s, m) => (m === n ? { key: s.key, ...(s.desc ? {} : { desc: true }) } : s));
}
