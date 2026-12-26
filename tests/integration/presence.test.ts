// Who is where, between devices on a real server: told to the other members while it lasts, kept
// nowhere.
import { Database } from "bun:sqlite";
import { afterAll, expect, setDefaultTimeout, test } from "bun:test";
import { join } from "node:path";
import { PEOPLE_ID } from "@orbis/core/model";
import type { Repo, SyncSocket } from "@orbis/sync";
import { removeTempDirs, tempDir } from "../support/helpers";
import { memoryStorage, startDevice } from "../support/replica";
import { bootServer, json, newWorkspace, post, signUp, workspaceDirs } from "../support/server";

setDefaultTimeout(30_000);

const dir = tempDir("orbis-presence-");
const { url, proc } = await bootServer({ ORBIS_DATA: dir });
afterAll(async () => {
	proc.kill();
	await proc.exited;
	removeTempDirs();
});

async function until(ok: () => boolean, what: string) {
	for (let i = 0; i < 500 && !ok(); i++) await Bun.sleep(20);
	if (!ok()) throw new Error(`not seen: ${what}`);
}

/** Who a device sees at an entry, with the anchor of what they have selected. */
const seen = (device: Repo, doc: string) =>
	device.peers.on(doc).map((p) => [p.who.name, p.at.sel?.anchor ?? null]);

test("members see each other come, move and leave; nothing of it is stored", async () => {
	const ada = await signUp(url, "ada@example.org");
	const { id: ws } = await newWorkspace(url, ada.token);
	const { code } = await json(post(url, `/api/workspaces/${ws}/invites`, {}, ada.token));
	const ben = await signUp(url, "ben@example.org", code);

	const device = async (token: string) => {
		let socket!: WebSocket;
		const memory = memoryStorage();
		const repo = await startDevice(memory.storage, () => {
			socket = new WebSocket(`${url.replace("http", "ws")}/w/${ws}/sync`, [
				"orbis",
				`auth.${token}`,
			]);
			return socket as unknown as SyncSocket;
		});
		await until(() => repo.status.synced, "the first sync");
		return { repo, memory, drop: () => socket.close() };
	};
	const adas = await device(ada.token);
	const bens = await device(ben.token);
	const rows = () => {
		const db = new Database(join(workspaceDirs(dir)[0]!, "orbis.db"), { readonly: true });
		const n = db.query("SELECT COUNT(*) AS n FROM updates").get();
		db.close();
		return n;
	};
	const before = rows();

	// come and move: the text somebody writes in counts before the page they have open
	adas.repo.peers.open("n1");
	await until(() => seen(bens.repo, "n1").length > 0, "Ada on the page");
	expect(seen(bens.repo, "n1")).toEqual([["ada", null]]);
	adas.repo.peers.write("n1", () => ({ anchor: "AA==", head: "AQ==" }));
	await until(() => seen(bens.repo, "n1")[0]?.[1] === "AA==", "Ada's selection");

	// her second device on the same page does not see her as somebody else
	const adas2 = await device(ada.token);
	adas2.repo.peers.open("n1");
	bens.repo.peers.open("n1");
	await until(() => seen(adas2.repo, "n1").length > 0, "Ben on the page");
	expect(seen(adas2.repo, "n1")).toEqual([["ben", null]]);
	// and Ben sees her once, where she writes
	await Bun.sleep(200);
	expect(seen(bens.repo, "n1")).toEqual([["ada", "AA=="]]);

	// one who joins later is told where the others already are
	const bens2 = await device(ben.token);
	await until(() => seen(bens2.repo, "n1").length > 0, "Ada for a later device");

	// too long to be a position: not passed on
	adas.repo.peers.write("n1", () => ({ anchor: "A".repeat(5000), head: "" }));
	await Bun.sleep(200);
	expect(seen(bens.repo, "n1")).toEqual([["ada", "AA=="]]);

	// gone with the connection
	adas2.repo.peers.close("n1");
	adas.repo.peers.stopWriting("n1");
	adas.repo.peers.close("n1");
	await until(() => !seen(bens.repo, "n1").length, "Ada left the page");
	bens.drop();
	await until(() => !adas.repo.peers.on("n1").length, "Ben's connection closed");

	expect(rows()).toEqual(before);
	expect(adas.repo.status.pending).toBe(0);
	expect(adas.memory.rows.filter((r) => r.d !== PEOPLE_ID)).toEqual([]);
});
