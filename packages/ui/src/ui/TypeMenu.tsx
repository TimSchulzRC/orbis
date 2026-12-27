// The one menu of a type (or "Notes", "Files"): behind the "…" and the right click on its row in the
// sidebar, the right click on its tile there, and behind the "…" on its page.

import { SETTINGS_ID, setSchemaField, setSettings } from "@orbis/core/model";
import { isFixedRow, isTypePinned, treeModeOf } from "@orbis/core/placement";
import { EyeOff, Pencil, Pin, PinOff } from "lucide-react";
import type { ComponentProps } from "react";
import { useRepo, useSpaceId } from "../hooks";
import { useT } from "../i18n";
import { MenuItem, MoreMenu } from "./primitives";
import { editType } from "./type-edit";

/** Pins or unpins a type, NOTES or FILES: a tile at the top of the sidebar. */
export function pinType(repo: ReturnType<typeof useRepo>, id: string, on: boolean) {
	if (isFixedRow(id))
		repo.change(SETTINGS_ID, (d) => setSettings(d, { [`${id}Pinned`]: on ? true : null }));
	else repo.pin(id, on);
}

/** `id`: a type's id, NOTES or FILES. Takes MoreMenu's props; `menu` opens it on a right click too. */
export function TypeMenu({
	id,
	...rest
}: { id: string } & Omit<ComponentProps<typeof MoreMenu>, "children">) {
	return <MoreMenu {...rest}>{(close) => <Items close={close} id={id} />}</MoreMenu>;
}

function Items({ id, close }: { id: string; close: () => void }) {
	const { t } = useT();
	const repo = useRepo();
	const space = useSpaceId();
	const ix = repo.index();
	const pinned = isTypePinned(id, ix);
	const hidden = treeModeOf(id, ix) === "hide";
	const toggleHidden = () =>
		isFixedRow(id)
			? repo.change(SETTINGS_ID, (d) => setSettings(d, { [`${id}Tree`]: hidden ? null : "hide" }))
			: repo.change(id, (d) => setSchemaField(d, "tree", hidden ? "" : "hide"));
	return (
		<>
			<MenuItem
				icon={pinned ? <PinOff size={14} /> : <Pin size={14} />}
				onClick={() => {
					close();
					pinType(repo, id, !pinned);
				}}
			>
				{pinned ? t("item.unpin") : t("item.pin")}
			</MenuItem>
			{!isFixedRow(id) && (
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
	);
}
