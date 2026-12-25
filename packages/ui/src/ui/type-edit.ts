// "Edit type" opens as a dialog over the page that is open: from the type's page's "…", from
// the type's "…" in the sidebar, after "New type" (over the new type's page). It is no part of the
// address; another page closes it.
// "New type" is a dialog over any page too (from "Types" in the sidebar, the palette).
import { itemPath, navigate, parseHash } from "../hooks";
import { createStore } from "../lib/store";

/** The type whose editor is open, in workspace `space` (its replica). */
const editing = createStore<{ id: string; space?: string } | null>(null);
export const typeEditing = editing.get;
export const useTypeEditing = editing.use;
export const closeTypeEditor = () => editing.set(null);

let at: { space?: string; path: string } = { path: "/" }; // the page it is open on: workspace (if named) and path
const page = () => {
	const { space, rest } = parseHash();
	// an item's page without the title after its id ("/i/<id>/<title>"), which changes while typing
	return { space, path: /^\/i\/[^/?]+/.exec(rest)?.[0] ?? rest.split("?")[0]! };
};

/** Opens type `id`'s editor (of workspace `space`) over the page that is open; with `show`, over the type's page. */
export function editType(id: string, space?: string, show?: boolean) {
	if (show) navigate(itemPath(id), { space });
	at = page();
	editing.set({ id, space });
}

// another page closes it (a view or tab in the address does not)
// on the way the address may get the open workspace's name: no other page
addEventListener("hashchange", () => {
	if (!editing.get()) return;
	const now = page();
	if (now.path !== at.path || (now.space && at.space && now.space !== at.space)) closeTypeEditor();
});

/** The workspace a new type is made in, while its dialog is open. */
const creating = createStore<string | null>(null);
export const newTypeOpen = creating.get;
export const useNewTypeOpen = creating.use;
export const openNewType = (space: string) => creating.set(space);
export const closeNewType = () => creating.set(null);
