// The field for a property's value, by its kind.

import { fmtDate } from "@orbis/core/i18n";
import { numberText, parseNumber } from "@orbis/core/input";
import {
	formatRange,
	type Item,
	type OptionDef,
	type PropDef,
	parseRange,
	STATUS_GROUPS,
	type Value,
} from "@orbis/core/model";
import { defaultOption, isStatusProp, optionIds, statusOf } from "@orbis/core/traits";
import { ExternalLink, Plus, X } from "lucide-react";
import { useState } from "react";
import { Checkbox } from "../components/ui/checkbox";
import { NativeSelect } from "../components/ui/native-select";
import { useIndex } from "../hooks";
import { useT } from "../i18n";
import { cn } from "../lib/utils";
import { repo } from "../repo";
import { DateField, InlineText } from "./fields";
import { dueToneOf, EmptyDash, StatusPill } from "./item-look";
import { PersonField } from "./People";
import { Button, EmptyValueButton, MenuItem, Popover } from "./primitives";
import { RelationField } from "./RelationField";
import { setStatus } from "./Row";

/** Longer text values get a multi-line field. */
const MULTILINE_FROM = 60;

export function PropertyField({ item, prop }: { item: Item; prop: PropDef }) {
	const { t } = useT();
	const ix = useIndex();
	const value = item.props[prop.id];
	const text = String(value ?? "");
	const setValue = (x: Value | null) => repo.setProp(item.id, prop.id, x);
	const textField = (className: string, multiline = false) => (
		<InlineText
			className={className}
			label={prop.name}
			multiline={multiline}
			onCommit={(x) => setValue(x.trim() || null)}
			placeholder={t("props.empty")}
			value={text}
		/>
	);
	switch (prop.kind) {
		case "text":
			return textField("text-sm leading-relaxed", text.length > MULTILINE_FROM);
		case "url":
			return (
				<span className="flex w-full items-center gap-1">
					{textField("text-sm")}
					{/^https?:\/\//.test(text) && (
						<a
							aria-label={t("props.openLink")}
							className="text-muted-foreground hover:text-fg"
							href={text}
							rel="noopener"
							target="_blank"
						>
							<ExternalLink size={13} />
						</a>
					)}
				</span>
			);
		case "number":
			return <NumberField className="text-sm" item={item} prop={prop} />;
		case "date": {
			const Field = prop.range ? RangeField : DateField;
			return (
				<Field
					label={prop.name}
					onChange={(x) => setValue(x || null)}
					tone={dueToneOf(item, prop, ix.schemaOf(item))}
					value={typeof value === "string" ? value : ""}
				/>
			);
		}
		case "checkbox":
			return (
				<Checkbox
					aria-label={prop.name}
					checked={value === true}
					className="size-4"
					onCheckedChange={(checked) => setValue(checked === true ? true : null)}
				/>
			);
		case "status":
		case "select": {
			if (prop.multiple) return <MultiField item={item} prop={prop} />;
			if (isStatusProp(ix.schemaOf(item), prop))
				return <OptionSelect className="inline-flex" item={item} prop={prop} />;
			// the same menu as its badge at the top
			const opt = prop.options?.find((o) => o.id === value);
			const label = t("props.set", { name: prop.name });
			return (
				<SelectMenu
					item={item}
					prop={prop}
					trigger={(p) =>
						opt ? (
							<Button variant="plain" {...p} aria-label={label} className="tap-y inline-flex">
								<StatusPill option={opt} />
							</Button>
						) : (
							<EmptyValueButton {...p} aria-label={label} />
						)
					}
				/>
			);
		}
		case "person":
			return <PersonField item={item} prop={prop} />;
		case "relation":
			return <RelationField item={item} prop={prop} />;
		// a count: a progress has its bar on the page and in the table
		case "computed":
			return (
				<span className="tabular-nums text-muted-foreground">
					{ix.countDescendants(item.id, prop.computed?.of)}
				</span>
			);
	}
}

export function NumberField({
	item,
	prop,
	className,
}: {
	item: Item;
	prop: PropDef;
	className: string;
}) {
	const { t, lang } = useT();
	const value = item.props[prop.id];
	return (
		<InlineText
			className={cn("tabular-nums", className)}
			label={prop.name}
			onCommit={(x) => repo.setProp(item.id, prop.id, parseNumber(lang, x) ?? null)}
			placeholder={t("props.empty")}
			value={typeof value === "number" ? numberText(lang, value) : ""}
		/>
	);
}

function MultiField({ item, prop }: { item: Item; prop: PropDef }) {
	const { t } = useT();
	const ids = optionIds(item.props[prop.id]);
	const set = (x: string[]) => repo.setProp(item.id, prop.id, x.length ? x : null);
	return (
		<>
			{ids.map((id) => {
				const option = prop.options?.find((x) => x.id === id);
				return (
					<span className="inline-flex items-center gap-0.5" key={id}>
						{option ? <StatusPill option={option} small /> : id}
						<Button
							aria-label={t("props.removeValue")}
							className="text-muted-foreground hover:text-fg"
							onClick={() => set(ids.filter((x) => x !== id))}
							variant="plain"
						>
							<X size={11} />
						</Button>
					</span>
				);
			})}
			<Popover
				trigger={(p) => (
					<Button
						variant="plain"
						{...p}
						aria-label={t("props.set", { name: prop.name })}
						className={
							ids.length
								? "tap rounded-md px-1 text-xs text-muted-foreground hover:bg-hover"
								: "tap-y -ml-1 rounded px-1 text-faint hover:bg-hover hover:text-muted-foreground"
						}
					>
						{ids.length ? <Plus size={12} /> : t("props.empty")}
					</Button>
				)}
			>
				{(close) =>
					prop.options
						?.filter((o) => !ids.includes(o.id))
						.map((o) => (
							<MenuItem
								key={o.id}
								onClick={() => {
									close();
									set([...ids, o.id]);
								}}
							>
								{o.name}
							</MenuItem>
						))
				}
			</Popover>
		</>
	);
}

/** An invisible native select lies over the chip, so a click picks right there. */
export function OptionSelect({
	item,
	prop,
	className,
}: {
	item: Item;
	prop: PropDef;
	className?: string;
}) {
	const { t } = useT();
	const schema = useIndex().schemaOf(item);
	const isStatus = isStatusProp(schema, prop);
	// the status shows its default when no value is stored yet
	const value = isStatus ? statusOf(item, schema)?.option.id : item.props[prop.id];
	const choices = prop.options ?? [];
	const opt = choices.find((o) => o.id === value);
	const choice = (o: OptionDef) => (
		<option key={o.id} value={o.id}>
			{o.name}
		</option>
	);
	return (
		// no label needed: the select lies over the whole chip and has its own aria-label
		<span className={cn("tap-row relative cursor-pointer items-center", className)}>
			{opt ? (
				<StatusPill group={isStatus ? (opt.group ?? "todo") : undefined} option={opt} />
			) : (
				<span className="text-muted-foreground">{t("props.empty")}</span>
			)}
			<NativeSelect
				aria-label={prop.name}
				onChange={(e) =>
					isStatus && e.target.value
						? void setStatus(item, e.target.value)
						: repo.setProp(item.id, prop.id, e.target.value || null)
				}
				overlay
				value={String(value ?? "")}
			>
				{/* a select with a default is never empty */}
				{(!defaultOption(prop) || !opt) && <option value="">–</option>}
				{isStatus
					? STATUS_GROUPS.map((g) => (
							<optgroup key={g} label={t(`group.${g}`)}>
								{choices.filter((o) => (o.group ?? "todo") === g).map(choice)}
							</optgroup>
						))
					: choices.map(choice)}
			</NativeSelect>
		</span>
	);
}

/** A single select's options as a menu, with "Remove value" when it may be empty. */
export function SelectMenu({
	item,
	prop,
	trigger,
}: {
	item: Item;
	prop: PropDef;
	trigger: React.ComponentProps<typeof Popover>["trigger"];
}) {
	const { t } = useT();
	const value = item.props[prop.id];
	return (
		<Popover trigger={trigger}>
			{(close) => (
				<>
					<p className="px-2.5 pb-1 pt-1.5 text-xs text-muted-foreground">{prop.name}</p>
					{prop.options?.map((o) => (
						<MenuItem
							active={o.id === value}
							key={o.id}
							onClick={() => {
								close();
								repo.setProp(item.id, prop.id, o.id);
							}}
						>
							<StatusPill option={o} />
						</MenuItem>
					))}
					{/* a select with a default is never empty */}
					{prop.options?.some((o) => o.id === value) && !defaultOption(prop) && (
						<>
							<div className="my-1 border-t border-line" />
							<MenuItem
								icon={<X size={13} />}
								onClick={() => {
									close();
									repo.setProp(item.id, prop.id, null);
								}}
							>
								{t("props.removeValue")}
							</MenuItem>
						</>
					)}
				</>
			)}
		</Popover>
	);
}

export function RangeEditor({
	value,
	onChange,
	autoFocus,
	className,
}: {
	value: string;
	onChange: (v: string) => void;
	autoFocus: boolean;
	className?: string;
}) {
	const { t } = useT();
	const { start, end } = parseRange(value);
	// an empty end shows the date format, not a "–" beside the range's own dash
	const empty = t("date.placeholder");
	return (
		<span className={cn("flex flex-wrap items-center gap-1", className)}>
			<DateField
				autoFocus={autoFocus}
				label={t("props.start")}
				onChange={(x) => onChange(formatRange(x, end))}
				placeholder={empty}
				value={start || undefined}
			/>
			<EmptyDash />
			<DateField
				label={t("props.end")}
				onChange={(x) => onChange(formatRange(start, x))}
				placeholder={empty}
				value={end || undefined}
			/>
		</span>
	);
}

/** A date range in words; a click opens its two date fields. */
function RangeField({
	value,
	label,
	onChange,
	tone,
}: {
	value: string;
	label: string;
	tone?: string;
	onChange: (v: string) => void;
}) {
	const { t, lang } = useT();
	const [open, setOpen] = useState(false);
	if (open)
		return (
			// biome-ignore lint/a11y/noStaticElementInteractions: only notices the focus leaving its two date fields, which take the keys
			<span
				className="contents"
				// left without a date: back to the "–" instead of two empty fields. The fields' text, not
				// `value`: a date typed just now is committed in this same blur
				onBlur={(e) => {
					const box = e.currentTarget;
					const typed = [...box.querySelectorAll("input")].some((x) => x.value);
					if (!typed && !box.contains(e.relatedTarget)) setOpen(false);
				}}
			>
				<RangeEditor autoFocus onChange={onChange} value={value} />
			</span>
		);
	const button = { "aria-label": t("props.set", { name: label }), onClick: () => setOpen(true) };
	if (!value) return <EmptyValueButton {...button} type="button" />;
	const { start, end } = parseRange(value);
	const long = (d: string) =>
		d ? fmtDate(lang, d, { day: "numeric", month: "long", year: "numeric" }) : "…";
	return (
		<Button
			{...button}
			className={cn("tap-y -ml-1 rounded px-1 text-left tabular-nums hover:bg-hover", tone)}
			type="button"
			variant="plain"
		>
			{long(start)} – {long(end)}
		</Button>
	);
}
