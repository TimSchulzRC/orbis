// Files put into the text: pasted, dropped, or picked with "/".
import { EditorView } from "@codemirror/view";
import { files } from "../../files";
import { tr } from "../../i18n";
import { notify } from "../feedback";

function localStamp(d = new Date()) {
	const pad = (n: number) => String(n).padStart(2, "0");
	return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}-${pad(d.getHours())}-${pad(d.getMinutes())}-${pad(d.getSeconds())}`;
}

/** Pasted screenshots all arrive as "image.png", so they get a dated name instead. */
function uploadName(f: File): string {
	if (f.name && f.name !== "image.png") return f.name;
	const ext = (f.type.split("/")[1] || "png").replace("jpeg", "jpg");
	return `${tr("editor.pastedImage")} ${localStamp()}.${ext}`;
}

/**
 * Each file goes in as an embed on a line of its own at `pos`, the next one below it. A line
 * follows the last one, so writing goes on below the card.
 */
async function insertFiles(view: EditorView, list: File[], pos: number, atCursor: boolean) {
	let at = pos;
	for (const f of list) {
		try {
			const res = await files.add(f, uploadName(f));
			const { doc } = view.state;
			at = Math.min(at, doc.length);
			const line = doc.lineAt(at);
			const before = line.from < at ? "\n" : "";
			const after = at < line.to || line.to === doc.length ? "\n" : "";
			const link = `![[${res.name}]]`;
			const end = at + before.length + link.length;
			view.dispatch({
				changes: { from: at, insert: before + link + after },
				// at the cursor (paste, the file picker) writing goes on below the card, on the line
				// inserted with it or there already
				selection: atCursor ? { anchor: end + 1 } : undefined,
			});
			at = end;
		} catch (e) {
			console.error(e);
			notify.error(tr("editor.fileFailed"));
		}
	}
}

const insertAtCursor = (view: EditorView, list: File[]) =>
	insertFiles(view, list, view.state.selection.main.head, true);

/** Lets the user pick files, which go in at the cursor. */
export function chooseFiles(view: EditorView, accept: string) {
	const input = document.createElement("input");
	input.type = "file";
	input.accept = accept;
	input.multiple = true;
	input.onchange = () => input.files && insertAtCursor(view, [...input.files]);
	input.click();
}

/** Where files dropped at the pointer go: below the line there, above all text from higher up. */
function dropFiles(view: EditorView, e: DragEvent) {
	const list = [...(e.dataTransfer?.files ?? [])];
	if (!list.length) return false;
	e.preventDefault();
	const above = e.clientY < view.contentDOM.getBoundingClientRect().top;
	const pos = view.posAtCoords({ x: e.clientX, y: e.clientY }, false);
	insertFiles(view, list, above ? 0 : view.state.doc.lineAt(pos).to, false);
	return true;
}

export const fileHandlers = EditorView.domEventHandlers({
	paste(e, view) {
		const list = [...(e.clipboardData?.files ?? [])];
		if (!list.length) return false;
		e.preventDefault();
		insertAtCursor(view, list);
		return true;
	},
	drop: (e, view) => dropFiles(view, e),
});

/**
 * Files dragged anywhere over `area` (the page around the text) drop into the text, at the line
 * nearest the pointer, instead of the browser opening them.
 */
export function acceptFileDrops(view: EditorView, area: HTMLElement) {
	const files = (e: DragEvent) => !view.state.readOnly && !!e.dataTransfer?.types.includes("Files");
	const over = (e: DragEvent) => {
		if (!files(e)) return;
		e.preventDefault();
		e.dataTransfer!.dropEffect = "copy";
	};
	// the text's own handler has taken a drop on the text
	const drop = (e: DragEvent) => !e.defaultPrevented && files(e) && dropFiles(view, e);
	area.addEventListener("dragover", over);
	area.addEventListener("drop", drop);
	return () => {
		area.removeEventListener("dragover", over);
		area.removeEventListener("drop", drop);
	};
}
