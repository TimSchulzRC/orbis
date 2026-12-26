import { type EditorView, ViewPlugin } from "@codemirror/view";

/**
 * Escape in the text, before the dialog or panel around it hears the key and closes. `run` says
 * whether it was meant for the text.
 */
export const onEscape = (run: (view: EditorView) => boolean) =>
	ViewPlugin.define((view) => {
		const press = (e: KeyboardEvent) => {
			if (e.key !== "Escape" || e.isComposing || !view.hasFocus || !run(view)) return;
			e.preventDefault();
			e.stopPropagation();
		};
		window.addEventListener("keydown", press, true);
		return { destroy: () => window.removeEventListener("keydown", press, true) };
	});
