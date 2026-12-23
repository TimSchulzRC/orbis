// A type is a note with a schema; changing it is editing, not programming.

import type { Item } from "@orbis/core/model";
import { useEffect } from "react";
import { useDocumentTitle, useIndex, useRepo } from "../hooks";
import { useT } from "../i18n";
import { TypeGlyph } from "../ui/item-look";
import { PagePlaceholder } from "../ui/primitives";
import { SpaceScope } from "../ui/Spaces";
import { TypeMenu } from "../ui/TypeMenu";
import { closeTypeEditor, useTypeEditing } from "../ui/type-edit";
import { TypeList } from "./Lists";
import { TypeEditor } from "./TypeEditor";

export function TypePage({ item }: { item: Item }) {
	const { t } = useT();
	const ix = useIndex();
	const plural = ix.typePlural(item.id);
	useDocumentTitle(plural);
	if (item.deleted)
		return <PagePlaceholder>{t("type.isDeleted", { name: item.schema!.name })}</PagePlaceholder>;
	return (
		<div className="page-wide">
			<div className="mb-4 flex items-center gap-3">
				<TypeGlyph schema={item.schema} size={22} />
				<div className="flex min-w-0 flex-1 items-baseline gap-2.5">
					<h1 className="page-title truncate">{plural}</h1>
					<span className="text-[15px] tabular-nums text-muted-foreground">
						{ix.itemsOfType(item.id).length}
					</span>
				</div>
				<TypeMenu id={item.id} />
			</div>
			<TypeList type={item} />
		</div>
	);
}

/** "Edit type" while it is open (editType), over the page that is open. Lives once in the app. */
export function TypeEditorHost() {
	const editing = useTypeEditing();
	if (!editing) return null;
	const editor = <OpenTypeEditor id={editing.id} />;
	return editing.space ? <SpaceScope id={editing.space}>{editor}</SpaceScope> : editor;
}

/** The editor of type `id`; a type that is gone (deleted, not synced) closes it. */
function OpenTypeEditor({ id }: { id: string }) {
	const item = useRepo().get(id);
	const gone = !item?.schema || item.deleted;
	useEffect(() => void (gone && closeTypeEditor()), [gone]);
	return gone ? null : <TypeEditor item={item} key={id} onClose={closeTypeEditor} />;
}
