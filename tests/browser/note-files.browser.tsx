// Files in a note's text: a line of only an embedded file is its card, as wide as the text, and a
// file dropped anywhere on the page goes into the text on a line of its own.

import { initItem, newId, setFileMeta } from "@orbis/core/model";
import type { Repo } from "@orbis/sync";
import { afterEach, beforeEach, expect, test } from "vitest";
import { cleanup, render } from "vitest-browser-react";
import { type DeviceFiles, setFiles } from "../../packages/ui/src/files";
import { acceptFileDrops, Editor } from "../../packages/ui/src/ui/Editor";
import { noFiles, workspace } from "./workspace";

type EditorView = NonNullable<Parameters<NonNullable<Parameters<typeof Editor>[0]["onView"]>>[0]>;

let repo: Repo;
beforeEach(async () => {
	repo = await workspace(false);
});
afterEach(() => cleanup());

function addFile(name: string) {
	const id = newId();
	repo.change(id, (doc) => {
		initItem(doc, { kind: "file", title: name });
		setFileMeta(doc, {
			hash: id.padEnd(64, "0"),
			name,
			mime: "application/pdf",
			filetype: "pdf",
			size: 2048,
		});
	});
	return id;
}

async function open(body: string) {
	const id = repo.create({ title: "Note" });
	repo.setBody(id, body);
	await Promise.resolve(); // the replica reads changed documents in a microtask
	let view: EditorView | null = null;
	await render(
		<main style={{ display: "block", height: 600, padding: "40px 80px", width: 900 }}>
			<Editor doc={repo.getDoc(id)} nodeId={id} onView={(v) => (view = v)} />
		</main>,
	);
	await expect.poll(() => view).not.toBeNull();
	return {
		view: view! as EditorView,
		doc: () => (view as EditorView | null)!.state.doc.toString(),
	};
}

const lineTexts = () =>
	[...document.querySelectorAll<HTMLElement>(".cm-content .cm-line")].map((l) => l.textContent);

test("a line of only an embedded file is its card: no empty line above it, as wide as the text", async () => {
	addFile("Angebot.pdf");
	await open("Oben\n![[Angebot.pdf]]\nUnten");
	await expect.poll(() => document.querySelector(".cm-embed .embed-file")).not.toBeNull();
	expect(lineTexts()).toEqual(["Oben", "Unten"]);
	const card = document.querySelector(".cm-embed .embed-file")!.getBoundingClientRect();
	const text = document.querySelector(".cm-content")!.getBoundingClientRect();
	expect(card.width).toBeGreaterThan(text.width - 20);
});

test("a file in a line with text shows below that line, the text stays", async () => {
	addFile("Angebot.pdf");
	await open("Siehe ![[Angebot.pdf]]");
	await expect.poll(() => document.querySelector(".cm-embed .embed-file")).not.toBeNull();
	expect(lineTexts()).toEqual(["Siehe "]);
});

function fakeUploads() {
	setFiles(
		new Proxy(noFiles, {
			get: (t, k) =>
				k === "add"
					? async (_f: File, name: string) => ({ id: addFile(name), name })
					: Reflect.get(t, k),
		}) as DeviceFiles,
	);
}

const pdf = () => {
	const dataTransfer = new DataTransfer();
	dataTransfer.items.add(new File(["%PDF"], "Neu.pdf", { type: "application/pdf" }));
	return dataTransfer;
};

test("a pasted file goes in at the cursor and writing goes on below its card", async () => {
	fakeUploads();
	const { view, doc } = await open("");
	view.focus();
	view.contentDOM.dispatchEvent(
		new ClipboardEvent("paste", { bubbles: true, cancelable: true, clipboardData: pdf() }),
	);
	await expect.poll(doc).toBe("![[Neu.pdf]]\n");
	view.dispatch(view.state.replaceSelection("weiter"));
	expect(doc()).toBe("![[Neu.pdf]]\nweiter");
});

test("a file dropped on the page beside the text goes in below the text, on a line of its own", async () => {
	fakeUploads();
	const { view, doc } = await open("Oben");
	const main = document.querySelector("main")!;
	const stop = acceptFileDrops(view, main);
	const box = main.getBoundingClientRect();
	const at = { bubbles: true, cancelable: true, clientX: box.left + 20, clientY: box.bottom - 20 };
	const dataTransfer = pdf();
	const over = new DragEvent("dragover", { ...at, dataTransfer });
	main.dispatchEvent(over);
	expect(over.defaultPrevented, "the page takes the file instead of the browser").toBe(true);
	main.dispatchEvent(new DragEvent("drop", { ...at, dataTransfer }));
	await expect.poll(doc).toBe("Oben\n![[Neu.pdf]]\n");
	await expect.poll(lineTexts).toEqual(["Oben", ""]);
	stop();
});
