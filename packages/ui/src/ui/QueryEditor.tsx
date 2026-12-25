// One query, two ways in: a pill per condition, and the same query as text (folded by default).
// A condition on a property reads "Status: Open, Paused" and opens its own small editor: how it
// compares and with what. The text form parses every language and is shown in the UI language.
// Storage is JSON.

import { titleKey } from "@orbis/core/model";
import { type Cond, type QueryDef, type StatusKey, typesIn } from "@orbis/core/query";
import { parseQuery, printQuery } from "@orbis/core/query-text";
import { ChevronDown, ChevronLeft, HelpCircle, Plus, X } from "lucide-react";
import { useEffect, useState } from "react";
import {
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuItem,
	DropdownMenuSeparator,
	DropdownMenuTrigger,
} from "../components/ui/dropdown-menu";
import { Input } from "../components/ui/input";
import { useIndex } from "../hooks";
import { useT } from "../i18n";
import { cn } from "../lib/utils";
import {
	type Ctx,
	combine,
	condLabel,
	condText,
	fieldFor,
	MODES,
	readField,
	shapeOf,
	writeField,
} from "./conditions";
import { FieldChoices } from "./FieldChoices";
import { TypeGlyph } from "./item-look";
import { ItemPicker } from "./Picker";
import { Button, MenuItem, Popover } from "./primitives";
import { FieldIcon, useViewFields, type ViewField } from "./view-fields";

type Step = "root" | "type" | "status" | "tag";

const PILL =
	"inline-flex h-7 max-w-80 items-center gap-1.5 whitespace-nowrap rounded-full border border-line bg-surface px-2.5 text-[13px] text-muted-foreground hover:bg-hover aria-expanded:border-focus";

/** The first step of a new filter: a field of the view, or one of the conditions every list knows. */
function CondPicker({
	pick,
	onUnder,
	context,
	fields,
}: {
	pick: (c: Cond) => void;
	onUnder: () => void;
	context?: boolean;
	fields: ViewField[];
}) {
	const ix = useIndex();
	const { t } = useT();
	const [step, setStep] = useState<Step>("root");
	const [search, setSearch] = useState("");
	const [tag, setTag] = useState("");
	const types = ix.typesByName();
	const back = (
		<Button
			className="mb-1 flex items-center gap-1 px-2 py-1 text-xs text-muted-foreground hover:text-fg"
			onClick={() => setStep("root")}
			variant="plain"
		>
			<ChevronLeft size={12} /> {t("query.back")}
		</Button>
	);
	if (step === "type")
		return (
			<>
				{back}
				{types.map((x) => (
					<MenuItem
						icon={<TypeGlyph schema={x.schema} size={14} />}
						key={x.id}
						onClick={() => pick({ type: x.id })}
					>
						{x.schema.name}
					</MenuItem>
				))}
			</>
		);
	if (step === "status")
		return (
			<>
				{back}
				{(["open", "active", "done"] as const).map((s) => (
					<MenuItem key={s} onClick={() => pick({ status: s })}>
						{t(`query.status.${s}`)}
					</MenuItem>
				))}
			</>
		);
	if (step === "tag")
		return (
			<div className="p-1">
				{back}
				<Input
					autoFocus
					className="w-48"
					onChange={(e) => setTag(e.target.value.replace(/^#/, ""))}
					onKeyDown={(e) => {
						if (e.key !== "Enter" || !tag.trim()) return;
						pick({ tag: tag.trim().toLowerCase() });
						setTag("");
					}}
					placeholder={t("query.tagName")}
					value={tag}
					variant="sm"
				/>
			</div>
		);
	const has = (label: string) => label.toLowerCase().includes(search.trim().toLowerCase());
	const due: ViewField = { key: "due", label: t("field.due"), kind: "builtin-date" };
	const title: ViewField = { key: "title", label: t("field.title"), kind: "text" };
	const named = (f: ViewField) => fields.some((x) => titleKey(x.label) === titleKey(f.label));
	// tags have their own condition below; a field's first comparison is the start
	const offered = [
		...fields.filter((f) => f.kind !== "tags"),
		...[title, due].filter((f) => !named(f)),
	].filter((f) => has(f.label));
	const others: { label: string; run: () => void }[] = [
		...(types.length ? [{ label: t("query.cond.type"), run: () => setStep("type") }] : []),
		...(context
			? [{ label: t("query.cond.underThis"), run: () => pick({ under: { this: true } }) }]
			: []),
		{ label: t("query.cond.under"), run: onUnder },
		{ label: t("query.cond.status"), run: () => setStep("status") },
		{ label: t("query.cond.tag"), run: () => setStep("tag") },
		{ label: t("query.cond.inbox"), run: () => pick({ inbox: true }) },
		{ label: t("query.cond.file"), run: () => pick({ file: true }) },
	].filter((o) => has(o.label));
	return (
		<div className="w-60">
			<Input
				aria-label={t("filter.search")}
				autoFocus
				className="mb-1 w-full"
				onChange={(e) => setSearch(e.target.value)}
				placeholder={t("filter.search")}
				value={search}
				variant="sm"
			/>
			{offered.map((f) => (
				<MenuItem
					icon={<FieldIcon kind={f.kind} />}
					key={f.key}
					onClick={() => {
						const shape = shapeOf(f);
						pick(
							writeField({
								prop: f.key,
								mode: MODES[shape][0]!,
								values: shape === "check" ? ["true"] : [],
							}),
						);
					}}
				>
					{f.label}
				</MenuItem>
			))}
			{offered.length > 0 && others.length > 0 && <div className="my-1 border-t border-line" />}
			{others.map((o) => (
				<MenuItem key={o.label} onClick={o.run}>
					{o.label}
				</MenuItem>
			))}
		</div>
	);
}

/** A condition on one field: the pill says it in words, its menu changes comparison and value. */
function FieldPill({
	part,
	ctx,
	base,
	off,
	startOpen,
	onChange,
	onRemove,
	onToggle,
}: {
	part: Cond;
	ctx: Ctx;
	base?: Cond;
	off?: boolean;
	startOpen?: boolean;
	onChange?: (c: Cond) => void;
	onRemove: () => void;
	onToggle: () => void;
}) {
	const { t } = ctx;
	const [open, setOpen] = useState(!!startOpen);
	const { prop, mode } = readField(part)!;
	const field = fieldFor(prop, ctx);
	const text = condText(field, part, ctx);
	return (
		<DropdownMenu modal={false} onOpenChange={setOpen} open={open}>
			<DropdownMenuTrigger asChild>
				<Button
					className={cn(PILL, off && "line-through opacity-50")}
					title={off ? t("query.offHint") : undefined}
					variant="plain"
				>
					<FieldIcon kind={field.kind} size={13} />
					<span className="truncate">
						{field.label}
						{text && (mode === ":" && shapeOf(field) !== "check" ? ": " : " ")}
						<span className="font-medium text-fg">{text}</span>
					</span>
					<ChevronDown className="shrink-0" size={12} />
				</Button>
			</DropdownMenuTrigger>
			<DropdownMenuContent align="start" className="w-60">
				{onChange && (
					<>
						<FieldChoices
							base={base}
							ctx={ctx}
							field={field}
							// without a value the pill stays, and filters nothing
							onChange={(c) => onChange(c ?? { prop, op: ":" })}
							onEnter={() => setOpen(false)}
							part={part}
						/>
						<DropdownMenuSeparator />
					</>
				)}
				<DropdownMenuItem onSelect={onToggle}>
					{off ? t("query.on") : t("query.off")}
				</DropdownMenuItem>
				<DropdownMenuItem className="text-danger" onSelect={onRemove}>
					{t("view.removeFilter")}
				</DropdownMenuItem>
			</DropdownMenuContent>
		</DropdownMenu>
	);
}

/** Any other condition: its menu switches it off, turns it around, adds an alternative, removes it. */
function Chip({
	cond,
	ctx,
	off,
	onToggle,
	onNegate,
	onOr,
	onRemove,
	onUnder,
	onStatus,
	context,
}: {
	cond: Cond;
	ctx: Ctx;
	off?: boolean;
	onToggle?: () => void;
	onNegate?: () => void;
	onOr?: (c: Cond) => void;
	onRemove: () => void;
	onUnder: (then: (c: Cond) => void) => void;
	onStatus?: (s: StatusKey) => void;
	context?: boolean;
}) {
	const { t } = ctx;
	const [mode, setMode] = useState<"menu" | "or">("menu");
	return (
		<Popover
			onOpenChange={(o) => o && setMode("menu")}
			trigger={(p) => (
				<Button
					variant="plain"
					{...p}
					className={cn(PILL, "text-fg", off && "line-through opacity-50")}
					title={off ? t("query.offHint") : undefined}
				>
					<span className="truncate">{condLabel(cond, ctx)}</span>
					<ChevronDown className="shrink-0 text-muted-foreground" size={12} />
				</Button>
			)}
		>
			{(close) =>
				mode === "or" ? (
					<CondPicker
						context={context}
						fields={ctx.fields}
						onUnder={() => {
							close();
							onUnder(onOr!);
						}}
						pick={(c) => {
							onOr!(c);
							close();
						}}
					/>
				) : (
					<>
						{!off &&
							onStatus &&
							"status" in cond &&
							(["open", "active", "done"] as const).map((s) => (
								<MenuItem
									active={cond.status === s}
									key={s}
									onClick={() => {
										onStatus(s);
										close();
									}}
								>
									{t(`query.status.${s}`)}
								</MenuItem>
							))}
						{!off && onStatus && "status" in cond && <div className="my-1 border-t border-line" />}
						{onToggle && (
							<MenuItem
								onClick={() => {
									onToggle();
									close();
								}}
							>
								{off ? t("query.on") : t("query.off")}
							</MenuItem>
						)}
						{!off && onNegate && (
							<MenuItem
								onClick={() => {
									onNegate();
									close();
								}}
							>
								{"not" in cond ? t("query.unnegate") : t("query.negate")}
							</MenuItem>
						)}
						{!off && onOr && <MenuItem onClick={() => setMode("or")}>{t("query.or")}</MenuItem>}
						<MenuItem
							danger
							icon={<X size={13} />}
							onClick={() => {
								onRemove();
								close();
							}}
						>
							{t("query.removeCond")}
						</MenuItem>
					</>
				)
			}
		</Popover>
	);
}

/** `fields`: what the list can be filtered by (default: what the query's own types have). */
export function QueryEditor({
	def,
	onChange,
	autoFocus,
	context,
	fields,
}: {
	def: QueryDef;
	onChange: (d: QueryDef) => void;
	autoFocus?: boolean;
	context?: boolean;
	fields?: ViewField[];
}) {
	const ix = useIndex();
	const { t, lang } = useT();
	const own = useViewFields(def.where);
	const ctx: Ctx = { ix, t, lang, fields: fields ?? own };
	const printed = printQuery(def, lang, ix);
	const [text, setText] = useState(printed);
	const [errors, setErrors] = useState<string[]>([]);
	const [focused, setFocused] = useState(false);
	const [asText, setAsText] = useState(false);
	const [picking, setPicking] = useState<((c: Cond) => void) | null>(null);
	// the pill added last opens at once: a new filter still wants its value
	const [fresh, setFresh] = useState<number | null>(null);
	// switched off: kept here while the editor is open (dimmed, a click switches it back on), not saved
	const [off, setOff] = useState<{ cond: Cond; at: number }[]>([]);
	useEffect(() => {
		if (!focused) setText(printed);
	}, [printed, focused]);
	const commit = (src = text) => {
		const parsed = parseQuery(src, ix);
		setErrors(parsed.errors);
		setOff([]);
		onChange(parsed.def);
	};
	const parts: Cond[] = def.where ? ("and" in def.where ? def.where.and : [def.where]) : [];
	const setParts = (next: Cond[]) => onChange({ ...def, where: combine(next, (and) => ({ and })) });
	const add = (c: Cond) => {
		setFresh(parts.length);
		setParts([...parts, c]);
	};
	const replace = (n: number, c: Cond | null) =>
		setParts(c ? parts.map((x, i) => (i === n ? c : x)) : parts.filter((_, i) => i !== n));
	const negate = (c: Cond): Cond => ("not" in c ? c.not : { not: c });
	const switchOff = (n: number) => {
		setOff([...off, { cond: parts[n]!, at: n }]);
		replace(n, null);
	};
	const switchOn = (k: number) => {
		const entry = off[k]!;
		setOff(off.filter((_, i) => i !== k));
		const next = [...parts];
		next.splice(Math.min(entry.at, next.length), 0, entry.cond);
		setParts(next);
	};
	const under = (then: (c: Cond) => void) => setPicking(() => then);
	const base = combine(
		typesIn(def.where).map((type) => ({ type })),
		(or) => ({ or }),
	);
	const chip = (c: Cond, n: number) => {
		if (readField(c))
			return (
				<FieldPill
					base={base}
					ctx={ctx}
					key={n}
					onChange={(x) => replace(n, x)}
					onRemove={() => replace(n, null)}
					onToggle={() => switchOff(n)}
					part={c}
					startOpen={fresh === n}
				/>
			);
		// an "or" shows its alternatives one by one, each with its own menu
		if ("or" in c)
			return (
				<span
					className="inline-flex flex-wrap items-center gap-1 rounded-full border border-dashed border-line p-0.5"
					key={n}
				>
					{c.or.map((alt, k) => (
						// biome-ignore lint/suspicious/noArrayIndexKey: conditions have no id; a chip is its place in the query
						<span className="inline-flex items-center gap-1" key={k}>
							{k > 0 && <span className="text-xs text-muted-foreground">{t("query.orWord")}</span>}
							<Chip
								cond={alt}
								context={context}
								ctx={ctx}
								onNegate={() => replace(n, { or: c.or.map((x, i) => (i === k ? negate(x) : x)) })}
								onOr={(x) => replace(n, { or: [...c.or, x] })}
								onRemove={() => {
									const rest = c.or.filter((_, i) => i !== k);
									replace(n, combine(rest, (or) => ({ or })) ?? null);
								}}
								onUnder={under}
							/>
						</span>
					))}
				</span>
			);
		return (
			<Chip
				cond={c}
				context={context}
				ctx={ctx}
				key={n}
				onNegate={() => replace(n, negate(c))}
				onOr={(x) => replace(n, { or: [c, x] })}
				onRemove={() => replace(n, null)}
				onStatus={(status) => replace(n, { status })}
				onToggle={() => switchOff(n)}
				onUnder={under}
			/>
		);
	};
	return (
		<div className="rounded-xl border border-line bg-surface p-2.5">
			<div className="flex flex-wrap items-center gap-1.5 text-xs">
				{parts.map((p, n) => (
					// biome-ignore lint/suspicious/noArrayIndexKey: conditions have no id; a chip is its place in the query
					<span className="inline-flex items-center gap-1.5" key={n}>
						{n > 0 && <span className="text-muted-foreground">{t("query.and")}</span>}
						{chip(p, n)}
					</span>
				))}
				{off.map((o, k) => {
					const back = {
						ctx,
						off: true,
						onRemove: () => setOff(off.filter((_, i) => i !== k)),
						onToggle: () => switchOn(k),
					};
					return readField(o.cond) ? (
						<FieldPill
							{...back}
							// biome-ignore lint/suspicious/noArrayIndexKey: switched-off conditions have no id; a chip is its place in the list
							key={`off${k}`}
							part={o.cond}
						/>
					) : (
						// biome-ignore lint/suspicious/noArrayIndexKey: switched-off conditions have no id; a chip is its place in the list
						<Chip {...back} cond={o.cond} key={`off${k}`} onUnder={under} />
					);
				})}
				<Popover
					trigger={(p) => (
						<Button
							variant="plain"
							{...p}
							autoFocus={autoFocus && !parts.length}
							className="inline-flex h-7 items-center gap-1 rounded-full px-2 text-[13px] text-muted-foreground hover:bg-hover hover:text-fg"
						>
							<Plus size={13} /> {t("query.addCond")}
						</Button>
					)}
				>
					{(close) => (
						<CondPicker
							context={context}
							fields={ctx.fields}
							onUnder={() => {
								close();
								under(add);
							}}
							pick={(c) => {
								add(c);
								close();
							}}
						/>
					)}
				</Popover>
				<Button
					className="ml-auto text-muted-foreground hover:text-fg"
					onClick={() => setAsText(!asText)}
					variant="plain"
				>
					{asText ? t("query.hideText") : t("query.asText")}
				</Button>
			</div>
			{asText && (
				<div className="mt-2 flex items-center gap-1.5">
					<Input
						aria-label={t("query.label")}
						autoFocus
						className={cn(
							"field min-w-0 flex-1 bg-transparent font-mono text-sm placeholder:text-muted-foreground",
							errors.length > 0 && "text-warn",
						)}
						onBlur={() => {
							setFocused(false);
							if (text !== printed) commit();
						}}
						onChange={(e) => setText(e.target.value)}
						onFocus={() => setFocused(true)}
						onKeyDown={(e) => {
							if (e.key === "Enter") {
								e.preventDefault();
								commit();
							}
							if (e.key === "Escape") setText(printed);
						}}
						placeholder={t("query.placeholder")}
						spellCheck={false}
						value={text}
						variant="bare"
					/>
					<span
						aria-label={t("query.help")}
						className="cursor-help text-muted-foreground"
						role="img"
						title={t("query.help")}
					>
						<HelpCircle size={14} />
					</span>
				</div>
			)}
			{errors.length > 0 && (
				<p className="mt-1 text-xs text-warn">{t("query.errors", { list: errors.join(", ") })}</p>
			)}
			{picking && (
				<ItemPicker
					filter={(x) => x.kind === "note"}
					onClose={() => setPicking(null)}
					onPick={(id) => {
						picking({ under: { id } });
						setPicking(null);
					}}
					title={t("query.cond.under")}
				/>
			)}
		</div>
	);
}
