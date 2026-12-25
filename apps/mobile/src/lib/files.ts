// Files opened on this phone, kept in the cache by workspace and content: opening one again needs no
// server. iOS may empty the cache; signing out of a server removes its files.

import { Directory, File, Paths } from "expo-file-system";

const root = (space: string) => new Directory(Paths.cache, "files", space);

export interface Access {
	base: string;
	headers: Record<string, string>;
}

/** The original as a local file: from the cache, else from the server. Rejects without either. */
export async function localFile(
	space: string,
	file: { hash: string; name: string },
	access: Access | null,
): Promise<string> {
	const dir = new Directory(root(space), file.hash);
	const target = new File(dir, file.name.replace(/[/\\:]/g, "_"));
	if (target.exists) return target.uri;
	if (!access) throw new Error("signed out");
	dir.create({ intermediates: true, idempotent: true });
	// under another name until it is whole: a download cut off never counts as the file
	const part = new File(dir, "part");
	await File.downloadFileAsync(`${access.base}/blobs/${file.hash}`, part, {
		headers: access.headers,
		idempotent: true,
	});
	await part.move(target);
	return target.uri;
}

export function forgetFiles(space: string) {
	const dir = root(space);
	if (dir.exists) dir.delete();
}
