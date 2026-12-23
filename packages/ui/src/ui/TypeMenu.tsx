// The one menu of a type (or "Files"): behind the "…" and the right click on its row in the
// sidebar, pinned or under "Types", and behind the "…" on its page.

import { SETTINGS_ID, setSchemaField, setSettings } from "@orbis/core/model";
import { FILES, treeModeOf } from "@orbis/core/placement";
import { EyeOff, Pencil, Pin, PinOff } from "lucide-react";
import type { ComponentProps } from "react";
import { useRepo, useSpaceId } from "../hooks";
import { useT } from "../i18n";
import { MenuItem, MoreMenu } from "./primitives";
import { editType } from "./type-edit";

/** `id`: a type's id or FILES. Takes MoreMenu's props; `menu` opens it on a right click too. */
export function TypeMenu({
	id,
	...rest
}: { id: string } & Omit<ComponentProps<typeof MoreMenu>, "children">) {
	const { t } = useT();
	const repo = useRepo();
	const space = useSpaceId();
	const ix = repo.index();
	const files = id === FILES;
	const pinned = !!(files ? ix.all.get(SETTINGS_ID)?.settings?.filesPinned : ix.get(id)?.pinned);
	const hidden = treeModeOf(id, ix) === "hide";
	const toggleHidden = () =>
		files
			? repo.change(SETTINGS_ID, (d) => setSettings(d, { filesTree: hidden ? null : "hide" }))
			: repo.change(id, (d) => setSchemaField(d, "tree", hidden ? "" : "hide"));
	return (
		<MoreMenu {...rest}>
			{(close) => (
				<>
					<MenuItem
						icon={pinned ? <PinOff size={14} /> : <Pin size={14} />}
						onClick={() => {
							close();
							repo.pin(id, !pinned);
						}}
					>
						{pinned ? t("item.unpin") : t("item.pin")}
					</MenuItem>
					{!files && (
						<MenuItem
							icon={<Pencil size={14} />}
							onClick={() => {
								close();
								editType(id, space);
							}}
						>
							{t("type.edit")}
						</MenuItem>
					)}
					<MenuItem
						active={hidden}
						icon={<EyeOff size={14} />}
						onClick={() => {
							close();
							toggleHidden();
						}}
					>
						{t("tree.hide")}
					</MenuItem>
				</>
			)}
		</MoreMenu>
	);
}
