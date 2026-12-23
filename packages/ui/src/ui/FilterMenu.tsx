// The filter of a type's view: one menu with a line per field that says what it is set to, and
// beside it the field's choices. Each choice filters at once.

import { type Item, titleKey } from "@orbis/core/model";
import { type Cond, conjuncts, type FieldValue, fieldOf } from "@orbis/core/query";
import {
	Check,
	ChevronDown,
	ChevronLeft,
	ChevronRight,
	FolderTree,
	ListFilter,
	Plus,
	X,
} from "lucide-react";
import { type ReactNode, useState } from "react";
import {
	DropdownMenu,
	DropdownMenuCheckboxItem,
	DropdownMenuContent,
	DropdownMenuItem,
	DropdownMenuSeparator,
	DropdownMenuSub,
	DropdownMenuSubContent,
	DropdownMenuSubTrigger,
	DropdownMenuTrigger,
} from "../components/ui/dropdown-menu";
import { Input } from "../components/ui/input";
import { useIndex, useNarrow } from "../hooks";
import { titleOf, useT } from "../i18n";
import { cn } from "../lib/utils";
import { ItemIcon, pal } from "./item-look";
import { Button } from "./primitives";
import {
	type Ctx,
	checkCond,
	combine,
	condLabel,
	DAYS,
	type FieldCond,
	MODES,
	type Mode,
	modeLabel,
	readField,
	shapeOf,
	valueText,
	writeField,
} from "./QueryEditor";
import { useQuery } from "./Results";
import { FieldIcon, sameField, type ViewField } from "./view-fields";

/** Pages or tags offered at once; the search finds the rest. */
const MAX_CHOICES = 50;

type SetCond = (c: Cond | undefined) => void;

/** A line of the menu. `body` holds its choices. */
interface Row {
	id: string;
	icon: ReactNode;
	label: string;
	value?: string; // what it is set to; undefined: not filtered
	body: ReactNode;
}

/** A choice stays open: several can be made in a row. `quiet`: hovering keeps the focus in the search. */
function Choice({
	on,
	onPick,
	icon,
	count,
	quiet,
	children,
}: {
	on: boolean;
	onPick: () => void;
	icon?: ReactNode;
	count?: number;
	quiet?: boolean;
	children: ReactNode;
}) {
	const keepFocus = quiet ? (e: React.PointerEvent) => e.preventDefault() : undefined;
	return (
		<DropdownMenuCheckboxItem
			checked={on}
			onCheckedChange={onPick}
			onPointerLeave={keepFocus}
			onPointerMove={keepFocus}
			onSelect={(e) => e.preventDefault()}
		>
			{icon}
			<span className="min-w-0 flex-1 truncate">{children}</span>
			{!!count && (
				<span aria-hidden className="shrink-0 text-xs tabular-nums text-muted-foreground">
					{count}
				</span>
			)}
			<Check className={cn("shrink-0 text-muted-foreground", !on && "invisible")} size={14} />
		</DropdownMenuCheckboxItem>
	);
}

/** A text field in the menu keeps its keys; the arrow down leads on to the choices. */
function MenuInput(props: React.ComponentProps<typeof Input>) {
	return (
		<div className="p-1">
			<Input
				{...props}
				className="w-full"
				onKeyDown={(e) => {
					if (e.key === "Escape") return;
					e.stopPropagation();
					if (e.key !== "ArrowDown") return;
					e.preventDefault();
					e.currentTarget
						.closest('[role="menu"]')
						?.querySelector<HTMLElement>('[role="menuitemcheckbox"]')
						?.focus();
				}}
				variant="sm"
			/>
		</div>
	);
}

interface Option {
	key: string;
	label: string;
	icon?: ReactNode;
	count?: number;
}

/** "All", then what the entries have, with a search. */
function SearchChoices({
	options,
	isOn,
	onToggle,
	onClear,
}: {
	options: Option[];
	isOn: (o: Option) => boolean;
	onToggle: (o: Option) => void;
	onClear: () => void;
}) {
	const { t } = useT();
	const narrow = useNarrow();
	const [search, setSearch] = useState("");
	const found = options.filter((o) => titleKey(o.label).includes(titleKey(search)));
	return (
		<>
			<MenuInput
				aria-label={t("filter.searchValue")}
				autoFocus={!narrow}
				onChange={(e) => setSearch(e.target.value)}
				placeholder={t("filter.searchValue")}
				value={search}
			/>
			{!search && (
				<Choice on={!options.some(isOn)} onPick={onClear} quiet>
					{t("filter.all")}
				</Choice>
			)}
			{found.slice(0, MAX_CHOICES).map((o) => (
				<Choice
					count={o.count}
					icon={o.icon}
					key={o.key}
					on={isOn(o)}
					onPick={() => onToggle(o)}
					quiet
				>
					{o.label}
				</Choice>
			))}
			{!found.length && (
				<p className="px-2.5 py-1.5 text-sm text-muted-foreground">{t("picker.none")}</p>
			)}
		</>
	);
}

/** How often each value occurs in the entries, the most frequent first. */
function counted(entries: Item[], values: (i: Item) => string[]): Map<string, number> {
	const counts = new Map<string, number>();
	for (const i of entries)
		for (const v of new Set(values(i))) counts.set(v, (counts.get(v) ?? 0) + 1);
	return new Map([...counts].sort((a, b) => b[1] - a[1]));
}

/** The pages the entries name in this field: any other would leave an empty list. */
function PageChoices({
	entries,
	pagesOf,
	values,
	onChange,
	ctx: { ix, t },
}: {
	entries: Item[];
	pagesOf: (i: Item) => string[];
	values: FieldValue[];
	onChange: (values: FieldValue[]) => void;
	ctx: Ctx;
}) {
	const isPage = (v: FieldValue, id: string) =>
		typeof v === "object"
			? "id" in v.ref && v.ref.id === id
			: titleKey(v) === titleKey(ix.get(id)?.title ?? "");
	const counts = counted(entries, pagesOf);
	for (const v of values)
		if (typeof v === "object" && "id" in v.ref && !counts.has(v.ref.id)) counts.set(v.ref.id, 0);
	const options = [...counts].flatMap(([id, count]) => {
		const item = ix.get(id);
		return item
			? [{ key: id, label: titleOf(item, t), icon: <ItemIcon item={item} size={14} />, count }]
			: [];
	});
	return (
		<SearchChoices
			isOn={(o) => values.some((v) => isPage(v, o.key))}
			onClear={() => onChange([])}
			onToggle={(o) => {
				const rest = values.filter((v) => !isPage(v, o.key));
				onChange(rest.length < values.length ? rest : [...values, { ref: { id: o.key } }]);
			}}
			options={options}
		/>
	);
}

/** The choices of one field: how it compares, and with what. Without a value it does not filter. */
function FieldChoices({
	field,
	part,
	entries,
	ctx,
	onChange,
	onMore,
}: {
	field: ViewField;
	part: Cond | undefined;
	entries: Item[];
	ctx: Ctx;
	onChange: SetCond;
	/** One more condition on this field ("from … until …"). */
	onMore?: () => void;
}) {
	const { t, ix } = ctx;
	const narrow = useNarrow();
	const shape = shapeOf(field);
	const read = part && readField(part);
	const cond = read && shape === "check" ? checkCond(read) : read;
	// chosen before there is a value to compare with
	const [nextMode, setNextMode] = useState<Mode>(MODES[shape][0]!);
	const [modes, setModes] = useState(false);
	const mode = cond?.mode ?? nextMode;
	const values = cond?.values ?? [];
	const write = (patch: Partial<FieldCond>) =>
		onChange(writeField({ prop: cond?.prop ?? field.key, mode, values, ...patch }));
	const setValues = (next: FieldValue[]) => {
		setNextMode(mode);
		if (next.length) write({ values: next });
		else onChange(undefined);
	};
	const clear = () => {
		setNextMode(MODES[shape][0]!);
		onChange(undefined);
	};
	const text = typeof values[0] === "string" ? values[0] : "";
	const all = (
		<Choice on={!part} onPick={clear}>
			{t("filter.all")}
		</Choice>
	);
	if (shape === "check")
		return (
			<>
				{all}
				{MODES.check.map((m) => (
					<Choice key={m} on={cond?.mode === m} onPick={() => write({ mode: m, values: ["true"] })}>
						{modeLabel(shape, m, t)}
					</Choice>
				))}
			</>
		);

	const pickMode = (m: Mode) => {
		setModes(false);
		setNextMode(m);
		if (m === "empty" || m === "filled" || values.length) write({ mode: m });
		else onChange(undefined);
	};
	const choices = () => {
		if (mode === "empty" || mode === "filled") return all;
		if (shape === "options") {
			const isOption = (v: FieldValue, o: { id: string; name: string }) =>
				typeof v === "string" && (titleKey(v) === titleKey(o.name) || v === o.id);
			const group = part && "status" in part ? part.status : undefined;
			return (
				<>
					{all}
					{field.kind === "status" && (
						<>
							{(["open", "active", "done"] as const).map((s) => (
								<Choice
									key={s}
									on={group === s}
									onPick={() => {
										setNextMode(":"); // a group has no "is not"
										onChange({ status: s });
									}}
								>
									{t(`query.status.${s}`)}
								</Choice>
							))}
							<DropdownMenuSeparator />
						</>
					)}
					{field.prop!.options!.map((o) => {
						const on = values.some((v) => isOption(v, o));
						return (
							<Choice
								icon={
									<span
										className="size-2 shrink-0 rounded-full"
										style={{ background: pal(o.color) }}
									/>
								}
								key={o.id}
								on={on}
								onPick={() =>
									setValues(on ? values.filter((v) => !isOption(v, o)) : [...values, o.name])
								}
							>
								{o.name}
							</Choice>
						);
					})}
				</>
			);
		}
		if (shape === "ref")
			return (
				<PageChoices
					ctx={ctx}
					entries={entries}
					onChange={setValues}
					pagesOf={(i) => {
						const value = fieldOf(i, field.key, ix)?.value;
						return Array.isArray(value) ? value.map(String) : value ? [String(value)] : [];
					}}
					values={values}
				/>
			);
		if (shape === "date")
			return (
				<>
					{all}
					{DAYS.map(([token, name]) => (
						<Choice key={token} on={text === token} onPick={() => setValues([token])}>
							{t(`filter.date.${name}`)}
						</Choice>
					))}
					<MenuInput
						aria-label={t("filter.date.pick")}
						onChange={(e) => setValues(e.target.value ? [e.target.value] : [])}
						type="date"
						value={/^\d{4}-\d{2}-\d{2}$/.test(text) ? text : ""}
					/>
				</>
			);
		return (
			<>
				<MenuInput
					aria-label={t("filter.value")}
					autoFocus={!narrow}
					inputMode={shape === "number" ? "decimal" : undefined}
					onChange={(e) => setValues(e.target.value ? [e.target.value] : [])}
					placeholder={t("filter.value")}
					value={text}
				/>
				{all}
			</>
		);
	};
	return (
		<>
			<DropdownMenuItem
				aria-expanded={modes}
				aria-label={t("filter.compare")}
				className="gap-1 py-1 text-xs"
				onSelect={(e) => {
					e.preventDefault();
					setModes(!modes);
				}}
			>
				<span className="min-w-0 truncate text-muted-foreground">{field.label}</span>
				<span className="shrink-0 font-medium">{modeLabel(shape, mode, t)}</span>
				<ChevronDown className="shrink-0 text-muted-foreground" size={11} />
			</DropdownMenuItem>
			{modes
				? MODES[shape].map((m) => (
						<Choice key={m} on={m === mode} onPick={() => pickMode(m)}>
							{modeLabel(shape, m, t)}
						</Choice>
					))
				: choices()}
			{!modes && onMore && (
				<>
					<DropdownMenuSeparator />
					<DropdownMenuItem
						onSelect={(e) => {
							e.preventDefault();
							onMore();
						}}
					>
						<Plus className="text-muted-foreground" size={14} />
						{t("filter.more")}
					</DropdownMenuItem>
				</>
			)}
		</>
	);
}

/** The values of a condition that means "one of these" for something that is no field: places, tags. */
function readAny<V>(c: Cond, value: (c: Cond) => V | undefined): V[] | undefined {
	const values = ("or" in c ? c.or : [c]).map(value);
	return values.every((v) => v !== undefined) ? (values as V[]) : undefined;
}
const placeOf = (c: Cond) => ("under" in c ? { ref: c.under } : undefined);
const tagOf = (c: Cond) => ("tag" in c ? c.tag : undefined);

/** What a field's line says it is set to. */
function setTo(field: ViewField, part: Cond, ctx: Ctx): string {
	const { t } = ctx;
	if ("status" in part)
		return t(part.status === "new" ? "group.todo" : `query.status.${part.status}`);
	const shape = shapeOf(field);
	const read = readField(part)!;
	const cond = shape === "check" ? checkCond(read) : read;
	if (shape === "check" || cond.mode === "empty" || cond.mode === "filled")
		return modeLabel(shape, cond.mode, t);
	const values = cond.values.map((v) => valueText(v, shape, ctx)).join(", ");
	return cond.mode === ":" ? values : `${modeLabel(shape, cond.mode, t)} ${values}`;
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
	const entries = useQuery({ where: base }).items;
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
				value: part && setTo(f, part, ctx),
				body: (
					<FieldChoices
						ctx={ctx}
						entries={entries}
						field={f}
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
	const places = lines(
		"under",
		(c) => !!readAny(c, placeOf),
		(part, set) => {
			const values = part ? readAny(part, placeOf)! : [];
			return {
				icon: <FolderTree className="shrink-0 text-muted-foreground" size={14} />,
				label: t("filter.under"),
				value: part && values.map((v) => valueText(v, "ref", ctx)).join(", "),
				body: (
					<PageChoices
						ctx={ctx}
						entries={entries}
						onChange={(next) =>
							set(
								combine(
									next.flatMap((v) => (typeof v === "object" ? [{ under: v.ref }] : [])),
									(or) => ({ or }),
								),
							)
						}
						pagesOf={(i) => ix.ancestors(i.id)}
						values={values}
					/>
				),
			};
		},
	);
	const tags = lines(
		"tags",
		(c) => !!readAny(c, tagOf),
		(part, set) => {
			const values = part ? readAny(part, tagOf)! : [];
			const counts = counted(entries, (i) => i.tags);
			for (const tag of values) if (!counts.has(tag)) counts.set(tag, 0);
			return {
				icon: <FieldIcon kind="tags" />,
				label: t("item.tags"),
				value: part && values.map((tag) => `#${tag}`).join(", "),
				body: (
					<SearchChoices
						isOn={(o) => values.includes(o.key)}
						onClear={() => set(undefined)}
						onToggle={(o) =>
							set(
								combine(
									(values.includes(o.key)
										? values.filter((x) => x !== o.key)
										: [...values, o.key]
									).map((tag) => ({ tag })),
									(or) => ({ or }),
								),
							)
						}
						options={[...counts].map(([tag, count]) => ({ key: tag, label: `#${tag}`, count }))}
					/>
				),
			};
		},
	);
	const sections: Row[][] = [
		[title, ...own.filter((f) => f.kind !== "builtin-date")].flatMap(fieldLines),
		[...places, ...fields.filter((f) => f.kind === "item").flatMap(fieldLines), ...tags],
		own.filter((f) => f.kind === "builtin-date").flatMap(fieldLines),
	];
	// conditions no field stands for (an alternative, the inbox): to turn around or remove
	const others = parts.flatMap((c, n) => (used.has(n) ? [] : [{ c, n }]));
	const back = (
		<DropdownMenuItem
			className="gap-1 text-xs text-muted-foreground"
			onSelect={(e) => {
				e.preventDefault();
				setPage(null);
			}}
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
				<DropdownMenuItem
					key={r.id}
					onSelect={(e) => {
						e.preventDefault();
						setPage(r.id);
					}}
				>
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
					onSelect={(e) => {
						e.preventDefault();
						put(n)(undefined);
					}}
				>
					<span className="min-w-0 flex-1 truncate font-medium">{condLabel(c, ctx)}</span>
					<X className="shrink-0 text-muted-foreground" size={14} />
				</DropdownMenuItem>
			))}
			{parts.length > 0 && (
				<>
					<DropdownMenuSeparator />
					<DropdownMenuItem
						onSelect={(e) => {
							e.preventDefault();
							setMore(null);
							onChange(undefined);
						}}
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
