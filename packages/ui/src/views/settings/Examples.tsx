// The examples a workspace came with: removed all at once, except those the user keeps.

import {
	type ExampleEntry,
	listExamples,
	removeExamples,
	restoreExamples,
} from "@orbis/core/examples";
import { useId, useState } from "react";
import { Checkbox } from "../../components/ui/checkbox";
import { useIndex, useRepo } from "../../hooks";
import { useT } from "../../i18n";
import { cn, toggled } from "../../lib/utils";
import { notify } from "../../ui/feedback";
import { ItemIcon, TypeGlyph } from "../../ui/item-look";
import { Button, Dialog } from "../../ui/primitives";
import { ActionRow, SettingsGroup } from "../../ui/SettingRows";

/** What the user counts as examples: the entries, not their types. */
const entries = (list: ExampleEntry[]) => list.filter((example) => !example.isType);

export function Examples() {
	const { t } = useT();
	const list = listExamples(useIndex());
	const [choosing, setChoosing] = useState(false);
	if (!list.length) return null;
	return (
		<SettingsGroup title={t("examples.title")}>
			<ActionRow
				action={t("examples.remove")}
				hint={t("examples.intro", { count: entries(list).length })}
				onClick={() => setChoosing(true)}
				title={t("examples.fromSetup")}
			/>
			{choosing && <RemoveExamplesDialog list={list} onClose={() => setChoosing(false)} />}
		</SettingsGroup>
	);
}

/** Examples someone changed or uses are not preselected. */
function RemoveExamplesDialog({ list, onClose }: { list: ExampleEntry[]; onClose: () => void }) {
	const { t } = useT();
	const listId = useId();
	const repo = useRepo();
	const ix = repo.index();
	const [chosen, setChosen] = useState<ReadonlySet<string>>(
		() =>
			new Set(
				list.filter((example) => !example.changed && !example.inUse).map((example) => example.id),
			),
	);
	const picked = entries(list).filter((example) => chosen.has(example.id)).length;
	const remove = () => {
		const ids = removeExamples(repo.writer, ix, [...chosen]);
		onClose();
		notify.undo(
			t("examples.removed", {
				count: ids.filter((id) => !list.find((example) => example.id === id)?.isType).length,
			}),
			() => restoreExamples(repo.writer, ids),
		);
	};
	return (
		<Dialog onClose={onClose} title={t("examples.dialogTitle")} wide>
			<p className="text-sm text-muted-foreground">{t("examples.preview")}</p>
			<ul className="mt-3 max-h-[50vh] overflow-y-auto rounded-lg border border-line p-1">
				{list.map((example) => {
					const item = ix.get(example.id);
					return (
						<li key={example.id}>
							<label
								className={cn(
									"tap-row flex items-center gap-2 rounded-md px-2 py-1 text-sm",
									example.inUse ? "text-muted-foreground" : "cursor-pointer hover:bg-hover",
								)}
								htmlFor={`${listId}-${example.id}`}
							>
								<Checkbox
									checked={chosen.has(example.id)}
									className="size-4 shrink-0"
									disabled={example.inUse}
									id={`${listId}-${example.id}`}
									onCheckedChange={() => setChosen((current) => toggled(current, example.id))}
								/>
								{example.isType ? (
									<TypeGlyph schema={item?.schema} size={14} />
								) : (
									item && <ItemIcon item={item} size={14} />
								)}
								<span className="min-w-0 truncate">{example.title || t("untitled")}</span>
								{example.isType && (
									<span className="text-xs text-muted-foreground">{t("examples.type")}</span>
								)}
								{example.inUse ? (
									<span className="ml-auto shrink-0 text-xs text-muted-foreground">
										{t("examples.inUse")}
									</span>
								) : (
									example.changed && (
										<span className="ml-auto shrink-0 rounded-full border border-line px-1.5 text-xs text-muted-foreground">
											{t("examples.changed")}
										</span>
									)
								)}
							</label>
						</li>
					);
				})}
			</ul>
			<div className="mt-4 flex flex-wrap justify-end gap-2">
				<Button onClick={onClose} variant="ghost">
					{t("cancel")}
				</Button>
				<Button disabled={!picked} onClick={remove} variant="danger">
					{t("examples.confirm", { count: picked })}
				</Button>
			</div>
		</Dialog>
	);
}
