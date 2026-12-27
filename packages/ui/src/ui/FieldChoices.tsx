// What a field can be filtered by, as choices in a menu: beside a line of a view's filter menu, and
// below a pill of the query editor.

import { type Item, titleKey } from "@orbis/core/model";
import { ME } from "@orbis/core/people";
import { type Cond, type FieldValue, fieldOf, type Ref } from "@orbis/core/query";
import { Check, ChevronDown, Plus } from "lucide-react";
import { type ReactNode, useState } from "react";
import {
	DropdownMenuCheckboxItem,
	DropdownMenuItem,
	DropdownMenuSeparator,
	keepOpen,
} from "../components/ui/dropdown-menu";
import { Input } from "../components/ui/input";
import { useNarrow, useRepo } from "../hooks";
import { titleOf, useT } from "../i18n";
import { cn } from "../lib/utils";
import {
	type Ctx,
	checkCond,
	DAYS,
	type FieldCond,
	isSet,
	MODES,
	type Mode,
	modeLabel,
	readField,
	STATUS_FILTERS,
	shapeOf,
	writeField,
} from "./conditions";
import { ItemIcon, pal } from "./item-look";
import { PersonName } from "./People";
import { findEntries } from "./queries";
import type { ViewField } from "./view-fields";

/** Pages or tags offered at once; the search finds the rest. */
const MAX_CHOICES = 50;

export type SetCond = (c: Cond | undefined) => void;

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
			onSelect={keepOpen()}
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
function MenuInput({
	onEnter,
	...props
}: React.ComponentProps<typeof Input> & { onEnter?: () => void }) {
	return (
		<div className="p-1">
			<Input
				{...props}
				className="w-full"
				onKeyDown={(e) => {
					if (e.key === "Escape") return;
					e.stopPropagation();
					if (e.key === "Enter") onEnter?.();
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

/** How often each value occurs in the entries, the most frequent first. */
function counted(entries: Item[], values: (i: Item) => string[]): Map<string, number> {
	const counts = new Map<string, number>();
	for (const i of entries)
		for (const v of new Set(values(i))) counts.set(v, (counts.get(v) ?? 0) + 1);
	return new Map([...counts].sort((a, b) => b[1] - a[1]));
}

/** "All", then the values the entries have, the chosen ones too, with a search. */
function SearchChoices({
	counts,
	chosen,
	unset,
	show,
	others,
	onChange,
	onClear,
}: {
	counts: Map<string, number>;
	chosen: string[];
	unset: boolean;
	show: (value: string) => { label: string; icon?: ReactNode };
	/** What else there is, offered after the values of the entries once there is a search. */
	others?: (search: string) => string[];
	onChange: (chosen: string[]) => void;
	onClear: () => void;
}) {
	const { t } = useT();
	const narrow = useNarrow();
	const [search, setSearch] = useState("");
	const listed = [...counts.keys(), ...chosen].filter((v) =>
		titleKey(show(v).label).includes(titleKey(search)),
	);
	const found = [...new Set([...listed, ...((search && others?.(search)) || [])])];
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
				<Choice on={unset} onPick={onClear} quiet>
					{t("filter.all")}
				</Choice>
			)}
			{found.slice(0, MAX_CHOICES).map((v) => {
				const on = chosen.includes(v);
				const { label, icon } = show(v);
				return (
					<Choice
						count={counts.get(v)}
						icon={icon}
						key={v}
						on={on}
						onPick={() => onChange(on ? chosen.filter((x) => x !== v) : [...chosen, v])}
						quiet
					>
						{label}
					</Choice>
				);
			})}
			{search && !found.length && (
				<p className="px-2.5 py-1.5 text-sm text-muted-foreground">{t("picker.none")}</p>
			)}
		</>
	);
}

export function TagChoices({
	base,
	tags,
	onChange,
	ctx: { ix },
}: {
	base: Cond | undefined;
	tags: string[];
	onChange: (tags: string[]) => void;
	ctx: Ctx;
}) {
	return (
		<SearchChoices
			chosen={tags}
			counts={counted(findEntries({ where: base }, ix).items, (i) => i.tags)}
			onChange={onChange}
			onClear={() => onChange([])}
			show={(tag) => ({ label: `#${tag}` })}
			unset={!tags.length}
		/>
	);
}

/** Pages: those the entries name in this field, and by search any other. */
export function PageChoices<V extends FieldValue>({
	base,
	pagesOf,
	values,
	onChange,
	ctx: { ix, t },
}: {
	base: Cond | undefined;
	pagesOf: (i: Item) => string[];
	values: V[];
	onChange: (values: (V | { ref: Ref })[]) => void;
	ctx: Ctx;
}) {
	const repo = useRepo();
	const counts = counted(findEntries({ where: base }, ix).items, (i) =>
		pagesOf(i).filter((id) => ix.get(id)),
	);
	// a value typed in the text form is a title
	const idsOf = (v: FieldValue) => {
		if (typeof v === "object") return "ref" in v && "id" in v.ref ? [v.ref.id] : [];
		return [...counts.keys()].filter((id) => titleKey(ix.get(id)!.title) === titleKey(v));
	};
	const chosen = values.flatMap(idsOf);
	return (
		<SearchChoices
			chosen={chosen}
			counts={counts}
			// what is not one of these pages ("this page") stays as it is
			onChange={(ids) => {
				const kept = values.filter((v) => idsOf(v).every((id) => ids.includes(id)));
				const have = kept.flatMap(idsOf);
				const added = ids.filter((id) => !have.includes(id));
				onChange([...kept, ...added.map((id) => ({ ref: { id } }))]);
			}}
			onClear={() => onChange([])}
			others={(search) =>
				repo
					.search(search, MAX_CHOICES)
					.filter((i) => i.kind === "note")
					.map((i) => i.id)
			}
			show={(id) => {
				const item = ix.get(id);
				return item
					? { label: titleOf(item, t), icon: <ItemIcon item={item} size={14} /> }
					: { label: "?" };
			}}
			unset={!values.length}
		/>
	);
}

/** The choices of one field: how it compares, and with what. Without a value it does not filter. */
export function FieldChoices({
	field,
	part,
	base,
	ctx,
	onChange,
	groups,
	onMore,
	onEnter,
}: {
	field: ViewField;
	part: Cond | undefined;
	/** What the list holds unfiltered: a relation offers the pages these entries name. */
	base: Cond | undefined;
	ctx: Ctx;
	onChange: SetCond;
	/** A status offers its groups too ("open"). */
	groups?: boolean;
	/** One more condition on this field ("from … until …"). */
	onMore?: () => void;
	/** Enter after typing a value. */
	onEnter?: () => void;
}) {
	const { t, ix } = ctx;
	const narrow = useNarrow();
	const shape = shapeOf(field);
	const read = part && readField(part);
	const set = read && isSet(read) ? read : undefined;
	const cond = set && shape === "check" ? checkCond(set) : set;
	const group = part && "status" in part ? part.status : undefined;
	// chosen before there is a value to compare with
	const [nextMode, setNextMode] = useState<Mode>(read?.mode ?? MODES[shape][0]!);
	const [modes, setModes] = useState(false);
	const mode = cond?.mode ?? nextMode;
	const values = cond?.values ?? [];
	const write = (patch: Partial<FieldCond>) =>
		onChange(writeField({ prop: read?.prop ?? field.key, mode, values, ...patch }));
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
		<Choice on={!cond && !group} onPick={clear}>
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
			return (
				<>
					{all}
					{groups && field.kind === "status" && (
						<>
							{STATUS_FILTERS.map((s) => (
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
		if (shape === "person") {
			const who = (id: string, name: ReactNode) => {
				const isWho = (v: FieldValue) => typeof v === "object" && "person" in v && v.person === id;
				const on = values.some(isWho);
				return (
					<Choice
						key={id}
						on={on}
						onPick={() =>
							setValues(on ? values.filter((v) => !isWho(v)) : [...values, { person: id }])
						}
					>
						{name}
					</Choice>
				);
			};
			return (
				<>
					{all}
					{who(ME, t("person.me"))}
					<DropdownMenuSeparator />
					{[...ix.members(), ...ix.former()].map((p) =>
						who(p.id, <PersonName person={p} size={16} />),
					)}
				</>
			);
		}
		if (shape === "ref")
			return (
				<PageChoices<FieldValue>
					base={base}
					ctx={ctx}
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
					onEnter={onEnter}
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
				onSelect={keepOpen(() => setModes(!modes))}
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
					<DropdownMenuItem onSelect={keepOpen(() => onMore())}>
						<Plus className="text-muted-foreground" size={14} />
						{t("filter.more")}
					</DropdownMenuItem>
				</>
			)}
		</>
	);
}
