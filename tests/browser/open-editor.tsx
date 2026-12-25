// A text open in the editor, and the mouse on what it shows.
import type { Repo } from "@orbis/sync";
import { expect } from "vitest";
import { commands } from "vitest/browser";
import { render } from "vitest-browser-react";
import { Editor } from "../../packages/ui/src/ui/Editor";

type Props = Parameters<typeof Editor>[0];
export type EditorView = NonNullable<Parameters<NonNullable<Props["onView"]>>[0]>;

/** A new item with this text, open in the editor. */
export async function openEditor(repo: Repo, body: string, width = 900, extra?: Props["extra"]) {
	const id = repo.create({ title: "Editor test" });
	repo.setBody(id, body);
	let shown: EditorView | null = null;
	await render(
		<div style={{ padding: "40px 80px", width }}>
			<Editor doc={repo.getDoc(id)} extra={extra} nodeId={id} onView={(v) => (shown = v)} />
		</div>,
	);
	await expect.poll(() => shown).not.toBeNull();
	const view = shown! as EditorView;
	return { view, doc: () => view.state.doc.toString() };
}

export const rect = (el: Element) => el.getBoundingClientRect();
/** A click into an element, `at` this share of its width. */
export const clickIn = (el: Element, at = 0.5, button?: "left" | "right") => {
	const r = rect(el);
	return commands.mouse("click", r.left + r.width * at, r.top + r.height / 2, { button });
};

/** The selected entry of the completion list. */
export const selected = () =>
	document.querySelector(".cm-tooltip-autocomplete [aria-selected]")?.textContent ?? "";
/**
 * A completion list takes no click or Enter right after it opens or changes (CodeMirror's
 * interactionDelay, 75 ms), and its results may still come in after the first ones show.
 */
export const pastInteractionDelay = () => new Promise((r) => setTimeout(r, 300));
