// A workspace's contents over HTTP: by hash for the app (/api/blobs, /api/texts), by item for
// scripts and agents (/api/files).
import { existsSync } from "node:fs";
import type { FileMeta, Item } from "@orbis/core/model";
import { Blobs } from "./blobs";
import { MAX_BLOB } from "./config";
import { fail, json } from "./http";
import { OpError, type Ops } from "./ops";
import { addFile, fileName, replaceFile } from "./ops/files";

// Every file type may be uploaded. Only these types are shown inline (nosniff, sandboxed);
// everything else is served as application/octet-stream with "attachment".
const INLINE =
	/^(image\/(?:png|jpeg|gif|webp|avif|bmp|svg\+xml)|application\/pdf|audio\/[\w.+-]+|video\/[\w.+-]+|text\/plain)\s*(;.*)?$/i;

/** Headers for an original or a derived version; `download`: always as a file to save. */
function fileHeaders(mime: string, name: string, download: boolean): Record<string, string> {
	const type = INLINE.exec(mime)?.[1]?.toLowerCase() ?? "application/octet-stream";
	const headers: Record<string, string> = {
		"x-content-type-options": "nosniff",
		// a link inside the file gets no address of this server
		"referrer-policy": "no-referrer",
		// never let a file run as part of the app (SVG, HTML-like content)
		"content-security-policy": type === "application/pdf" ? "script-src 'none'" : "sandbox",
		"content-type": type,
	};
	if (download || type === "application/octet-stream")
		headers["content-disposition"] = contentDisposition(name);
	return headers;
}

/** attachment with the file's name: plain ASCII for old clients, UTF-8 for the rest. */
function contentDisposition(name: string): string {
	// biome-ignore lint/suspicious/noControlCharactersInRegex: stripping control characters (and quotes) is what this regex is for
	const clean = name.replace(/[\u0000-\u001f\u007f"\\]/g, "") || "file";
	const ascii = clean.replace(/[^\x20-\x7e]/g, "_");
	return `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(clean)}`;
}

async function sniffImage(path: string): Promise<string> {
	const head = new Uint8Array(await Bun.file(path).slice(0, 12).arrayBuffer());
	if (head[0] === 0x89 && head[1] === 0x50) return "image/png";
	if (head[0] === 0xff && head[1] === 0xd8) return "image/jpeg";
	if (String.fromCharCode(...head.slice(8, 12)) === "WEBP") return "image/webp";
	return "application/octet-stream";
}

/** The declared length; a longer stream than declared is stopped by Blobs.putStream. */
const tooLong = (req: Request) => Number(req.headers.get("content-length") ?? 0) > MAX_BLOB;

/** PUT and GET /api/blobs/<hash>. */
export async function blobApi(ops: Ops, req: Request, url: URL, hash: string): Promise<Response> {
	const { blobs, store } = ops;
	if (!Blobs.valid(hash)) return fail(400, "bad hash");
	if (req.method === "PUT") {
		const got = tooLong(req) ? "too large" : await blobs.putStream(req.body, MAX_BLOB, hash);
		if (got === "too large") return fail(413, got);
		return got === "hash mismatch" ? fail(400, got) : json({ ok: true });
	}
	// the probe header lets the app check without a console error
	if (!blobs.has(hash)) {
		if (req.headers.get("x-orbis-probe"))
			return new Response(null, { status: 204, headers: { "x-orbis-missing": "1" } });
		return fail(404, "not found");
	}
	if (url.searchParams.has("check")) return new Response(null, { status: 204 });
	const ofHash = (r: Item) => r.file?.hash === hash;
	const file = (store.live().find(ofHash) ?? [...store.records.values()].find(ofHash))?.file;
	const mime = file?.mime ?? (await sniffImage(blobs.path(hash))); // derived versions have no record
	const name = url.searchParams.get("name") ?? file?.name ?? hash;
	return new Response(Bun.file(blobs.path(hash)), {
		headers: {
			"cache-control": "private, max-age=31536000, immutable",
			...fileHeaders(mime, name, url.searchParams.has("download")),
		},
	});
}

/** GET /api/texts/<hash>: a file's whole text, when its facts carry only the start (the app shows it on the file's page). */
export function textApi(blobs: Blobs, hash: string): Response {
	if (!Blobs.valid(hash) || !existsSync(blobs.textPath(hash)))
		return fail(404, "no text kept for this content");
	return new Response(Bun.file(blobs.textPath(hash)), {
		headers: {
			"content-type": "text/plain; charset=utf-8",
			"x-content-type-options": "nosniff",
			"content-security-policy": "sandbox",
			"cache-control": "private, max-age=31536000, immutable",
		},
	});
}

/**
 * The file API for scripts and agents (members, by app session or MCP token):
 *   POST /api/files?name=<name>[&parent=<id or title>]   body: the content → 201 { id, name, hash, size, mime, url, step }
 *   PUT  /api/files/<item id>                           body: the new content (same item, old one kept in its history)
 *   GET  /api/files/<item id>                           the original, as a download with its name
 * Uploads and replacements are one step each (activity, undo), written as `origin`.
 */
export async function fileApi(
	ops: Ops,
	req: Request,
	url: URL,
	id: string,
	origin: string,
): Promise<Response> {
	if (id && !/^[\w-]{1,64}$/.test(id)) return fail(404, "not found");
	const item = id ? ops.store.records.get(id) : undefined;
	if (id && (item?.kind !== "file" || !item.file)) return fail(404, "no such file");

	if (req.method === "GET" || req.method === "HEAD")
		return item
			? download(ops.blobs, item.file!, req.method === "HEAD")
			: fail(405, "POST a file, or GET /api/files/<file id>");
	if (req.method !== (item ? "PUT" : "POST"))
		return fail(405, "POST /api/files?name=… or PUT /api/files/<file id>");
	try {
		return await upload(ops, req, url, item, origin);
	} catch (e) {
		if (e instanceof OpError) return fail(item ? 409 : 400, e.message);
		throw e;
	}
}

function download(blobs: Blobs, f: FileMeta, head: boolean): Response {
	if (!blobs.has(f.hash)) return fail(404, "content not on the server (yet)");
	return new Response(head ? null : Bun.file(blobs.path(f.hash)), {
		headers: {
			...fileHeaders(f.mime, f.name, true),
			"cache-control": "private, no-cache",
			etag: `"${f.hash}"`,
			"x-orbis-hash": f.hash,
			...(head ? { "content-length": String(f.size) } : {}),
		},
	});
}

/** The request's body as a new file, or as the new content of `item`. */
async function upload(
	ops: Ops,
	req: Request,
	url: URL,
	item: Item | undefined,
	origin: string,
): Promise<Response> {
	const tooLarge = () => fail(413, `too large (max ${MAX_BLOB / 1024 / 1024} MB)`);
	if (tooLong(req)) return tooLarge();
	// check what can be checked before the content is read
	const name = url.searchParams.get("name") ?? "";
	const parent = url.searchParams.get("parent") ?? undefined;
	if (!item) {
		fileName(name);
		if (parent) ops.resolve(parent);
	} else if (item.deleted) throw new OpError(`"${item.title}" is in the trash. Restore it first.`);
	const got = await ops.blobs.putStream(req.body, MAX_BLOB);
	if (typeof got === "string") return tooLarge();
	const answer = ({ id, file }: Item, step: string | undefined) => ({
		id,
		name: file!.name,
		hash: file!.hash,
		size: file!.size,
		mime: file!.mime,
		url: `${ops.filesUrl}/${id}`,
		step,
	});
	// what is still pending on the file, like its text read in the background, keeps its own origin
	ops.store.flush();
	return ops.store.step(origin, (step) =>
		ops.store.atomic(() => {
			if (!item) return json(answer(addFile(ops, { name, parent, ...got }, origin), step), 201);
			const { item: now, previous } = replaceFile(ops, item.id, got, origin);
			// the same content again writes nothing, so there is no step to undo
			return json({ ...answer(now, previous && step), replaced: !!previous, previous });
		}),
	);
}
