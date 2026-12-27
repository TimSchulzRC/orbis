// The files of the web app. Text goes out packed: over a slow line the app starts in a third of the time.
import { extname, join, resolve } from "node:path";
import { promisify } from "node:util";
import { brotliCompress, constants, gzip } from "node:zlib";
import type { BunFile } from "bun";
import { iconPath } from "./icons";

const DIST = resolve(process.env.ORBIS_WEB_DIST ?? join(import.meta.dir, "../../web/dist"));

/** Kinds that shrink; pictures and fonts are packed already. */
const TEXT = /\.(html|m?js|css|svg|json|webmanifest|wasm)$/;

/** In the order preferred; browsers take Brotli only over HTTPS. */
const PACK = {
	br: (data: Uint8Array) =>
		promisify(brotliCompress)(data, { params: { [constants.BROTLI_PARAM_QUALITY]: 5 } }),
	gzip: (data: Uint8Array) => promisify(gzip)(data),
};
type Encoding = keyof typeof PACK;

/** Every file is packed once, when it is first asked for, and again after a new build. */
const packed = new Map<string, { modified: number; data: Promise<Uint8Array<ArrayBuffer>> }>();

function pack(file: BunFile, encoding: Encoding) {
	const key = `${encoding} ${file.name}`;
	const known = packed.get(key);
	if (known?.modified === file.lastModified) return known.data;
	const data = file.bytes().then(PACK[encoding]);
	packed.set(key, { modified: file.lastModified, data });
	// a read that failed is tried again with the next request
	data.catch(() => packed.get(key)?.data === data && packed.delete(key));
	return data;
}

/** Whether an Accept-Encoding header takes the encoding: "br;q=0" refuses it. */
const takes = (header: string, encoding: Encoding) =>
	header.split(",").some((part) => {
		const [name, ...params] = part.split(";").map((x) => x.trim());
		return name === encoding && !params.some((x) => /^q=0(\.0*)?$/.test(x));
	});

const IMMUTABLE = "public, max-age=31536000, immutable";

function cacheControl(path: string, isIndex: boolean): string {
	if (path.startsWith("/assets/")) return IMMUTABLE;
	if (isIndex || path.endsWith("sw.js")) return "no-cache";
	return "public, max-age=3600";
}

/** The answer to a request for `path`; `version` decides on the icons. */
export async function serveWebApp(req: Request, path: string, version: string): Promise<Response> {
	const clean = iconPath(path.replace(/\.\.+/g, ""), version);
	let file = Bun.file(join(DIST, clean === "/" ? "index.html" : clean));
	let isIndex = clean === "/";
	if (!(await file.exists())) {
		if (extname(clean)) return new Response("Not found", { status: 404 });
		file = Bun.file(join(DIST, "index.html"));
		isIndex = true;
		if (!(await file.exists()))
			return new Response("Web app not built. Run `bun run build`.", { status: 503 });
	}
	const headers = new Headers({ "cache-control": cacheControl(clean, isIndex) });
	if (!TEXT.test(file.name!)) return new Response(file, { headers });
	headers.set("vary", "accept-encoding");
	const accepted = req.headers.get("accept-encoding") ?? "";
	const encoding = (Object.keys(PACK) as Encoding[]).find((e) => takes(accepted, e));
	if (!encoding) return new Response(file, { headers });
	headers.set("content-encoding", encoding);
	headers.set("content-type", file.type);
	return new Response(await pack(file, encoding), { headers });
}
