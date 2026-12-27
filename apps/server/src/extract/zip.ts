// Reads ZIP files (also Office files and other archives built on them) with zlib alone.
import { inflateRawSync } from "node:zlib";

/** One entry, unpacked. */
export const PART_MAX = 32 * 1024 * 1024;
/** A ZIP's directory that is read at most. */
const DIRECTORY_MAX = 16 * 1024 * 1024;
/** Entries a ZIP's list shows. */
const LIST_MAX = 2000;

interface Entry {
	name: string;
	method: number;
	csize: number;
	usize: number;
	offset: number;
	encrypted: boolean;
}

/** A ZIP file read from disk in pieces: the directory, then single entries. No ZIP64. */
export class Zip {
	/** What all entries read from this ZIP may unpack to together. */
	private budget = PART_MAX * 2;

	private constructor(
		private path: string,
		public entries: Entry[],
	) {}

	static async open(path: string): Promise<Zip | undefined> {
		const file = Bun.file(path);
		const size = file.size;
		const tailLen = Math.min(size, 65_557);
		const tail = new Uint8Array(await file.slice(size - tailLen).arrayBuffer());
		const dv = new DataView(tail.buffer);
		let eocd = tail.length - 22; // the end record; a comment may follow it
		while (eocd >= 0 && dv.getUint32(eocd, true) !== 0x06054b50) eocd--;
		if (eocd < 0) return undefined;
		const count = dv.getUint16(eocd + 10, true);
		const cdSize = dv.getUint32(eocd + 12, true);
		const cdOffset = dv.getUint32(eocd + 16, true);
		if (cdOffset === 0xffffffff || cdSize > DIRECTORY_MAX || cdOffset + cdSize > size)
			return undefined;
		const cd = new Uint8Array(await file.slice(cdOffset, cdOffset + cdSize).arrayBuffer());
		const c = new DataView(cd.buffer);
		const entries: Entry[] = [];
		let p = 0;
		for (let n = 0; n < count && p + 46 <= cd.length && c.getUint32(p, true) === 0x02014b50; n++) {
			const flags = c.getUint16(p + 8, true);
			const nameLen = c.getUint16(p + 28, true);
			const extraLen = c.getUint16(p + 30, true);
			const commentLen = c.getUint16(p + 32, true);
			const name = cd.subarray(p + 46, p + 46 + nameLen);
			entries.push({
				name: new TextDecoder(flags & 0x800 ? "utf-8" : "windows-1252").decode(name),
				method: c.getUint16(p + 10, true),
				csize: c.getUint32(p + 20, true),
				usize: c.getUint32(p + 24, true),
				offset: c.getUint32(p + 42, true),
				encrypted: !!(flags & 1),
			});
			p += 46 + nameLen + extraLen + commentLen;
		}
		return new Zip(path, entries);
	}

	find(name: string) {
		return this.entries.find((e) => e.name === name);
	}

	/** One entry's content; undefined when it can't be read (encrypted, unknown method, too large). */
	async read(e: Entry | string | undefined): Promise<Uint8Array | undefined> {
		const entry = typeof e === "string" ? this.find(e) : e;
		if (
			!entry ||
			entry.encrypted ||
			entry.csize > PART_MAX ||
			entry.usize > PART_MAX ||
			this.budget <= 0
		)
			return undefined;
		const file = Bun.file(this.path);
		const local = new DataView(await file.slice(entry.offset, entry.offset + 30).arrayBuffer());
		if (local.byteLength < 30 || local.getUint32(0, true) !== 0x04034b50) return undefined;
		const start = entry.offset + 30 + local.getUint16(26, true) + local.getUint16(28, true);
		const data = new Uint8Array(await file.slice(start, start + entry.csize).arrayBuffer());
		let out: Uint8Array | undefined;
		if (entry.method === 0) out = data;
		else if (entry.method === 8) {
			try {
				out = new Uint8Array(
					inflateRawSync(data, { maxOutputLength: Math.min(PART_MAX, this.budget) }),
				);
			} catch {
				this.budget -= Math.min(PART_MAX, this.budget); // broken or larger than declared: what was unpacked counts
				return undefined;
			}
		}
		if (out) this.budget -= out.length;
		return out;
	}

	async text(e: Entry | string | undefined): Promise<string | undefined> {
		const b = await this.read(e);
		return b && new TextDecoder("utf-8").decode(b);
	}

	/** The entries as a list: name and size, folders left out. */
	listing(): string {
		const files = this.entries.filter((e) => !e.name.endsWith("/"));
		const lines = files.slice(0, LIST_MAX).map((e) => `${e.name}\t${e.usize}`);
		if (files.length > LIST_MAX) lines.push(`… ${files.length - LIST_MAX} more`);
		return `ZIP archive, ${files.length} file(s):\n${lines.join("\n")}`;
	}
}
