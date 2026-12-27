// Where a device keeps file contents by their hash: files in the browser's private file system,
// or IndexedDB where that can't be written.

import type { IDBPDatabase } from "idb";

export interface BlobStore {
	get(hash: string): Promise<Blob | undefined>;
	put(hash: string, blob: Blob): Promise<void>;
	delete(hash: string): Promise<void>;
	hashes(): Promise<string[]>;
}

/** The store called `name`, or the object store "blobs" of `db`. */
export const openBlobStore = async (name: string, db: IDBPDatabase): Promise<BlobStore> =>
	(await fileSystemStore(name)) ?? {
		get: (h) => db.get("blobs", h),
		put: async (h, b) => void (await db.put("blobs", b, h)),
		delete: (h) => db.delete("blobs", h),
		hashes: async () => (await db.getAllKeys("blobs")).map(String),
	};

async function fileSystemStore(name: string): Promise<BlobStore | undefined> {
	try {
		const root = await navigator.storage?.getDirectory?.();
		if (!root) return undefined;
		const dir = await root.getDirectoryHandle(name, { create: true });
		const probe = await dir.getFileHandle(".probe", { create: true });
		if (typeof probe.createWritable !== "function") return undefined;
		return {
			async get(h) {
				try {
					return await (await dir.getFileHandle(h)).getFile();
				} catch {
					return;
				}
			},
			async put(h, blob) {
				const w = await (await dir.getFileHandle(h, { create: true })).createWritable();
				await w.write(blob);
				await w.close();
			},
			async delete(h) {
				await dir.removeEntry(h).catch(() => {
					// already gone
				});
			},
			async hashes() {
				const out: string[] = [];
				for await (const file of dir.keys()) if (!file.startsWith(".")) out.push(file);
				return out;
			},
		};
	} catch {
		return undefined;
	}
}
