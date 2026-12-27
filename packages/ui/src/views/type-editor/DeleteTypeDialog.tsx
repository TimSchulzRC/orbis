import type { Item } from "@orbis/core/model";
import { type DeleteMode, deleteType, typeUsage } from "@orbis/core/typeops";
import { useState } from "react";
import { Input } from "../../components/ui/input";
import { NativeSelect } from "../../components/ui/native-select";
import { navigate, useIndex, useRepo } from "../../hooks";
import { useT } from "../../i18n";
import { Button, Dialog, Seg } from "../../ui/primitives";

/** Its entries get a tag, another type or none; `toTag`: a tag, nothing else to choose. */
export function DeleteTypeDialog({
	item,
	onClose,
	toTag,
}: {
	item: Item;
	onClose: () => void;
	toTag?: boolean;
}) {
	const repo = useRepo();
	const { t } = useT();
	const ix = useIndex();
	const { name } = item.schema!;
	const usage = typeUsage(ix, item.id);
	const usedIn = [
		["type.usedInQueries", usage.queries.map((q) => q.title)],
		["type.usedInRelations", usage.relations.map((r) => r.name)],
		["type.usedInProgress", usage.progress.map((p) => p.name)],
	] as const;
	const [mode, setMode] = useState<DeleteMode["mode"]>("tag");
	const [tag, setTag] = useState(name.toLowerCase().replace(/\s+/g, "-"));
	const others = [...ix.types.values()].filter((x) => x.id !== item.id);
	const [target, setTarget] = useState(others[0]?.id ?? "");
	/** How, and what the activity calls it. */
	const ways: Record<DeleteMode["mode"], [DeleteMode, string]> = {
		tag: [{ mode: "tag", tag }, t("op.typeToTag", { name, tag })],
		type: [{ mode: "type", target }, t("op.typeToType", { name, target: ix.typeName(target) })],
		remove: [{ mode: "remove" }, t("op.typeRemoved", { name })],
	};
	const run = () => {
		deleteType(repo.writer, ix, item.id, ...ways[mode], repo.origin);
		onClose();
		navigate("/");
	};
	return (
		<Dialog onClose={onClose} title={t(toTag ? "type.toTagTitle" : "type.deleteTitle", { name })}>
			<p className="text-sm">{t("type.affects", { count: usage.items.length })}</p>
			<ul className="mt-2 space-y-1 text-sm text-muted-foreground">
				{usedIn.map(
					([text, list]) =>
						list.length > 0 && <li key={text}>{t(text, { list: list.join(", ") })}</li>,
				)}
			</ul>
			{!toTag && (
				<div className="mt-4">
					<Seg
						label={t("type.deleteMode")}
						onChange={setMode}
						options={[
							{ value: "tag", label: t("type.modeTag") },
							{ value: "type", label: t("type.modeType") },
							{ value: "remove", label: t("type.modeRemove") },
						]}
						value={mode}
					/>
				</div>
			)}
			{mode === "tag" && (
				<label className="mt-3 flex items-center gap-2 text-sm">
					{t("type.tagName")}{" "}
					<Input onChange={(e) => setTag(e.target.value)} value={tag} variant="sm" />
				</label>
			)}
			{mode === "type" && (
				<NativeSelect
					className="mt-3 rounded-md border border-line bg-bg px-2 py-1 text-sm"
					onChange={(e) => setTarget(e.target.value)}
					value={target}
				>
					{others.map((x) => (
						<option key={x.id} value={x.id}>
							{x.schema.name}
						</option>
					))}
				</NativeSelect>
			)}
			<p className="mt-3 text-xs text-muted-foreground">{t("type.valuesKept")}</p>
			{mode !== "type" && usage.inboxAfterRemove > 0 && (
				<p className="mt-1 text-xs text-warn">
					{t("type.toInbox", { count: usage.inboxAfterRemove })}
				</p>
			)}
			<div className="mt-4 flex justify-end gap-2">
				<Button onClick={onClose} variant="outline">
					{t("cancel")}
				</Button>
				<Button
					disabled={(mode === "tag" && !tag.trim()) || (mode === "type" && !target)}
					onClick={run}
					variant="primary"
				>
					{toTag ? t("type.convert") : t("type.delete")}
				</Button>
			</div>
		</Dialog>
	);
}
