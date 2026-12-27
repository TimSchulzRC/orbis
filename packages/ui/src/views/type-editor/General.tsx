// The type itself, then the rare actions spelled out as rows.

import { type Item, setMeta, setSchemaField } from "@orbis/core/model";
import { followTypeRename } from "@orbis/core/typerefs";
import { useState } from "react";
import { useIndex, useRepo } from "../../hooks";
import { useT } from "../../i18n";
import { IconGrid } from "../../ui/IconGrid";
import { pal, TypeGlyph } from "../../ui/item-look";
import { Button, Popover } from "../../ui/primitives";
import { ActionRow, SettingRow, SettingsGroup } from "../../ui/SettingRows";
import { DeleteTypeDialog } from "./DeleteTypeDialog";
import { FromTagDialog } from "./FromTagDialog";
import { ColorDots, TextArea, TextRow } from "./parts";

export function General({ item }: { item: Item }) {
	const repo = useRepo();
	const { t } = useT();
	const ix = useIndex();
	const [dialog, setDialog] = useState<"delete" | "toTag" | "fromTag">();
	const close = () => setDialog(undefined);
	const schema = item.schema!;
	const plural = ix.typePlural(item.id);
	const set = (field: "plural" | "description", value: string) =>
		repo.change(item.id, (d) => setSchemaField(d, field, value));
	const rename = (name: string) => {
		if (!name || name === schema.name) return;
		repo.change(item.id, (d) => {
			setSchemaField(d, "name", name);
			setMeta(d, { title: name });
		});
		followTypeRename(repo.writer, ix, schema.name, name);
	};
	return (
		<div className="space-y-7">
			<SettingsGroup title={t("type.section")}>
				<TextRow
					hint={t("type.nameHint")}
					key={`name ${schema.name}`}
					onSave={rename}
					title={t("type.name")}
					value={schema.name}
				/>
				<TextRow
					hint={t("type.pluralHint")}
					key={`plural ${schema.plural ?? ""}`}
					onSave={(value) => value !== plural && set("plural", value)}
					title={t("type.plural")}
					value={plural}
				/>
				<SettingRow control={<LookPicker item={item} />} title={t("type.icon")} />
				<SettingRow hint={t("type.descriptionHint")} title={t("type.descriptionTitle")}>
					<TextArea
						aria-label={t("type.descriptionTitle")}
						defaultValue={schema.description}
						onBlur={(e) =>
							e.target.value !== schema.description && set("description", e.target.value)
						}
						rows={3}
					/>
				</SettingRow>
			</SettingsGroup>
			<SettingsGroup title={t("type.manage")}>
				<ActionRow
					action={t("type.fromTagAction")}
					hint={t("type.fromTagHint")}
					onClick={() => setDialog("fromTag")}
					title={t("type.fromTagTitle")}
				/>
				<ActionRow
					action={t("type.toTagAction")}
					hint={t("type.toTagHint")}
					onClick={() => setDialog("toTag")}
					title={t("type.modeTag")}
				/>
				<ActionRow
					action={t("type.deleteAction")}
					danger
					hint={t("type.deleteHint")}
					onClick={() => setDialog("delete")}
					title={t("type.delete")}
				/>
			</SettingsGroup>
			{dialog === "delete" && <DeleteTypeDialog item={item} onClose={close} />}
			{dialog === "toTag" && <DeleteTypeDialog item={item} onClose={close} toTag />}
			{dialog === "fromTag" && <FromTagDialog item={item} onClose={close} />}
		</div>
	);
}

function LookPicker({ item }: { item: Item }) {
	const repo = useRepo();
	const { t } = useT();
	const schema = item.schema!;
	const set = (field: "icon" | "color", value: string) =>
		repo.change(item.id, (d) => setSchemaField(d, field, value));
	return (
		<Popover
			align="right"
			trigger={(p) => (
				<Button variant="outline" {...p} aria-label={t("type.icon")} className="gap-2">
					<TypeGlyph schema={schema} size={16} /> {t("type.lookChange")}
				</Button>
			)}
		>
			{(close) => (
				<div className="w-72 p-1">
					<IconGrid
						color={pal(schema.color)}
						onPick={(icon) => {
							set("icon", icon);
							close();
						}}
						value={schema.icon}
					/>
					<div className="mt-2 border-t border-line pt-2">
						<ColorDots
							className="size-6"
							onPick={(color) => set("color", color)}
							value={schema.color}
						/>
					</div>
				</div>
			)}
		</Popover>
	);
}
