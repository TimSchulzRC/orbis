import { fmtDate, fmtNumber } from "@orbis/core/i18n";
import { type Item, isEmpty } from "@orbis/core/model";
import { type EvalCtx, fieldOf } from "@orbis/core/query";
import { dueProp } from "@orbis/core/traits";
import { itemHref } from "../hooks";
import { useT } from "../i18n";
import { cn } from "../lib/utils";
import { AreaChip } from "./groups";
import { dueToneOf, EmptyDash, StatusPill, Tag } from "./item-look";
import { PeopleNames } from "./People";
import { PercentBar } from "./progress";

/** The properties a view shows while none are chosen. */
export function defaultColumns(items: Item[], ctx: EvalCtx): string[] {
	const names: string[] = [];
	for (const i of items.slice(0, 50)) {
		for (const p of ctx.ix.schemaOf(i)?.properties ?? [])
			if (!names.includes(p.name)) names.push(p.name);
		for (const n of Object.keys(i.extra)) if (!names.includes(n)) names.push(n);
	}
	return names.slice(0, 6);
}

/** A property of an entry to read, in a table or on a card. */
export function CellValue({ item, name, ctx }: { item: Item; name: string; ctx: EvalCtx }) {
	const { lang } = useT();
	if (name === "tags")
		return (
			<span className="flex flex-wrap gap-1">
				{item.tags.map((x) => (
					<Tag key={x} tag={x} />
				))}
			</span>
		);
	const hit = fieldOf(item, name, ctx.ix);
	const share = hit?.prop?.kind === "computed" && hit.prop.computed?.fn !== "count";
	if (share || name === "progress") {
		const progress = share ? ctx.ix.progressFor(item, hit.prop!.computed) : ctx.ix.progressOf(item);
		return progress ? <PercentBar {...progress} /> : <EmptyDash />;
	}
	if (!hit || isEmpty(hit.value)) return <EmptyDash />;
	const v = hit.value;
	if (name === "area") return <AreaChip id={String(v)} />;
	if (hit.kind === "item") {
		const target = ctx.ix.get(String(v));
		return target ? (
			<a className="hover:underline" href={itemHref(target.id)}>
				{target.title || "–"}
			</a>
		) : (
			<EmptyDash />
		);
	}
	if (hit.kind === "select" || hit.kind === "status") {
		const ids = Array.isArray(v) ? (v as string[]) : [String(v)];
		return (
			<span className="flex flex-wrap gap-1">
				{ids.map((id) => {
					const option = hit.prop?.options?.find((o) => o.id === id);
					return option ? (
						<StatusPill key={id} option={option} small />
					) : (
						<span key={id}>{id}</span>
					);
				})}
			</span>
		);
	}
	if (hit.kind === "person") return <PeopleNames people={ctx.ix.peopleIn(v as string[])} />;
	if (hit.kind === "relation")
		return (
			<span className="flex flex-wrap gap-x-2">
				{(v as string[]).map((id) => {
					const target = ctx.ix.get(id);
					return target ? (
						<a className="hover:underline" href={itemHref(id)} key={id}>
							{target.title}
						</a>
					) : null;
				})}
			</span>
		);
	if (hit.kind === "date") {
		const schema = ctx.ix.schemaOf(item);
		// the built-in field "due" comes without its property
		const prop = name === "due" ? dueProp(schema) : hit.prop;
		return (
			<span className={cn("whitespace-nowrap", prop && dueToneOf(item, prop, schema))}>
				{String(v)
					.split("/")
					.map((d) => fmtDate(lang, d))
					.join(" – ")}
			</span>
		);
	}
	if (hit.kind === "number")
		return (
			<span className="tabular-nums">{typeof v === "number" ? fmtNumber(lang, v) : String(v)}</span>
		);
	if (hit.kind === "checkbox") return <span>{v ? "✓" : "–"}</span>;
	if (hit.kind === "url")
		return (
			<a className="text-link hover:underline" href={String(v)} rel="noopener" target="_blank">
				{String(v).replace(/^https?:\/\//, "")}
			</a>
		);
	// long text stays two lines in tables and boards; the full text is on the page
	return <span className="line-clamp-2">{Array.isArray(v) ? v.join(", ") : String(v)}</span>;
}

/** Of a view's properties the ones this entry has a value for: what its card shows. */
export const filledColumns = (item: Item, cols: string[], ctx: EvalCtx) =>
	cols.filter((c) => !isEmpty(fieldOf(item, c, ctx.ix)?.value));

/** A property on a card, where nothing says what a number counts. */
export function CardValue({ item, name, ctx }: { item: Item; name: string; ctx: EvalCtx }) {
	const { t } = useT();
	if (name !== "subtasks") return <CellValue ctx={ctx} item={item} name={name} />;
	return <span>{t("card.subtasks", { count: Number(fieldOf(item, name, ctx.ix)?.value) })}</span>;
}
