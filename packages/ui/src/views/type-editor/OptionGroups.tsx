// The options of a select in one card; those of a status under its three groups, each a card with a
// sentence on what the group does, and each option with what it sets besides.

import {
	type OptionDef,
	type PropDef,
	STATUS_GROUPS,
	type StatusGroup,
	shortId,
	type TypeSchema,
} from "@orbis/core/model";
import { GripVertical, Plus, X } from "lucide-react";
import { Input } from "../../components/ui/input";
import { useT } from "../../i18n";
import { useReorder } from "../../lib/drag";
import { cn } from "../../lib/utils";
import { pal } from "../../ui/item-look";
import { Button, IconButton, Popover, Seg } from "../../ui/primitives";
import { EmptyGroup, SettingsGroup } from "../../ui/SettingRows";
import { ColorDots, type PropPatch } from "./parts";
import { AddSet, SetChips } from "./StatusSets";

const groupOf = (o: OptionDef) => o.group ?? "todo";

/** `list` with `o` after the last option of its group, so the order stays by group. */
function insert(list: OptionDef[], o: OptionDef) {
	const later = o.group
		? list.findIndex((x) => STATUS_GROUPS.indexOf(groupOf(x)) > STATUS_GROUPS.indexOf(groupOf(o)))
		: -1;
	const at = later < 0 ? list.length : later;
	return [...list.slice(0, at), o, ...list.slice(at)];
}

export function OptionGroups({
	prop,
	schema,
	set,
}: {
	prop: PropDef;
	schema: TypeSchema;
	set: (patch: PropPatch) => void;
}) {
	const { t } = useT();
	const isStatus = prop.kind === "status";
	const options = prop.options ?? [];
	const without = (id: string) => options.filter((o) => o.id !== id);
	const save = (next: OptionDef[]) => {
		const lostDefault = prop.default && !next.some((o) => o.id === prop.default);
		set({
			options: next,
			...(lostDefault && { default: isStatus ? next[0]?.id : null }),
		});
	};
	const change = (id: string, patch: Partial<OptionDef>) =>
		save(options.map((o) => (o.id === id ? { ...o, ...patch } : o)));
	const add = (group?: StatusGroup) =>
		save(insert(options, { id: shortId("o"), name: t("type.newOption"), group, color: "gray" }));
	// dropped on another option: takes its place, in its group
	const ids = options.map((o) => o.id);
	const order = useReorder(ids, (from, to) => {
		const a = ids.indexOf(from);
		const b = ids.indexOf(to);
		const moved = { ...options[a]!, ...(isStatus ? { group: options[b]!.group } : {}) };
		const rest = without(from);
		const at = rest.findIndex((o) => o.id === to) + (a < b ? 1 : 0);
		save([...rest.slice(0, at), moved, ...rest.slice(at)]);
	});
	const optionRow = (o: OptionDef) => {
		const sets = {
			schema,
			option: o,
			onChange: (x: NonNullable<OptionDef["sets"]>) =>
				change(o.id, { sets: Object.keys(x).length ? x : undefined }),
		};
		return (
			<div
				key={o.id}
				{...order.source(o.id)}
				{...order.target(o.id)}
				className={cn(order.landing(o.id) && "bg-hover", order.dragged === o.id && "opacity-50")}
			>
				<div className="flex items-center gap-2.5 px-2 py-1.5 pr-3">
					<GripVertical aria-hidden className="shrink-0 cursor-grab text-faint" size={14} />
					<OptionLook
						onColor={(color) => change(o.id, { color })}
						onGroup={isStatus ? (group) => save(insert(without(o.id), { ...o, group })) : undefined}
						option={o}
					/>
					<Input
						aria-label={t("type.optionName")}
						className="field min-w-0 flex-1 rounded-md bg-transparent px-1 py-0.5 text-sm hover:bg-hover"
						defaultValue={o.name}
						onBlur={(e) =>
							e.target.value.trim() &&
							e.target.value !== o.name &&
							change(o.id, { name: e.target.value.trim() })
						}
						variant="bare"
					/>
					{prop.default === o.id && (
						<span className="shrink-0 rounded-full border border-line px-1.5 text-xs text-muted-foreground">
							{t("type.default")}
						</span>
					)}
					{isStatus && <AddSet {...sets} />}
					{/* a status keeps at least one option */}
					{!(isStatus && options.length === 1) && (
						<IconButton
							className="text-muted-foreground"
							icon={X}
							iconSize={13}
							label={t("type.removeOption")}
							onClick={() => save(without(o.id))}
							size="xs"
						/>
					)}
				</div>
				{isStatus && <SetChips {...sets} />}
			</div>
		);
	};
	const card = (title: string, list: OptionDef[], group?: StatusGroup) => (
		<SettingsGroup
			action={
				<Button
					className="flex items-center gap-1 pb-0.5 text-xs text-muted-foreground hover:text-fg"
					onClick={() => add(group)}
					variant="plain"
				>
					<Plus size={12} /> {t("type.addOption")}
				</Button>
			}
			hint={group && t(`type.statusGroup.${group}`)}
			key={title}
			title={title}
		>
			{list.map(optionRow)}
			{!list.length && <EmptyGroup>{t("type.noOptions")}</EmptyGroup>}
		</SettingsGroup>
	);
	if (!isStatus) return card(t("type.options"), options);
	return STATUS_GROUPS.map((group) =>
		card(
			t(`group.${group}`),
			options.filter((o) => groupOf(o) === group),
			group,
		),
	);
}

/** An option's colour, and a status's group: the way there without dragging, also into an empty one. */
function OptionLook({
	option,
	onColor,
	onGroup,
}: {
	option: OptionDef;
	onColor: (color: string) => void;
	onGroup?: (group: StatusGroup) => void;
}) {
	const { t } = useT();
	return (
		<Popover
			trigger={(p) => (
				<Button
					variant="plain"
					{...p}
					aria-label={onGroup ? t("type.colorGroup") : t("type.color")}
					className="tap size-4 shrink-0 rounded-full"
					style={{ background: pal(option.color ?? "gray") }}
				/>
			)}
		>
			{(close) => (
				<div className="w-56 p-1">
					<ColorDots
						className="size-5"
						onPick={(color) => {
							onColor(color);
							close();
						}}
						value={option.color}
					/>
					{onGroup && (
						<div className="mt-2 border-t border-line pt-2">
							<p className="px-1 pb-1 text-xs text-muted-foreground">{t("type.group")}</p>
							<Seg
								label={t("type.group")}
								onChange={(group) => {
									onGroup(group);
									close();
								}}
								options={STATUS_GROUPS.map((g) => ({ value: g, label: t(`group.${g}`) }))}
								value={groupOf(option)}
							/>
						</div>
					)}
				</div>
			)}
		</Popover>
	);
}
