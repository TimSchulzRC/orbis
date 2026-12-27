// What a file is, by its name and MIME type.

export type FileType = "image" | "pdf" | "audio" | "video" | "document" | "other";
export const FILE_TYPES: FileType[] = ["image", "pdf", "audio", "video", "document", "other"];

const IMAGE_EXT = /\.(png|jpe?g|gif|webp|avif|bmp|svg|heic)$/i;

export function looksLikeFileName(name: string) {
	return /\.[a-z0-9]{2,5}$/i.test(name) && !/\s\.[a-z]+$/i.test(name);
}

export function fileTypeOf(name: string, mime = ""): FileType {
	const n = name.toLowerCase();
	if (mime.startsWith("image/") || IMAGE_EXT.test(n)) return "image";
	if (mime === "application/pdf" || n.endsWith(".pdf")) return "pdf";
	if (mime.startsWith("audio/") || /\.(mp3|m4a|wav|ogg|oga|flac|aac|opus)$/.test(n)) return "audio";
	if (mime.startsWith("video/") || /\.(mp4|mov|webm|mkv|m4v)$/.test(n)) return "video";
	if (/\.(docx?|xlsx?|pptx?|odt|ods|odp|txt|md|csv|rtf|pages|numbers|key|excalidraw)$/.test(n))
		return "document";
	return "other";
}

const MIME_BY_EXT: Record<string, string> = {
	png: "image/png",
	jpg: "image/jpeg",
	jpeg: "image/jpeg",
	gif: "image/gif",
	webp: "image/webp",
	avif: "image/avif",
	bmp: "image/bmp",
	svg: "image/svg+xml",
	heic: "image/heic",
	pdf: "application/pdf",
	mp3: "audio/mpeg",
	m4a: "audio/mp4",
	wav: "audio/wav",
	ogg: "audio/ogg",
	flac: "audio/flac",
	opus: "audio/opus",
	mp4: "video/mp4",
	mov: "video/quicktime",
	webm: "video/webm",
	txt: "text/plain",
	md: "text/markdown",
	csv: "text/csv",
};

export function mimeOf(name: string): string {
	const ext = name.toLowerCase().split(".").pop() ?? "";
	return MIME_BY_EXT[ext] ?? "application/octet-stream";
}
