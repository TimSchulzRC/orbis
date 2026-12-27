import { useEffect } from "react";
import { useRepo } from "../hooks";
import { later } from "../ui/later";
import { SpaceScope } from "../ui/Spaces";
import { closeTypeEditor, useTypeEditing } from "../ui/type-edit";

const TypeEditor = later(() => import("./TypeEditor").then((m) => m.TypeEditor), {
	failed: closeTypeEditor,
});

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
