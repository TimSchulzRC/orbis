// What a status sets besides itself, at its option in "Edit type": a chip for each property, and a
// button whose menu adds one.

import type { OptionDef, PropDef, TypeSchema, Value } from "@orbis/core/model";
import { ME } from "@orbis/core/people";
import { isSettable, optionIds, setsOf, TODAY } from "@orbis/core/traits";
import { User, X, Zap } from "lucide-react";
import { type ReactNode, useState } from "react";
import { useIndex } from "../../hooks";
import { useT } from "../../i18n";
import { StatusPill } from "../../ui/item-look";
import { PersonName } from "../../ui/People";
import { Button, IconButton, MenuItem, Popover } from "../../ui/primitives";
import { FieldIcon } from "../../ui/view-fields";

interface Props {
	schema: TypeSchema;
	option: OptionDef;
	/** By property id; empty: it sets nothing besides. */
	onChange: (sets: Record<string, Value>) => void;
}

/** `option` with one property set to `value`, or with null no longer. */
function withSet({ option }: Props, prop: PropDef, value: Value | null) {
	const { [prop.id]: _was, ...sets } = option.sets ?? {};
	return value === null ? sets : { ...sets, [prop.id]: value };
}

const Head = ({ children }: { children: ReactNode }) => (
	<p className="max-w-64 px-2.5 pb-1 pt-1.5 text-xs text-muted-foreground">{children}</p>
);

/** Choose a property, then its value. */
export function AddSet(props: Props) {
	const { schema, option, onChange } = props;
	const { t } = useT();
	const ix = useIndex();
	const [prop, setProp] = useState<PropDef>();
	const taken = setsOf(schema, option, ix).map((s) => s.prop.id);
	const free = schema.properties.filter((p) => isSettable(p) && !taken.includes(p.id));
	return (
		<Popover
			align="right"
			onOpenChange={() => setProp(undefined)}
			trigger={(p) => (
				<IconButton
					{...p}
					icon={Zap}
					iconSize={13}
					label={t("type.sets.add", { name: option.name })}
					size="xs"
				/>
			)}
		>
			{(close) =>
				prop ? (
					<>
						<Head>{prop.name}</Head>
						<Values
							onPick={(v) => {
								if (!prop.multiple) close();
								onChange(withSet(props, prop, v));
							}}
							prop={prop}
							value={option.sets?.[prop.id]}
						/>
					</>
				) : (
					<>
						<Head>{t(free.length ? "type.sets.title" : "type.sets.none")}</Head>
						{free.map((p) => (
							<MenuItem icon={<FieldIcon kind={p.kind} />} key={p.id} onClick={() => setProp(p)}>
								{p.name}
							</MenuItem>
						))}
					</>
				)
			}
		</Popover>
	);
}

/** What the option sets so far; a click changes or removes it. */
export function SetChips(props: Props) {
	const { schema, option, onChange } = props;
	const { t } = useT();
	const sets = setsOf(schema, option, useIndex());
	if (!sets.length) return null;
	return (
		<div className="flex flex-wrap gap-1.5 pb-1.5 pl-[58px] pr-3">
			{sets.map(({ prop, value }) => (
				<Popover
					key={prop.id}
					trigger={(p) => (
						<Button
							{...p}
							className="tap-y inline-flex max-w-full items-center gap-1.5 rounded-full border border-line px-2 py-0.5 text-xs hover:bg-hover"
							variant="plain"
						>
							<Zap aria-hidden className="shrink-0 text-muted-foreground" size={11} />
							<span className="text-muted-foreground">{prop.name}</span>
							<SetValue prop={prop} value={value} />
						</Button>
					)}
				>
					{(close) => (
						<>
							<Head>{prop.name}</Head>
							<Values
								onPick={(v) => {
									if (!prop.multiple) close();
									onChange(withSet(props, prop, v));
								}}
								prop={prop}
								value={value}
							/>
							<div className="my-1 border-t border-line" />
							<MenuItem
								icon={<X size={13} />}
								onClick={() => {
									close();
									onChange(withSet(props, prop, null));
								}}
							>
								{t("type.sets.remove")}
							</MenuItem>
						</>
					)}
				</Popover>
			))}
		</div>
	);
}

/** The values to choose from; several are toggled one by one. */
function Values({
	prop,
	value,
	onPick,
}: {
	prop: PropDef;
	value?: Value;
	onPick: (value: Value | null) => void;
}) {
	const members = useIndex().members();
	const row = (v: Value, on: boolean, next: Value | null) => (
		<MenuItem active={on} key={String(v)} onClick={() => onPick(next)}>
			<SetValue prop={prop} value={v} />
		</MenuItem>
	);
	if (prop.kind === "date") return row(TODAY, value === TODAY, TODAY);
	if (prop.kind === "checkbox") return [true, false].map((v) => row(v, value === v, v));
	const isPerson = prop.kind === "person";
	const chosen = optionIds(value);
	const ids = isPerson ? [ME, ...members.map((p) => p.id)] : (prop.options ?? []).map((o) => o.id);
	return ids.map((id) => {
		const on = chosen.includes(id);
		if (!prop.multiple) return row(isPerson ? [id] : id, on, isPerson ? [id] : id);
		const next = on ? chosen.filter((x) => x !== id) : [...chosen, id];
		return row([id], on, next.length ? next : null);
	});
}

function SetValue({ prop, value }: { prop: PropDef; value: Value }) {
	const { t } = useT();
	const ix = useIndex();
	if (value === TODAY && prop.kind === "date") return <span>{t("type.sets.today")}</span>;
	if (prop.kind === "checkbox")
		return <span>{t(value ? "type.sets.checked" : "type.sets.unchecked")}</span>;
	return (
		<span className="inline-flex min-w-0 flex-wrap items-center gap-1.5">
			{optionIds(value).map((id) => {
				if (prop.kind !== "person") {
					const option = prop.options?.find((o) => o.id === id);
					return option && <StatusPill key={id} option={option} />;
				}
				if (id !== ME)
					return ix.peopleIn([id]).map((p) => <PersonName key={id} person={p} size={16} />);
				return (
					<span className="inline-flex items-center gap-1.5" key={id}>
						<User aria-hidden className="text-muted-foreground" size={14} /> {t("type.sets.who")}
					</span>
				);
			})}
		</span>
	);
}
