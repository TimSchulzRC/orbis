// Files in a note's text: a line of only an embedded file is its card, as wide as the text, and a
// file dropped anywhere on the page goes into the text on a line of its own. Each image stays a
// block of its own, and a right click on one copies it.

import { initItem, newId, setFileMeta } from "@orbis/core/model";
import type { Repo } from "@orbis/sync";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { commands } from "vitest/browser";
import { cleanup, render } from "vitest-browser-react";
import { type DeviceFiles, setFiles } from "../../packages/ui/src/files";
import { Editor } from "../../packages/ui/src/ui/Editor";
import { acceptFileDrops } from "../../packages/ui/src/ui/editor/insertFiles";
import { noFiles, workspace } from "./workspace";

type EditorView = NonNullable<Parameters<NonNullable<Parameters<typeof Editor>[0]["onView"]>>[0]>;

let repo: Repo;
beforeEach(async () => {
	repo = await workspace(false);
});
afterEach(() => cleanup());

function addFile(name: string) {
	const id = newId();
	const image = name.endsWith(".png");
	repo.change(id, (doc) => {
		initItem(doc, { kind: "file", title: name });
		setFileMeta(doc, {
			hash: id.padEnd(64, "0"),
			name,
			mime: image ? "image/png" : "application/pdf",
			filetype: image ? "image" : "pdf",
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

test("Backspace at the start of an image below another image keeps them on lines of their own", async () => {
	addFile("Eins.png");
	addFile("Zwei.png");
	const { view, doc } = await open("![[Eins.png]]\n![[Zwei.png]]\n");
	await expect.poll(() => document.querySelectorAll(".cm-embed .embed-img").length).toBe(2);
	view.focus();
	view.dispatch({ selection: { anchor: view.state.doc.line(2).from } });
	await commands.keys("press", "Backspace");
	expect(doc()).toBe("![[Eins.png]]\n![[Zwei.png]]\n");
	// a second Backspace does not take the image above
	await commands.keys("press", "Backspace");
	expect(doc()).toBe("![[Eins.png]]\n![[Zwei.png]]\n");
	expect(document.querySelectorAll(".cm-embed").length).toBe(2);
});

test("Delete at the end of an image above another image keeps them on lines of their own", async () => {
	addFile("Eins.png");
	addFile("Zwei.png");
	const { view, doc } = await open("![[Eins.png]]\n![[Zwei.png]]\n");
	await expect.poll(() => document.querySelectorAll(".cm-embed .embed-img").length).toBe(2);
	view.focus();
	view.dispatch({ selection: { anchor: view.state.doc.line(1).to } });
	await commands.keys("press", "Delete");
	await commands.keys("press", "Delete");
	expect(doc()).toBe("![[Eins.png]]\n![[Zwei.png]]\n");
});

test("two images pasted as text in one line each get a line of their own", async () => {
	addFile("Eins.png");
	addFile("Zwei.png");
	const { view, doc } = await open("");
	view.focus();
	const clipboardData = new DataTransfer();
	clipboardData.setData("text/plain", "![[Eins.png]]![[Zwei.png]]");
	view.contentDOM.dispatchEvent(
		new ClipboardEvent("paste", { bubbles: true, cancelable: true, clipboardData }),
	);
	expect(doc()).toBe("![[Eins.png]]\n![[Zwei.png]]");
});

test("a line with text and two images stays as it is", async () => {
	const { view, doc } = await open("");
	view.dispatch({
		changes: { from: 0, insert: "Siehe ![[Eins.png]]![[Zwei.png]]" },
		userEvent: "input.type",
	});
	expect(doc()).toBe("Siehe ![[Eins.png]]![[Zwei.png]]");
});

const shown = (selector: string) =>
	vi.waitFor(() => {
		const el = document.querySelector<HTMLElement>(selector);
		if (!el) throw new Error(`no ${selector} yet`);
		return el;
	});

/** The device holds every file's content as `bytes`; the clipboard writes are kept. */
function copyable(bytes: Blob) {
	setFiles(
		new Proxy(noFiles, {
			get: (t, k) =>
				k === "content"
					? async () => bytes
					: k === "url"
						? async () => URL.createObjectURL(bytes)
						: Reflect.get(t, k),
		}) as DeviceFiles,
	);
	const write = vi.fn(async (_items: ClipboardItem[]) => undefined);
	vi.spyOn(navigator.clipboard, "write").mockImplementation(write);
	return write;
}

/** A 300 × 200 picture in `type`. */
function picture(type: string) {
	const canvas = new OffscreenCanvas(300, 200);
	canvas.getContext("2d")!.fillRect(0, 0, 300, 200);
	return canvas.convertToBlob({ type });
}

test("a right click on an image copies the original file as an image", async () => {
	const png = await picture("image/png");
	const write = copyable(png);
	addFile("Eins.png");
	await open("![[Eins.png]]");
	const img = await shown(".cm-embed .embed-img img");
	const menu = new MouseEvent("contextmenu", {
		bubbles: true,
		cancelable: true,
		clientX: 200,
		clientY: 200,
	});
	img.dispatchEvent(menu);
	expect(menu.defaultPrevented, "our menu, not the browser's").toBe(true);
	const entry = [...document.querySelectorAll<HTMLElement>(".cm-menu-row")];
	expect(entry.map((e) => e.textContent)).toEqual(["Bild kopieren"]);
	entry[0]!.click();
	await expect.poll(() => write.mock.calls.length).toBe(1);
	const item = write.mock.calls[0]![0][0]!;
	expect(item.types).toEqual(["image/png"]);
	const copied = await item.getType("image/png");
	expect(new Uint8Array(await copied.arrayBuffer())).toEqual(
		new Uint8Array(await png.arrayBuffer()),
	);
});

test("a JPEG goes to the clipboard as PNG", async () => {
	const write = copyable(await picture("image/jpeg"));
	addFile("Eins.png");
	await open("![[Eins.png]]");
	const img = await shown(".cm-embed .embed-img img");
	img.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
	document.querySelector<HTMLElement>(".cm-menu-row")!.click();
	await expect.poll(() => write.mock.calls.length).toBe(1);
	const copied = await write.mock.calls[0]![0][0]!.getType("image/png");
	expect(copied.type).toBe("image/png");
	const bitmap = await createImageBitmap(copied);
	expect([bitmap.width, bitmap.height]).toEqual([300, 200]);
});

test("the block menu of an image's line copies the image too", async () => {
	const write = copyable(await picture("image/png"));
	addFile("Eins.png");
	const { view } = await open("Oben\n![[Eins.png]]\nUnten");
	const card = await shown(".cm-embed");
	await expect.poll(() => card.getBoundingClientRect().height).toBeGreaterThan(100);
	const box = card.getBoundingClientRect();
	await commands.mouse("move", box.left + 40, box.top + box.height / 2);
	// beside the image, not still where an earlier pointer left them
	const grip = await vi.waitFor(() => {
		const g = view.dom.querySelector<HTMLElement>(".cm-handles.shown .grip");
		const r = g?.getBoundingClientRect();
		if (!g || !r || r.top < box.top || r.bottom > box.bottom) throw new Error("no handles yet");
		return g;
	});
	const g = grip.getBoundingClientRect();
	await commands.mouse("click", g.left + g.width / 2, g.top + g.height / 2);
	const rows = [...document.querySelectorAll<HTMLElement>(".cm-menu-row")];
	const copy = rows.find((r) => r.textContent === "Bild kopieren");
	expect(copy, rows.map((r) => r.textContent).join(", ")).toBeDefined();
	copy!.click();
	await expect.poll(() => write.mock.calls.length).toBe(1);
});
