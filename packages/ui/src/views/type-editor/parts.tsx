// Small parts the pages of "Edit type" share.

import type { Index } from "@orbis/core/graph";
import type { T } from "@orbis/core/i18n";
import { type Patch, type PropDef, touch } from "@orbis/core/model";
import { COLORS } from "@orbis/core/palette";
import { type ComponentProps, useLayoutEffect, useRef } from "react";
import { Input } from "../../components/ui/input";
import { Textarea } from "../../components/ui/textarea";
import { useRepo } from "../../hooks";
import { useT } from "../../i18n";
import { cn } from "../../lib/utils";
import { pal } from "../../ui/item-look";
import { Button } from "../../ui/primitives";
import { SegRow, SettingRow } from "../../ui/SettingRows";

export type PropPatch = Patch<Omit<PropDef, "id">>;

/** A select with several values says so. */
export const kindLabel = (p: PropDef, t: T) =>
	t(p.kind === "select" && p.multiple ? "kind.prop.multiselect" : `kind.prop.${p.kind}`);

/** The choices of a select, each by its name. */
export const named = (list: { id: string; name: string }[]) =>
	list.map(({ id, name }) => ({ value: id, label: name }));
export const typeChoices = (ix: Index) =>
	named([...ix.types.values()].map(({ id, schema }) => ({ id, name: schema.name })));

/**
 * For a field saved when it is left: shows `value`, also when it changes elsewhere (a plural follows
 * the name). Neither as a new field nor as its default value: saving happens while the focus moves,
 * and the dialog takes the focus when a node is removed meanwhile (the old field, a textarea's text).
 */
function useShown<E extends HTMLInputElement | HTMLTextAreaElement>(value: string) {
	const field = useRef<E>(null);
	const shown = useRef(value);
	useLayoutEffect(() => {
		const el = field.current!;
		// what is being typed there stays
		if (el !== document.activeElement || el.value === shown.current) el.value = value;
		shown.current = value;
	}, [value]);
	return field;
}

/** Every edit of a type counts as a change of it: only an untouched example goes with the examples. */
export function useTypeChange(id: string) {
	const repo = useRepo();
	return (edit: Parameters<typeof repo.change>[1]) =>
		repo.change(id, (d) => {
			edit(d);
			touch(d);
		});
}

/** A line of text, saved when the field is left. */
export function TextRow({
	title,
	hint,
	value,
	placeholder,
	onSave,
}: {
	title: string;
	hint?: string;
	value: string;
	placeholder?: string;
	onSave: (value: string) => void;
}) {
	const field = useShown<HTMLInputElement>(value);
	return (
		<SettingRow
			control={
				<Input
					aria-label={title}
					className="w-56 max-w-full rounded-md border border-line bg-bg px-2.5 py-1 text-sm"
					onBlur={(e) => onSave(e.target.value.trim())}
					placeholder={placeholder}
					ref={field}
				/>
			}
			hint={hint}
			title={title}
		/>
	);
}

/** Several lines, over the row's whole width. */
export function TextArea({
	className,
	value,
	...props
}: ComponentProps<typeof Textarea> & { value: string }) {
	const field = useShown<HTMLTextAreaElement>(value);
	return (
		<Textarea
			className={cn(
				"w-full resize-y rounded-lg border border-line bg-bg px-2.5 py-1.5 text-sm",
				className,
			)}
			ref={field}
			{...props}
		/>
	);
}

/** One or several values. */
export function ManyRow({
	title,
	many,
	onChange,
}: {
	title: string;
	many?: boolean;
	onChange: (many: boolean) => void;
}) {
	const { t } = useT();
	return (
		<SegRow
			onChange={(v) => onChange(v === "many")}
			options={[
				{ value: "one", label: t("type.one") },
				{ value: "many", label: t("type.many") },
			]}
			title={title}
			value={many ? "many" : "one"}
		/>
	);
}

/** `className`: the size of a dot. */
export function ColorDots({
	value,
	onPick,
	className,
}: {
	value?: string;
	onPick: (color: string) => void;
	className: string;
}) {
	return (
		<div className="flex flex-wrap gap-1.5">
			{COLORS.map((c) => (
				<Button
					aria-label={c}
					className={cn(
						"rounded-full border-2",
						className,
						value === c ? "border-fg" : "border-transparent",
					)}
					key={c}
					onClick={() => onPick(c)}
					style={{ background: pal(c) }}
					variant="plain"
				/>
			))}
		</div>
	);
}
