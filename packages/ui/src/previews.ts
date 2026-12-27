// Small versions of a file's content, made on the device that adds it.

export const DISPLAY_WIDTH = 1600;
export const THUMB_WIDTH = 320;

const toWebp = (canvas: HTMLCanvasElement) =>
	new Promise<Blob | null>((done) => canvas.toBlob(done, "image/webp", 0.8));

/** The image at most `width` pixels wide, with its own size; undefined when it can't be read. */
export async function scaled(
	image: Blob,
	width: number,
): Promise<{ blob: Blob; w: number; h: number } | undefined> {
	try {
		const bmp = await createImageBitmap(image);
		const { width: w, height: h } = bmp;
		const factor = Math.min(1, width / w);
		const canvas = document.createElement("canvas");
		canvas.width = Math.max(1, Math.round(w * factor));
		canvas.height = Math.max(1, Math.round(h * factor));
		canvas.getContext("2d")!.drawImage(bmp, 0, 0, canvas.width, canvas.height);
		bmp.close();
		const blob = await toWebp(canvas);
		return blob ? { blob, w, h } : undefined;
	} catch {
		return undefined;
	}
}

/** A PDF's first page as an image, and how many pages it has. */
export async function pdfPreview(pdf: Blob): Promise<{ blob: Blob; pages: number } | undefined> {
	try {
		const pdfjs = await import("pdfjs-dist");
		const worker = await import("pdfjs-dist/build/pdf.worker.min.mjs?url");
		pdfjs.GlobalWorkerOptions.workerSrc = worker.default;
		// JBIG2/JPEG 2000 decoders, copied to /pdfjs/wasm/ by the build
		const task = pdfjs.getDocument({
			data: new Uint8Array(await pdf.arrayBuffer()),
			wasmUrl: "/pdfjs/wasm/",
		});
		const doc = await task.promise;
		const page = await doc.getPage(1);
		const scale = THUMB_WIDTH / page.getViewport({ scale: 1 }).width;
		const viewport = page.getViewport({ scale });
		const canvas = document.createElement("canvas");
		canvas.width = Math.round(viewport.width);
		canvas.height = Math.round(viewport.height);
		await page.render({ canvas, canvasContext: canvas.getContext("2d")!, viewport }).promise;
		const blob = await toWebp(canvas);
		const pages = doc.numPages;
		await task.destroy();
		return blob ? { blob, pages } : undefined;
	} catch (e) {
		console.warn("pdf preview failed", e);
		return undefined;
	}
}
