// Settings as in the app's settings dialog: a group is a small heading over a card of rows, a
// row its title and hint on the left and its control on the right. "Edit type" uses them too.
import type { ReactNode } from "react";
import { NativeSelect } from "../components/ui/native-select";
import { Switch } from "../components/ui/switch";
import { cn } from "../lib/utils";
import { Button, Seg } from "./primitives";

export function SettingsGroup({
	title,
	hint,
	action,
	children,
}: {
	title: string;
	hint?: string;
	action?: ReactNode;
	children: ReactNode;
}) {
	return (
		<section>
			<div className="mb-2 flex min-h-7 items-end gap-2 px-1">
				<h3 className="flex-1 pb-0.5 text-xs font-medium text-muted-foreground">{title}</h3>
				{action}
			</div>
			<div className="divide-y divide-line overflow-hidden rounded-xl border border-line bg-surface">
				{children}
			</div>
			{hint && <p className="mt-2 px-1 text-xs text-muted-foreground">{hint}</p>}
		</section>
	);
}

/** In a group instead of its rows, when there are none. */
export function EmptyGroup({ children }: { children: string }) {
	return <p className="px-4 py-3 text-sm text-muted-foreground">{children}</p>;
}

interface Row {
	title: string;
	hint?: ReactNode;
	/** Below title and control, over the whole width. */
	children?: ReactNode;
}

export function SettingRow({ title, hint, control, children }: Row & { control?: ReactNode }) {
	return (
		<div className="space-y-3 px-4 py-3">
			<div className="flex flex-wrap items-center gap-x-4 gap-y-2">
				<div className="min-w-0 flex-1 basis-56">
					<p className="truncate text-sm font-medium">{title}</p>
					{hint && <p className="mt-0.5 text-xs text-muted-foreground">{hint}</p>}
				</div>
				{control && <div className="flex shrink-0 items-center gap-2">{control}</div>}
			</div>
			{children}
		</div>
	);
}

// The rows with one control: the row's title names it.

export function SwitchRow({
	checked,
	disabled,
	onChange,
	...row
}: Row & { checked: boolean; disabled?: boolean; onChange: (on: boolean) => void }) {
	return (
		<SettingRow
			{...row}
			control={
				<Switch
					aria-label={row.title}
					checked={checked}
					disabled={disabled}
					onCheckedChange={onChange}
				/>
			}
		/>
	);
}

export function SegRow<V extends string>({
	value,
	options,
	onChange,
	...row
}: Row & {
	value: V;
	options: { value: V; label: string }[];
	onChange: (value: V) => void;
}) {
	return (
		<SettingRow
			{...row}
			control={<Seg label={row.title} onChange={onChange} options={options} value={value} />}
		/>
	);
}

export function SelectRow({
	value,
	options,
	onChange,
	className,
	...row
}: Row & {
	value: string;
	options: { value: string; label: string }[];
	onChange: (value: string) => void;
	className?: string;
}) {
	return (
		<SettingRow
			{...row}
			control={
				<NativeSelect
					aria-label={row.title}
					className={cn("rounded-md border border-line bg-bg px-2 py-1 pr-8 text-sm", className)}
					onChange={(e) => onChange(e.target.value)}
					value={value}
				>
					{options.map((o) => (
						<option key={o.value} value={o.value}>
							{o.label}
						</option>
					))}
				</NativeSelect>
			}
		/>
	);
}

/** A row that does something: `action` on its button. */
export function ActionRow({
	action,
	onClick,
	danger,
	disabled,
	...row
}: Row & {
	action: ReactNode;
	onClick: () => void;
	danger?: boolean;
	disabled?: boolean;
}) {
	return (
		<SettingRow
			{...row}
			control={
				<Button
					disabled={disabled}
					onClick={onClick}
					variant={danger ? "danger-outline" : "outline"}
				>
					{action}
				</Button>
			}
		/>
	);
}
