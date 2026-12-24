// A workspace in memory for component tests: the replica the interface reads and writes, set up
// in German with the examples, never connected to a server.

import { writeExamples } from "@orbis/core/examples";
import { runSetup } from "@orbis/core/setup";
import { type ReplicaStorage, Repo, type SyncSocket } from "@orbis/sync";
import { createElement, type ReactNode } from "react";
import { render } from "vitest-browser-react";
import { type DeviceFiles, setFiles } from "../../packages/ui/src/files";
import { setRepo } from "../../packages/ui/src/repo";
import { ScopeContext } from "../../packages/ui/src/scope";

/** For callbacks a test does not care about. */
export const noop = () => undefined;
const done = () => Promise.resolve();

const storage: ReplicaStorage = {
	open: done,
	load: async () => ({ rows: [], outbox: [] }),
	compact: done,
	write: done,
	outbox: async () => [],
	drop: done,
	serverId: async () => undefined,
	destroy: done,
};

/** No file contents on this "device": every file counts as missing, nothing is fetched. */
export const noFiles = new Proxy(
	{
		subscribe: () => noop,
		getVersion: () => 0,
		isMissing: () => true,
		status: { uploading: 0 },
	} as Record<string, unknown>,
	{
		get: (t, k) => t[k as string] ?? (async () => undefined),
	},
) as unknown as DeviceFiles;

/** A connection that never opens. */
export const offline = (): SyncSocket => ({
	readyState: 0,
	send: noop,
	close: noop,
	onopen: null,
	onmessage: null,
	onclose: null,
	onerror: null,
});

/** A fresh workspace, set as the one the interface works on. */
export async function workspace(examples = true) {
	const repo = new Repo({
		storage,
		device: "test",
		connect: offline,
		post: async () => null,
		askOtherServer: async () => null,
		confirmDiscard: async () => false,
		tooNew: noop,
		reload: noop,
	});
	await repo.init();
	runSetup(repo.writer, "de", ["project", "task"], repo.origin);
	if (examples) writeExamples(repo.writer, "de", {});
	setRepo(repo);
	setFiles(noFiles);
	return repo;
}

/** Shows `ui` as a part of the workspace `repo` with this id. */
export const renderIn = (repo: Repo, ui: ReactNode, id = "w1") =>
	render(createElement(ScopeContext.Provider, { value: { id, repo, files: noFiles } }, ui));
