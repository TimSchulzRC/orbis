// Files: attaching a content, a new file item for it, and a new content for an existing file.

import {
	fileTypeOf,
	type Item,
	initItem,
	META_TYPE,
	mimeOf,
	newId,
	setFileMeta,
} from "@orbis/core/model";
import { fromB64 } from "@orbis/core/protocol";
import { sha256 } from "../blobs";
import { MAX_ATTACH } from "../config";
import { BlockedAddress, DownloadFailed, fetchPublic } from "../fetch-public";
import { OpError, type Ops } from "../ops";
import type { AttachInput } from "../schemas";

const DOWNLOAD_TIMEOUT_MS = 30_000;
const TOO_LARGE = `File too large (max ${MAX_ATTACH / 1024 / 1024} MB via attach). Upload it over HTTP instead (see the attach description).`;

/** Stores the content, then creates the file (or replaces the content of `replace`) as one step. */
export async function attach(
	ops: Ops,
	input: AttachInput,
	origin: string,
	touched?: Set<string>,
): Promise<string> {
	if (!ops.blobs) throw new OpError("Files are not available.");
	const data = await attachedData(input);
	const hash = sha256(data);
	await ops.blobs.put(hash, data);
	return ops.call(origin, () => {
		if (input.replace) {
			const r = replaceFile(ops, input.replace, { hash, size: data.length }, origin);
			touched?.add(r.item.id);
			return `${r.previous ? "Replaced the content" : "Same content as before, nothing to replace"}:\n${ops.lines([r.item])}`;
		}
		const item = addFile(ops, { ...input, hash, size: data.length }, origin);
		touched?.add(item.id);
		return `Attached:\n${ops.lines([item])}`;
	});
}

/** The content from base64 or a URL, at most MAX_ATTACH. */
async function attachedData({ base64, url }: AttachInput): Promise<Uint8Array> {
	if (base64 && url) throw new OpError("Give url or base64, not both.");
	if (!base64 && !url)
		throw new OpError(
			"Give url or base64. For a local file use the HTTP upload (see the attach description).",
		);
	const data = base64 ? fromB64(base64) : await download(url!);
	if (data.length > MAX_ATTACH) throw new OpError(TOO_LARGE);
	return data;
}

async function download(url: string): Promise<Uint8Array> {
	try {
		const got = await fetchPublic(url, { max: MAX_ATTACH, timeoutMs: DOWNLOAD_TIMEOUT_MS });
		if (got === "too large") throw new OpError(TOO_LARGE);
		if (!(got instanceof Uint8Array)) throw new OpError(`Download failed: ${got.status}`);
		return got;
	} catch (e) {
		if (e instanceof BlockedAddress || e instanceof DownloadFailed) throw new OpError(e.message);
		if (e instanceof TypeError) throw new OpError(`Bad URL: ${url}`);
		throw e;
	}
}

/** A file item for a content the server has (attach, HTTP upload). Call inside `ops.call`. */
export function addFile(
	ops: Ops,
	input: {
		name: string;
		hash: string;
		size: number;
		parent?: string;
		tags?: string[];
		description?: string;
	},
	origin: string,
): Item {
	const name = fileName(input.name);
	const parent = input.parent ? ops.resolve(input.parent) : undefined;
	if (parent && parent.kind !== "note")
		throw new OpError(
			`"${parent.title}" is a file; a file can't be the place of another one. Choose a note as parent.`,
		);
	if (parent?.type === META_TYPE)
		throw new OpError(`"${parent.title}" is a type; choose a note as parent.`);
	const mime = mimeOf(name);
	const item = ops.change(newId(), origin, (doc) => {
		initItem(doc, {
			kind: "file",
			title: name,
			parent: parent?.id,
			tags: input.tags,
			body: input.description,
			createdBy: origin,
		});
		setFileMeta(doc, {
			hash: input.hash,
			name,
			mime,
			filetype: fileTypeOf(name, mime),
			size: input.size,
		});
	});
	ops.blobs?.schedule(item.id);
	return item;
}

/**
 * New content for a file, same item ("Replace…" in the app): the old content stays in its history,
 * previews and text are made anew. `previous` is undefined when the content is the same. Call
 * inside `ops.call`.
 */
export function replaceFile(
	ops: Ops,
	ref: string,
	content: { hash: string; size: number },
	origin: string,
): { item: Item; previous?: string } {
	const item = ops.resolve(ref);
	const f = item.file;
	if (item.kind !== "file" || !f)
		throw new OpError(`"${item.title}" is not a file. Only files have a content to replace.`);
	if (f.hash === content.hash) return { item };
	const now = ops.change(item.id, origin, (doc) =>
		setFileMeta(doc, {
			hash: content.hash,
			size: content.size,
			display: null,
			thumb: null,
			width: null,
			height: null,
			pages: null,
			duration: null,
			text: null,
			extracted: null,
			history: [...(f.history ?? []), { hash: f.hash, at: Date.now() }],
		}),
	);
	ops.blobs?.schedule(item.id);
	return { item: now, previous: f.hash };
}

/** A word for the shell, in single quotes. */
export const shq = (s: string) => `'${s.replace(/'/g, "'\\''")}'`;

/** A file's name as given by an agent or a script: no folders, no control characters. */
export function fileName(raw: string): string {
	const name = (raw.split(/[\\/]/).pop() ?? "")
		// biome-ignore lint/suspicious/noControlCharactersInRegex: stripping control characters is what this regex is for
		.replace(/[\u0000-\u001f\u007f]/g, "")
		.trim()
		.slice(0, 200);
	if (!name || name === "." || name === "..")
		throw new OpError("A file name is required (with extension), e.g. name=report.pdf.");
	return name;
}
