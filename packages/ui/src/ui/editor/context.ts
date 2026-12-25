// What the text in an editor belongs to.
import { type EditorState, Facet } from "@codemirror/state";
import { replica } from "../../accounts";
import { repo } from "../../repo";

/** The item whose text the editor shows; a drawing made with "/" is kept in it. */
export const editorNode = Facet.define<string | undefined, string | undefined>({
	combine: (v) => v[0],
});

/** The workspace of that item when it is not the open one (the inbox, the review). */
export const editorSpace = Facet.define<string | undefined, string | undefined>({
	combine: (v) => v[0],
});

/** The replica of that workspace. */
export function repoOf(state: EditorState) {
	const space = state.facet(editorSpace);
	return space ? replica(space).repo : repo;
}
