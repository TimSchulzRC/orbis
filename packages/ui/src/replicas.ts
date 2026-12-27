// The copies of the workspaces on this device: opened when first asked for, set up the first time,
// deleted when they leave it.

import { type ExampleFile, exampleFiles, fileFacts, writeExamples } from "@orbis/core/examples";
import { type FileMeta, SETTINGS_ID } from "@orbis/core/model";
import { runSetup } from "@orbis/core/setup";
import { Repo } from "@orbis/sync";
import { openDB } from "idb";
import { browserHost, type SpaceLink, storageNames } from "./browser";
import { DeviceFiles } from "./files";
import { getLang } from "./i18n";

export interface Replica {
	repo: Repo;
	files: DeviceFiles;
}

const open = new Map<string, Replica>();

/** The replica of workspace `id`; `link` says how to reach its server when it is not open yet. */
export function openReplica(id: string, link: () => SpaceLink): Replica {
	let entry = open.get(id);
	if (!entry) {
		const spaceLink = link();
		const repo = new Repo(browserHost(spaceLink));
		entry = { repo, files: new DeviceFiles(repo, spaceLink) };
		open.set(id, entry);
		setUpWhenEmpty(id, entry);
		repo.init().catch((e) => console.error("could not open local storage", e));
	}
	return entry;
}

/** Pending local changes while the server is reachable, in any open workspace. */
export function unsynced(): boolean {
	return [...open.values()].some(({ repo }) => repo.status.pending > 0 && repo.status.online);
}

/**
 * How many changes and files of workspace `id` only this device has. Read from its storage: that also
 * has those of other tabs, and needs neither the workspace open nor its server.
 */
export async function onlyHere(id: string): Promise<number> {
	const names = storageNames(id);
	const stored = new Set((await indexedDB.databases()).map((db) => db.name));
	const count = async (name: string, store: string) => {
		if (!stored.has(name)) return 0; // opening it would make it
		const db = await openDB(name);
		try {
			return await db.count(store);
		} finally {
			db.close();
		}
	};
	const [changes, files] = await Promise.all([
		count(names.replica, "outbox"),
		count(names.files, "uploads"),
	]);
	// more in memory than stored: the storage took no more
	return Math.max(changes, open.get(id)?.repo.status.pending ?? 0) + files;
}

/** Workspaces created on this device and not set up yet; value: with examples. */
const created = new Map<string, boolean>();
export const setUpAsNew = (id: string, examples: boolean) => void created.set(id, examples);

/**
 * One created here is set up as soon as its storage is open; any other (made by the server or an
 * agent) only once it is in sync and still has no settings, so it isn't set up twice.
 */
function setUpWhenEmpty(id: string, { repo, files }: Replica) {
	const off = repo.subscribe(() => {
		if (repo.get(SETTINGS_ID)) return void off();
		const examples = created.get(id);
		if (!repo.status.loaded || (examples === undefined && !repo.status.synced)) return;
		off();
		created.delete(id);
		void setUp(repo, files, examples ?? false);
	});
}

async function setUp(repo: Repo, files: DeviceFiles, examples: boolean) {
	const lang = getLang();
	// the files first (stored here, uploaded later), then everything in one go
	const metas: Partial<Record<ExampleFile["key"], FileMeta>> = {};
	if (examples)
		for (const f of exampleFiles(lang)) {
			const meta = await files.prepare(new Blob([f.bytes], { type: f.mime }), f.name);
			metas[f.key] = { ...fileFacts(f, meta.hash), ...meta };
		}
	// set up meanwhile by another device: the examples chosen here still come (they skip what is there)
	if (!repo.get(SETTINGS_ID)) runSetup(repo.writer, lang, repo.origin);
	if (examples) writeExamples(repo.writer, lang, metas);
}

/** Deletes the copy of workspace `id` with its files. An open one reloads the page (browser.ts). */
export async function deleteReplica(id: string) {
	const names = storageNames(id);
	open.delete(id);
	await deleteDatabase(names.files);
	const root = await navigator.storage?.getDirectory?.().catch(() => undefined);
	await root?.removeEntry(names.blobs, { recursive: true }).catch(() => {
		// no stored files to remove
	});
	// last: the page reloads on it, and nothing would remove the rest later
	await deleteDatabase(names.replica);
}

const deleteDatabase = (name: string) =>
	new Promise<void>((resolve, reject) => {
		const request = indexedDB.deleteDatabase(name);
		request.onsuccess = () => resolve();
		request.onerror = () => reject(request.error);
	});
