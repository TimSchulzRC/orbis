// Small versions of a file's content, made on the device that adds it.

const DISPLAY_WIDTH = 1600;
const THUMB_WIDTH = 320;

const toWebp = (canvas: HTMLCanvasElement) =>
	new Promise<Blob | null>((done) => canvas.toBlob(done, "image/webp", 0.8));

/** The image at most `width` pixels wide. Drawn before it returns, only the encoding takes time. */
async function scaled(image: ImageBitmap, width: number) {
	const factor = Math.min(1, width / image.width);
	const canvas = document.createElement("canvas");
	canvas.width = Math.max(1, Math.round(image.width * factor));
	canvas.height = Math.max(1, Math.round(image.height * factor));
	canvas.getContext("2d")!.drawImage(image, 0, 0, canvas.width, canvas.height);
	return await toWebp(canvas);
}

/** An image for the page and one for lists, with its own size; undefined when it can't be read. */
export async function imagePreviews(image: Blob) {
	try {
		// once for both: this is what takes the time with a photo
		const bitmap = await createImageBitmap(image);
		const { width, height } = bitmap;
		// one that fails (no memory for its canvas) leaves the other
		const previews = [DISPLAY_WIDTH, THUMB_WIDTH].map((w) => scaled(bitmap, w).catch(() => null));
		bitmap.close();
		const [display, thumb] = await Promise.all(previews);
		return { width, height, display, thumb };
	} catch {
		return;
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
