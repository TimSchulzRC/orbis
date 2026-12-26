import { fmtDate } from "@orbis/core/i18n";
import { type Item, type PropDef, parseRange } from "@orbis/core/model";
import { type EvalCtx, fieldOf } from "@orbis/core/query";
import { useT } from "../i18n";
import { cn } from "../lib/utils";
import { repo } from "../repo";
import { CellValue } from "./cells";
import { DateField, InlineText } from "./fields";
import { dueToneOf } from "./item-look";
import { OptionSelect, PropertyField, RangeEditor } from "./PropertyField";
import { Button, Popover } from "./primitives";

/** A property's value if it is text. */
const textProp = (item: Item, id: string) =>
	typeof item.props[id] === "string" ? (item.props[id] as string) : undefined;

function RangeCell({ item, prop, tone }: { item: Item; prop: PropDef; tone?: string }) {
	const { t, lang } = useT();
	const value = textProp(item, prop.id) ?? "";
	const { start, end } = parseRange(value);
	return (
		<Popover
			trigger={(p) => (
				<Button
					variant="plain"
					{...p}
					aria-label={t("props.set", { name: prop.name })}
					className={cn("tap-y w-full truncate text-left tabular-nums hover:text-fg", tone)}
				>
					{start || end ? (
						`${start ? fmtDate(lang, start) : "…"} – ${end ? fmtDate(lang, end) : "…"}`
					) : (
						<span className="text-muted-foreground">{t("props.empty")}</span>
					)}
				</Button>
			)}
		>
			<RangeEditor
				autoFocus={!start}
				className="p-2 text-sm"
				onChange={(x) => repo.setProp(item.id, prop.id, x || null)}
				value={value}
			/>
		</Popover>
	);
}

/** Editable in place where `col` is a property of the entry's type that holds a value of its own. */
export function TableCell({ item, col, ctx }: { item: Item; col: string; ctx: EvalCtx }) {
	const { t } = useT();
	const hit = fieldOf(item, col, ctx.ix);
	const prop = hit?.prop;
	const own =
		prop && !hit.inverse && ctx.ix.schemaOf(item)?.properties.some((x) => x.id === prop.id);
	if (!own || (prop.kind === "computed" && prop.computed?.fn !== "count"))
		return <CellValue ctx={ctx} item={item} name={col} />;
	if ((prop.kind === "status" || prop.kind === "select") && !prop.multiple)
		return <OptionSelect className="flex min-h-6 w-full" item={item} prop={prop} />;
	const tone = dueToneOf(item, prop, ctx.ix.schemaOf(item));
	if (prop.kind === "date" && prop.range) return <RangeCell item={item} prop={prop} tone={tone} />;
	if (prop.kind === "date")
		return (
			<span className="cell-tools block">
				<DateField
					label={prop.name}
					onChange={(x) => repo.setProp(item.id, prop.id, x || null)}
					tone={tone}
					value={textProp(item, prop.id)}
				/>
			</span>
		);
	if (prop.kind === "text" || prop.kind === "url")
		return (
			<InlineText
				className="truncate"
				label={prop.name}
				onCommit={(x) => repo.setProp(item.id, prop.id, x.trim() || null)}
				placeholder={t("props.empty")}
				value={String(item.props[prop.id] ?? "")}
			/>
		);
	return (
		<span className="cell-tools flex min-w-0 items-center gap-1 overflow-hidden">
			<PropertyField item={item} prop={prop} />
		</span>
	);
}
