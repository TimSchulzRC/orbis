// Reading a ZIP held in memory. No ZIP64: xlsx files stay below 4 GB.

/** A part is unpacked to this size at most. */
const PART_MAX = 256 * 1024 * 1024;

interface Entry {
	method: number;
	csize: number;
	offset: number;
	encrypted: boolean;
}

/** Reads one entry of the ZIP as text; undefined when it is missing or can't be read. */
export type ReadPart = (path: string) => Promise<string | undefined>;

/** The parts of a ZIP by their path; undefined when `bytes` are not a ZIP. */
export function openZip(bytes: Uint8Array): ReadPart | undefined {
	const entries = zipEntries(bytes);
	return entries && ((path) => readEntry(bytes, entries.get(path)));
}

function zipEntries(b: Uint8Array): Map<string, Entry> | undefined {
	const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
	let eocd = -1;
	for (let i = b.length - 22; i >= Math.max(0, b.length - 65_557); i--)
		if (dv.getUint32(i, true) === 0x06054b50) {
			eocd = i;
			break;
		}
	if (eocd < 0) return undefined;
	const count = dv.getUint16(eocd + 10, true);
	let p = dv.getUint32(eocd + 16, true);
	const out = new Map<string, Entry>();
	for (let n = 0; n < count && p + 46 <= b.length && dv.getUint32(p, true) === 0x02014b50; n++) {
		const flags = dv.getUint16(p + 8, true);
		const nameLen = dv.getUint16(p + 28, true);
		const extraLen = dv.getUint16(p + 30, true);
		const commentLen = dv.getUint16(p + 32, true);
		const name = new TextDecoder(flags & 0x800 ? "utf-8" : "windows-1252").decode(
			b.subarray(p + 46, p + 46 + nameLen),
		);
		out.set(name.replace(/\\/g, "/"), {
			method: dv.getUint16(p + 10, true),
			csize: dv.getUint32(p + 20, true),
			offset: dv.getUint32(p + 42, true),
			encrypted: !!(flags & 1),
		});
		p += 46 + nameLen + extraLen + commentLen;
	}
	return out;
}

async function readEntry(b: Uint8Array, e: Entry | undefined): Promise<string | undefined> {
	if (!e || e.encrypted) return undefined;
	const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
	if (e.offset + 30 > b.length || dv.getUint32(e.offset, true) !== 0x04034b50) return undefined;
	const start =
		e.offset + 30 + dv.getUint16(e.offset + 26, true) + dv.getUint16(e.offset + 28, true);
	const data = b.subarray(start, start + e.csize);
	const text = new TextDecoder("utf-8");
	if (e.method === 0) return text.decode(data);
	if (e.method !== 8) return undefined;
	try {
		return text.decode(await inflate(data));
	} catch {
		return undefined;
	}
}

async function inflate(data: Uint8Array): Promise<Uint8Array> {
	const reader = new Blob([data as Uint8Array<ArrayBuffer>])
		.stream()
		.pipeThrough(new DecompressionStream("deflate-raw"))
		.getReader();
	const chunks: Uint8Array[] = [];
	let size = 0;
	while (true) {
		const { done, value } = await reader.read();
		if (done) break;
		size += value.length;
		if (size > PART_MAX) {
			await reader.cancel();
			throw new Error("part too large");
		}
		chunks.push(value);
	}
	const out = new Uint8Array(size);
	let at = 0;
	for (const c of chunks) {
		out.set(c, at);
		at += c.length;
	}
	return out;
}
