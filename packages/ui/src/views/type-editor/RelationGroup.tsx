// What a relation points to, and how it shows from there.

import type { Item, PropDef } from "@orbis/core/model";
import { parseQuery, printQuery } from "@orbis/core/query-text";
import { mirrorsOf, setMirror } from "@orbis/core/typerefs";
import { useState } from "react";
import { Input } from "../../components/ui/input";
import { NativeSelect } from "../../components/ui/native-select";
import { useIndex, useRepo } from "../../hooks";
import { useT } from "../../i18n";
import { findEntries } from "../../ui/queries";
import { SelectRow, SettingRow, SettingsGroup, SwitchRow } from "../../ui/SettingRows";
import { NewTypeDialog } from "../Types";
import { ManyRow, type PropPatch, TextRow, typeChoices } from "./parts";

export function RelationGroup({
	item,
	prop,
	set,
}: {
	item: Item;
	prop: PropDef;
	set: (patch: PropPatch) => void;
}) {
	const repo = useRepo();
	const { t, lang } = useT();
	const ix = useIndex();
	const count = (
		<ManyRow
			many={prop.multiple}
			onChange={(many) => set({ multiple: many || null })}
			title={t("type.count")}
		/>
	);
	if (prop.mirror) {
		const source = ix.mirrored(prop);
		return (
			<SettingsGroup title={t("type.link")}>
				<SettingRow hint={t("type.mirrorHint")} title={t("type.mirrorOf")}>
					<span className="text-sm">
						{source ? `${ix.typeName(prop.mirror.type)} › ${source.name}` : t("type.mirrorGone")}
					</span>
				</SettingRow>
				{count}
			</SettingsGroup>
		);
	}

	const types = typeChoices(ix);
	// the other side: a property on another type that shows this one from there
	const mirror = mirrorsOf(ix, item.id, prop.id)[0];
	const setOtherSide = (type: string | null) =>
		setMirror(repo.writer, ix, item.id, prop.id, type, lang);
	const follow = (above: string | null) => {
		set(above ? { above, multiple: null } : { above: null });
		// the other side can only be the type it follows
		if (above && mirror && mirror.type !== above) setOtherSide(null);
	};
	return (
		<SettingsGroup title={t("type.link")}>
			<SelectRow
				hint={t("type.aboveHint")}
				onChange={(type) => follow(type || null)}
				options={[{ value: "", label: t("type.aboveNone") }, ...types]}
				title={t("type.above")}
				value={prop.above ?? ""}
			/>
			{!prop.above && (
				<>
					<SettingRow hint={t("type.targetHint")} title={t("type.target")}>
						<TargetField onChange={(target) => set({ target })} target={prop.target} />
					</SettingRow>
					{count}
				</>
			)}
			{!prop.symmetric && (
				<SelectRow
					hint={
						mirror
							? t("type.otherSideHint", {
									type: ix.typeName(mirror.type) ?? "",
									name: mirror.prop.name,
								})
							: t("type.oneWayHint")
					}
					onChange={(type) => setOtherSide(type || null)}
					options={[
						{ value: "", label: t("type.oneWay") },
						...types.filter((type) => !prop.above || type.value === prop.above),
					]}
					title={t("type.otherSide")}
					value={mirror?.type ?? ""}
				/>
			)}
			{!prop.above && !mirror && (
				<>
					<TextRow
						hint={t("type.inverseHint")}
						onSave={(name) => set({ inverseName: name || null })}
						placeholder={t("type.inverseOf", { name: prop.name })}
						title={t("type.inverse")}
						value={prop.inverseName ?? ""}
					/>
					<SwitchRow
						checked={!!prop.symmetric}
						hint={t("type.symmetricHint")}
						onChange={(on) => set({ symmetric: on || null })}
						title={t("type.symmetricTitle")}
					/>
				</>
			)}
		</SettingsGroup>
	);
}

/** A type, a tag or any query; stored as query text, e.g. "type:Person" or "#author". */
function TargetField({
	target,
	onChange,
}: {
	target?: string;
	onChange: (target: string | null) => void;
}) {
	const repo = useRepo();
	const { t, lang } = useT();
	const ix = useIndex();
	const query = target ? parseQuery(target, ix).def : undefined;
	const where = query?.where;
	const typeId = where && "type" in where ? where.type : undefined;
	const tag = where && "tag" in where ? where.tag : undefined;
	const [mode, setMode] = useState<"type" | "tag" | "query">(
		typeId || !target ? "type" : tag ? "tag" : "query",
	);
	const [creating, setCreating] = useState(false);
	const pick = (type: string) => {
		setMode("type");
		// the index as it is now: a type just made is in it
		onChange(type ? printQuery({ where: { type } }, lang, repo.index()) : null);
	};
	return (
		<div className="space-y-1.5">
			<div className="flex items-center gap-2">
				<NativeSelect
					aria-label={t("type.target")}
					className="w-full rounded-md border border-line bg-bg px-2 py-1 text-sm"
					full
					onChange={(e) => {
						const { value } = e.target;
						if (value === "new") setCreating(true);
						else if (value === "tag" || value === "query") setMode(value);
						else pick(value);
					}}
					value={mode === "type" ? (typeId ?? "") : mode}
				>
					<option value="">{t("type.targetAny")}</option>
					{ix.typesByName().map((x) => (
						<option key={x.id} value={x.id}>
							{x.schema.name}
						</option>
					))}
					<option value="tag">{t("type.targetTag")}</option>
					<option value="query">{t("type.targetQuery")}</option>
					<option value="new">{t("type.targetNew")}</option>
				</NativeSelect>
				{/* how many entries it can point to; without a target any note */}
				<span className="shrink-0 text-xs text-muted-foreground">
					{t("type.hits", {
						count: query
							? findEntries(query, ix).total
							: ix.live.filter((i) => i.kind === "note").length,
					})}
				</span>
			</div>
			{mode === "tag" && (
				<Input
					defaultValue={tag ?? ""}
					onBlur={(e) => {
						const name = e.target.value.trim();
						if (name) onChange(`#${name.replace(/^#/, "").toLowerCase()}`);
					}}
					placeholder="#autor"
					variant="sm"
				/>
			)}
			{mode === "query" && (
				<Input
					className="font-mono"
					defaultValue={target ?? ""}
					onBlur={(e) => onChange(e.target.value.trim() || null)}
					placeholder={t("type.targetPlaceholder")}
					variant="sm"
				/>
			)}
			{/* the target type does not exist yet: make it here, without leaving the editor */}
			{creating && (
				<NewTypeDialog
					onClose={() => setCreating(false)}
					onCreated={pick}
					title={t("type.targetNewTitle")}
				/>
			)}
		</div>
	);
}
