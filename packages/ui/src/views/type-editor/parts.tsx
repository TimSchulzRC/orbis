// Small parts the pages of "Edit type" share.

import type { Index } from "@orbis/core/graph";
import type { T } from "@orbis/core/i18n";
import type { Patch, PropDef } from "@orbis/core/model";
import { COLORS } from "@orbis/core/palette";
import type { ComponentProps } from "react";
import { Input } from "../../components/ui/input";
import { Textarea } from "../../components/ui/textarea";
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
	return (
		<SettingRow
			control={
				<Input
					aria-label={title}
					className="w-56 max-w-full rounded-md border border-line bg-bg px-2.5 py-1 text-sm"
					defaultValue={value}
					onBlur={(e) => onSave(e.target.value.trim())}
					placeholder={placeholder}
				/>
			}
			hint={hint}
			title={title}
		/>
	);
}

/** Several lines, over the row's whole width. */
export function TextArea({ className, ...props }: ComponentProps<typeof Textarea>) {
	return (
		<Textarea
			className={cn(
				"w-full resize-y rounded-lg border border-line bg-bg px-2.5 py-1.5 text-sm",
				className,
			)}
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
