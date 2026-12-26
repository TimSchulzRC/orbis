// A property's page: its settings as rows, its options as cards, removing it at the end.

import {
	type ComputedDef,
	type Item,
	PROP_KINDS,
	type PropDef,
	type PropKind,
	removeProp,
	upsertProp,
} from "@orbis/core/model";
import {
	defaultStatusOptions,
	fromNumbers,
	isProgressProp,
	kindPatch,
	progressProp,
	statusProp,
} from "@orbis/core/traits";
import { followKindChange, followPropChange, setMirror } from "@orbis/core/typerefs";
import { useIndex, useRepo } from "../../hooks";
import { useT } from "../../i18n";
import {
	ActionRow,
	SegRow,
	SelectRow,
	SettingRow,
	SettingsGroup,
	SwitchRow,
} from "../../ui/SettingRows";
import { OptionGroups } from "./OptionGroups";
import { ManyRow, named, type PropPatch, TextArea, TextRow, typeChoices } from "./parts";
import { RelationGroup } from "./RelationGroup";

export function PropertyPage({ item, prop }: { item: Item; prop: PropDef }) {
	const repo = useRepo();
	const { t, lang } = useT();
	const ix = useIndex();
	const isStatus = prop.kind === "status";
	const hasOptions = isStatus || prop.kind === "select";
	const isRelation = prop.kind === "relation";
	const set = (patch: PropPatch) => repo.change(item.id, (d) => upsertProp(d, prop.id, patch));
	/** Stored values follow where they can (an option becomes its name as text and back). */
	const setKind = (patch: PropPatch) => {
		set(patch);
		const next = { ...prop, ...(patch as Partial<PropDef>) };
		followKindChange(repo.writer, ix, item.id, prop, next, lang);
	};
	/** `to`: the new name; null when the property goes. */
	const followName = (to: string | null) =>
		followPropChange(repo.writer, ix, { type: item.id, prop: prop.id, from: prop.name, to }, lang);
	const rename = (name: string) => {
		if (!name || name === prop.name) return;
		set({ name });
		followName(name);
	};
	const remove = () => {
		// the property that shows it from the other type goes with it
		if (isRelation) setMirror(repo.writer, ix, item.id, prop.id, null, lang);
		repo.change(item.id, (d) => removeProp(d, prop.id));
		followName(null);
	};
	return (
		<div className="space-y-7">
			<SettingsGroup title={t("type.prop")}>
				<TextRow key={prop.name} onSave={rename} title={t("props.name")} value={prop.name} />
				<SelectRow
					hint={t("type.kindHint")}
					onChange={(kind) => setKind(kindPatch(prop, kind as PropKind, defaultStatusOptions(t)))}
					// a type has one status: the kind is offered only to it or while there is none
					options={PROP_KINDS.filter(
						(k) => k !== "status" || isStatus || !statusProp(item.schema),
					).map((k) => ({ value: k, label: t(`kind.prop.${k}`) }))}
					title={t("props.kind")}
					value={prop.kind}
				/>
				<SettingRow hint={t("type.propDescriptionHint")} title={t("type.propDescription")}>
					<TextArea
						aria-label={t("type.propDescription")}
						defaultValue={prop.description ?? ""}
						onBlur={(e) => set({ description: e.target.value || null })}
						rows={2}
					/>
				</SettingRow>
				{prop.kind === "select" && (
					<ManyRow
						many={prop.multiple}
						onChange={(many) =>
							setKind(many ? { multiple: true, default: null } : { multiple: null })
						}
						title={t("type.values")}
					/>
				)}
				{prop.kind === "person" && (
					<ManyRow
						many={prop.multiple}
						onChange={(many) => setKind({ multiple: many || null })}
						title={t("type.values")}
					/>
				)}
				{hasOptions && !prop.multiple && (
					<SelectRow
						hint={
							isStatus || prop.default
								? t(isStatus ? "type.defaultStatusHint" : "type.defaultHint")
								: undefined
						}
						onChange={(id) => set({ default: id || null })}
						options={[
							...(isStatus ? [] : [{ value: "", label: t("type.defaultNone") }]),
							...named(prop.options ?? []),
						]}
						title={t("type.default")}
						value={prop.default ?? ""}
					/>
				)}
				{(isRelation || prop.kind === "text") && (
					<SwitchRow
						checked={!!prop.blocks}
						hint={t(isRelation ? "type.blocksRelationHint" : "type.blocksTextHint")}
						onChange={(on) => set({ blocks: on || null })}
						title={t("type.blocks")}
					/>
				)}
				{prop.kind === "date" && (
					<SwitchRow
						checked={!!prop.range}
						onChange={(on) => set({ range: on || null })}
						title={t("type.range")}
					/>
				)}
				{prop.kind === "computed" && (
					<ComputedRows item={item} onChange={(computed) => set({ computed })} prop={prop} />
				)}
			</SettingsGroup>
			{isRelation && <RelationGroup item={item} prop={prop} set={set} />}
			{hasOptions && <OptionGroups prop={prop} schema={item.schema!} set={set} />}
			<SettingsGroup title={t("type.removeSection")}>
				<ActionRow
					action={t("type.removeProp")}
					danger
					hint={t("type.removeHint")}
					onClick={remove}
					title={t("type.removeProp")}
				/>
			</SettingsGroup>
		</div>
	);
}

/**
 * A count of the entries below, or a progress: of those entries, or from two numbers of the entry
 * itself (pages read of pages).
 */
function ComputedRows({
	item,
	prop,
	onChange,
}: {
	item: Item;
	prop: PropDef;
	onChange: (computed: ComputedDef) => void;
}) {
	const { t } = useT();
	const ix = useIndex();
	const { computed } = prop;
	const { properties } = item.schema!;
	const fn = computed?.fn ?? "progress";
	const isProgress = isProgressProp(prop);
	const isMain = progressProp(item.schema)?.id === prop.id;
	const byNumbers = fromNumbers(computed);
	const numbers = named(properties.filter((p) => p.kind === "number"));
	return (
		<>
			<SegRow
				hint={isProgress ? t(isMain ? "type.progressMain" : "type.progressMore") : undefined}
				onChange={(next) =>
					onChange(next === "count" ? { fn: next, of: computed?.of } : { ...computed, fn: next })
				}
				options={[
					{ value: "progress", label: t("type.fnProgress") },
					{ value: "count", label: t("type.fnCount") },
				]}
				title={t("type.computed")}
				value={fn}
			/>
			{isProgress && (
				<SegRow
					hint={t("type.progressFromHint")}
					onChange={(from) =>
						onChange({ fn: "progress", ...(from === "numbers" && { value: "", total: "" }) })
					}
					options={[
						{ value: "below", label: t("type.fromBelow") },
						{ value: "numbers", label: t("type.fromNumbers") },
					]}
					title={t("type.progressFrom")}
					value={byNumbers ? "numbers" : "below"}
				/>
			)}
			{byNumbers ? (
				(["value", "total"] as const).map((end) => (
					<SelectRow
						hint={numbers.length ? undefined : t("type.noNumbers")}
						key={end}
						onChange={(id) => onChange({ ...computed!, [end]: id })}
						options={[{ value: "", label: t("type.pickNumber") }, ...numbers]}
						title={t(end === "value" ? "type.progressValue" : "type.progressTotal")}
						value={computed?.[end] ?? ""}
					/>
				))
			) : (
				<SelectRow
					onChange={(type) => onChange({ fn, of: type || undefined })}
					options={[{ value: "", label: t("type.anyType") }, ...typeChoices(ix)]}
					title={t("type.ofType")}
					value={computed?.of ?? ""}
				/>
			)}
		</>
	);
}
