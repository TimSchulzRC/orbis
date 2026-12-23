// The filter of a type's view: one menu with a line per field that says what it is set to, and
// beside it the field's choices. Each choice filters at once.

import { type Cond, conjuncts, type Ref } from "@orbis/core/query";
import { ChevronLeft, ChevronRight, FolderTree, ListFilter, X } from "lucide-react";
import { type ReactNode, useState } from "react";
import {
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuItem,
	DropdownMenuSeparator,
	DropdownMenuSub,
	DropdownMenuSubContent,
	DropdownMenuSubTrigger,
	DropdownMenuTrigger,
	keepOpen,
} from "../components/ui/dropdown-menu";
import { useIndex, useNarrow } from "../hooks";
import { useT } from "../i18n";
import { cn } from "../lib/utils";
import {
	type Ctx,
	combine,
	condLabel,
	condText,
	readField,
	shapeOf,
	valueText,
} from "./conditions";
import { FieldChoices, PageChoices, type SetCond, TagChoices } from "./FieldChoices";
import { Button } from "./primitives";
import { FieldIcon, sameField, type ViewField } from "./view-fields";

/** A line of the menu. `body` holds its choices. */
interface Row {
	id: string;
	icon: ReactNode;
	label: string;
	value?: string; // what it is set to; none: not filtered
	body: ReactNode;
}

function MenuRows({
	where,
	base,
	fields,
	onChange,
}: {
	where: Cond | undefined;
	base: Cond;
	fields: ViewField[];
	onChange: SetCond;
}) {
	const ix = useIndex();
	const { t, lang } = useT();
	const narrow = useNarrow();
	const ctx: Ctx = { ix, t, lang, fields };
	const [page, setPage] = useState<string | null>(null); // on a phone: the line that is open
	// the field that gets one more condition, and how many lines it has then
	const [more, setMore] = useState<{ id: string; count: number } | null>(null);
	const parts = where ? conjuncts(where) : [];
	const put = (n: number): SetCond => {
		return (c) => {
			const next = [...parts];
			next.splice(n, 1, ...(c ? [c] : []));
			onChange(combine(next, (and) => ({ and })));
		};
	};
	const used = new Set<number>();
	/** One line per condition `mine` finds, and an empty one where there is none or one more is wanted. */
	const lines = (
		id: string,
		mine: (c: Cond) => boolean,
		line: (part: Cond | undefined, set: SetCond, count: number) => Omit<Row, "id">,
	): Row[] => {
		const found = parts.flatMap((c, n) => (!used.has(n) && mine(c) ? [n] : []));
		for (const n of found) used.add(n);
		const wanted = more?.id === id ? more.count : 1;
		const places = found.length < wanted ? [...found, parts.length] : found;
		return places.map((n, k) => ({ id: `${id}:${k}`, ...line(parts[n], put(n), places.length) }));
	};
	const fieldLines = (f: ViewField) =>
		lines(
			f.key,
			(c) => {
				if ("status" in c) return f.kind === "status";
				const read = readField(c);
				return !!read && sameField(read.prop, f.key, fields);
			},
			(part, set, count) => ({
				icon: <FieldIcon kind={f.kind} />,
				label: f.label,
				value: part && condText(f, part, ctx),
				body: (
					<FieldChoices
						base={base}
						ctx={ctx}
						field={f}
						groups
						onChange={set}
						onMore={
							part && ["date", "number"].includes(shapeOf(f))
								? () => {
										setMore({ id: f.key, count: count + 1 });
										if (narrow) setPage(null);
									}
								: undefined
						}
						part={part}
					/>
				),
			}),
		);
	const title: ViewField = { key: "title", label: t("field.title"), kind: "text" };
	const own = fields.filter((f) => f.kind !== "tags" && f.kind !== "item");
	/** Lines for what is no field; several values mean "one of them". */
	const anyLines = <V,>(
		id: string,
		read: (c: Cond) => V | undefined,
		write: (value: V) => Cond,
		line: (values: V[], set: (values: V[]) => void) => Omit<Row, "id">,
	) => {
		const readAll = (c: Cond) => ("or" in c ? c.or : [c]).map(read);
		return lines(
			id,
			(c) => !readAll(c).includes(undefined),
			(part, set) =>
				line(part ? (readAll(part) as V[]) : [], (next) =>
					set(combine(next.map(write), (or) => ({ or }))),
				),
		);
	};
	const places = anyLines<{ ref: Ref }>(
		"under",
		(c) => ("under" in c ? { ref: c.under } : undefined),
		(v) => ({ under: v.ref }),
		(values, set) => ({
			icon: <FolderTree className="shrink-0 text-muted-foreground" size={14} />,
			label: t("filter.under"),
			value: values.map((v) => valueText(v, "ref", ctx)).join(", "),
			body: (
				<PageChoices
					base={base}
					ctx={ctx}
					onChange={set}
					pagesOf={(i) => ix.ancestors(i.id)}
					values={values}
				/>
			),
		}),
	);
	const tags = anyLines<string>(
		"tags",
		(c) => ("tag" in c ? c.tag : undefined),
		(tag) => ({ tag }),
		(values, set) => ({
			icon: <FieldIcon kind="tags" />,
			label: t("item.tags"),
			value: values.map((tag) => `#${tag}`).join(", "),
			body: <TagChoices base={base} ctx={ctx} onChange={set} tags={values} />,
		}),
	);
	const sections: Row[][] = [
		[title, ...own.filter((f) => f.kind !== "builtin-date")].flatMap(fieldLines),
		[...places, ...fields.filter((f) => f.kind === "item").flatMap(fieldLines), ...tags],
		own.filter((f) => f.kind === "builtin-date").flatMap(fieldLines),
	];
	// conditions no field stands for (an alternative, the inbox): to remove
	const others = parts.flatMap((c, n) => (used.has(n) ? [] : [{ c, n }]));
	const back = (
		<DropdownMenuItem
			className="gap-1 text-xs text-muted-foreground"
			onSelect={keepOpen(() => setPage(null))}
		>
			<ChevronLeft size={13} /> {t("query.back")}
		</DropdownMenuItem>
	);
	const shown = sections.flat().find((r) => r.id === page);
	if (narrow && shown)
		return (
			<>
				{back}
				{shown.body}
			</>
		);
	const row = (r: Row) => {
		const line = (
			<>
				{r.icon}
				<span className="shrink-0">{r.label}</span>
				<span
					className={cn(
						"min-w-0 flex-1 truncate text-right text-xs",
						r.value ? "font-medium text-fg" : "text-muted-foreground",
					)}
				>
					{r.value || t("filter.all")}
				</span>
				<ChevronRight className="shrink-0 text-muted-foreground" size={14} />
			</>
		);
		if (narrow)
			return (
				<DropdownMenuItem key={r.id} onSelect={keepOpen(() => setPage(r.id))}>
					{line}
				</DropdownMenuItem>
			);
		return (
			<DropdownMenuSub key={r.id}>
				<DropdownMenuSubTrigger>{line}</DropdownMenuSubTrigger>
				<DropdownMenuSubContent className="w-60">{r.body}</DropdownMenuSubContent>
			</DropdownMenuSub>
		);
	};
	return (
		<>
			{sections.map((rows, n) => (
				// biome-ignore lint/suspicious/noArrayIndexKey: the sections are fixed
				<div key={n}>
					{n > 0 && <DropdownMenuSeparator />}
					{rows.map(row)}
				</div>
			))}
			{others.length > 0 && <DropdownMenuSeparator />}
			{others.map(({ c, n }) => (
				<DropdownMenuItem
					aria-label={`${t("query.removeCond")}: ${condLabel(c, ctx)}`}
					key={`other${n}`}
					onSelect={keepOpen(() => put(n)(undefined))}
				>
					<span className="min-w-0 flex-1 truncate font-medium">{condLabel(c, ctx)}</span>
					<X className="shrink-0 text-muted-foreground" size={14} />
				</DropdownMenuItem>
			))}
			{parts.length > 0 && (
				<>
					<DropdownMenuSeparator />
					<DropdownMenuItem
						onSelect={keepOpen(() => {
							setMore(null);
							onChange(undefined);
						})}
					>
						<X className="shrink-0 text-muted-foreground" size={14} />
						{t("filter.clear")}
					</DropdownMenuItem>
				</>
			)}
		</>
	);
}

/** The filter button of a type's view; it says how many conditions are set. `base`: what the view lists unfiltered. */
export function FilterMenu(props: React.ComponentProps<typeof MenuRows>) {
	const { t } = useT();
	const count = props.where ? conjuncts(props.where).length : 0;
	return (
		<DropdownMenu modal={false}>
			<DropdownMenuTrigger asChild>
				<Button
					aria-label={count ? t("filter.count", { count }) : t("filter.title")}
					className={cn(
						"tap inline-flex h-8 min-w-8 items-center justify-center gap-1 rounded-lg px-2 text-muted-foreground hover:bg-hover hover:text-fg aria-expanded:bg-hover aria-expanded:text-fg",
						count > 0 && "text-fg",
					)}
					title={t("filter.title")}
					variant="plain"
				>
					<ListFilter size={16} />
					{count > 0 && <span className="text-xs tabular-nums">{count}</span>}
				</Button>
			</DropdownMenuTrigger>
			<DropdownMenuContent align="end" className="w-[min(18rem,85vw)]">
				<MenuRows {...props} />
			</DropdownMenuContent>
		</DropdownMenu>
	);
}
