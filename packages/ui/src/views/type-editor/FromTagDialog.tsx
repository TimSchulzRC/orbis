import type { Item } from "@orbis/core/model";
import { previewTagToType, tagToType } from "@orbis/core/typeops";
import { useState } from "react";
import { Checkbox } from "../../components/ui/checkbox";
import { Input } from "../../components/ui/input";
import { useIndex, useRepo } from "../../hooks";
import { useT } from "../../i18n";
import { ItemIcon } from "../../ui/item-look";
import { Button, Dialog, Seg } from "../../ui/primitives";

/** Every entry with a tag becomes one of this type. */
export function FromTagDialog({ item, onClose }: { item: Item; onClose: () => void }) {
	const repo = useRepo();
	const { t } = useT();
	const ix = useIndex();
	const schema = item.schema!;
	const [tag, setTag] = useState(schema.name.toLowerCase());
	const [replace, setReplace] = useState(false);
	const [removeTag, setRemoveTag] = useState(false);
	const preview = previewTagToType(ix, tag, item.id);
	const count = preview.untyped.length + (replace ? preview.typedOther.length : 0);
	const entry = (id: string) => (
		<li className="flex items-center gap-1" key={id}>
			<ItemIcon item={ix.get(id)!} size={11} /> {ix.get(id)!.title}
		</li>
	);
	return (
		<Dialog onClose={onClose} title={t("type.fromTagTitle")}>
			<label className="flex items-center gap-2 text-sm">
				# <Input onChange={(e) => setTag(e.target.value)} value={tag} variant="sm" />
			</label>
			<p className="mt-3 text-sm">
				{t("type.fromTagCount", {
					count: preview.untyped.length,
					name: schema.name,
					tag: tag.trim().replace(/^#/, ""),
				})}
			</p>
			{preview.untyped.length > 0 && (
				<details className="mt-1 text-sm">
					<summary className="tap-y cursor-pointer text-xs text-muted-foreground hover:text-fg">
						{t("type.fromTagShow")}
					</summary>
					<ul className="mt-1 max-h-40 space-y-0.5 overflow-y-auto text-xs text-muted-foreground">
						{preview.untyped.slice(0, 50).map(entry)}
						{preview.untyped.length > 50 && <li>…</li>}
					</ul>
				</details>
			)}
			{preview.typedOther.length > 0 && (
				<div className="mt-2 rounded-lg bg-surface-2 p-2.5 text-sm">
					<p>{t("type.fromTagConflict", { count: preview.typedOther.length })}</p>
					<ul className="mt-1 max-h-28 overflow-y-auto text-xs text-muted-foreground">
						{preview.typedOther.slice(0, 20).map(entry)}
					</ul>
					<Seg
						label={t("type.conflict")}
						onChange={(v) => setReplace(v === "replace")}
						options={[
							{ value: "skip", label: t("type.skip") },
							{ value: "replace", label: t("type.replaceType") },
						]}
						value={replace ? "replace" : "skip"}
					/>
				</div>
			)}
			<label className="mt-3 flex items-center gap-2 text-sm">
				<Checkbox
					checked={removeTag}
					onCheckedChange={(checked) => setRemoveTag(checked === true)}
				/>{" "}
				{t("type.removeTagAfter", { tag })}
			</label>
			<div className="mt-4 flex justify-end gap-2">
				<Button onClick={onClose} variant="outline">
					{t("cancel")}
				</Button>
				<Button
					disabled={!count && !(removeTag && preview.already.length)}
					onClick={() => {
						tagToType(
							repo.writer,
							ix,
							tag,
							item.id,
							{ replaceTypes: replace, removeTag },
							t("op.tagToType", { tag, name: schema.name }),
							repo.origin,
						);
						onClose();
					}}
					variant="primary"
				>
					{t("type.convertCount", { count })}
				</Button>
			</div>
		</Dialog>
	);
}
