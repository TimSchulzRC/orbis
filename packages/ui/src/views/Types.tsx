// "New type": a name, then the type's page with "Edit type" over it; or ready-made types.

import { PRESETS, type PresetKey, presetSpec, presetType } from "@orbis/core/presets";
import { useState } from "react";
import { addPresetTypes, createType, workspaceLang } from "../actions";
import { Input } from "../components/ui/input";
import { openItem, useRepo, useSpaceId } from "../hooks";
import { useT } from "../i18n";
import { PresetChoice } from "../ui/PresetChoice";
import { Button, Dialog } from "../ui/primitives";
import { SpaceScope } from "../ui/Spaces";
import { notify } from "../ui/toasts";
import { closeNewType, editType, useNewTypeOpen } from "../ui/type-edit";

/** The "New type" dialog, while it is open (openNewType). Lives once in the app. */
export function NewTypeHost() {
	const space = useNewTypeOpen();
	return space ? (
		<SpaceScope id={space}>
			<NewTypeDialog onClose={closeNewType} />
		</SpaceScope>
	) : null;
}

/**
 * One type by name, or ready-made ones: typing a name lets go of those chosen and the other way
 * round. With `onCreated` it is one type, handed over; without, its page opens (a type made by name
 * with "Edit type").
 */
export function NewTypeDialog({
	title,
	onClose,
	onCreated,
}: {
	title?: string;
	onClose: () => void;
	onCreated?: (id: string) => void;
}) {
	const { t } = useT();
	const repo = useRepo();
	const space = useSpaceId();
	const [name, setName] = useState("");
	const [chosen, setChosen] = useState<PresetKey[]>([]);
	const ix = repo.index();
	const lang = workspaceLang(ix);
	const create = (e: React.FormEvent) => {
		e.preventDefault();
		const trimmed = name.trim();
		if (!trimmed && !chosen.length) return;
		const ids = trimmed ? [createType(trimmed, repo)] : addPresetTypes(chosen, repo);
		onClose();
		const first = ids[0];
		if (!first) return;
		if (onCreated) onCreated(first);
		else if (trimmed) editType(first, space, true);
		else {
			openItem(first, { space });
			const added = chosen.map((key) => presetSpec(key, lang).plural);
			notify(t("preset.added", { names: added.join(", ") }));
		}
	};
	return (
		<Dialog onClose={onClose} title={title ?? t("types.new")}>
			<form onSubmit={create}>
				<Input
					autoFocus
					onChange={(e) => {
						setName(e.target.value);
						setChosen([]);
					}}
					placeholder={t("type.name")}
					value={name}
				/>
				<section aria-label={t("preset.fromTemplate")} className="mt-5">
					<h3 className="mb-3 text-sm font-medium">{t("preset.fromTemplate")}</h3>
					<PresetChoice
						lang={lang}
						onChange={(next) => {
							setChosen(onCreated ? next.slice(-1) : next);
							setName("");
						}}
						there={PRESETS.filter((key) => presetType(ix, key))}
						value={chosen}
					/>
				</section>
				<div className="mt-5 flex justify-end">
					<Button disabled={!name.trim() && !chosen.length} type="submit" variant="primary">
						{chosen.length ? t("preset.add", { count: chosen.length }) : t("types.create")}
					</Button>
				</div>
			</form>
		</Dialog>
	);
}
