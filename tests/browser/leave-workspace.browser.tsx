// Leaving a workspace takes its copy off this device. What only that copy has is asked about first,
// and the workspace leaves the list before the copy goes: deleting it can reload the page at once.
import { afterEach, expect, test, vi } from "vitest";
import { page } from "vitest/browser";
import { cleanup } from "vitest-browser-react";
import { spaceById } from "../../packages/ui/src/accounts";
import { storageNames } from "../../packages/ui/src/browser";
import { ConfirmHost } from "../../packages/ui/src/ui/feedback";
import { KEYS, readJSON } from "../../packages/ui/src/ui/storage";
import { General } from "../../packages/ui/src/views/settings/General";
import { renderIn, workspace } from "./workspace";

let held: IDBOpenDBRequest;
afterEach(async () => {
	await cleanup();
	localStorage.removeItem(KEYS.leaving);
});

test("changes the server lacks are asked about; then the workspace leaves the list, then its copy goes", async () => {
	const repo = await workspace(false); // never connected: its setup waits for the server
	expect(repo.status.pending).toBeGreaterThan(0);
	const sent = vi
		.spyOn(window, "fetch")
		.mockImplementation(() => Promise.resolve(Response.json({ ok: true })));
	// the test stays on the page: the copy the app has open reloads nothing, and one held open here,
	// which tells what the list says when the copy is to go, is never let go
	localStorage.setItem(KEYS.leaving, "test");
	const listed: unknown[] = [];
	held = indexedDB.open(storageNames("ws").replica);
	await new Promise((opened) => {
		held.onsuccess = opened;
	});
	held.result.onversionchange = () => listed.push(readJSON(KEYS.spaces, null));
	await renderIn(
		repo,
		<>
			<General space={spaceById("ws")!} />
			<ConfirmHost />
		</>,
		"ws",
	);
	const leave = page.getByRole("button", { name: "Workspace verlassen" });
	const dialog = page.getByRole("dialog", { name: "Nicht abgeglichene Änderungen" });
	await leave.click();
	await dialog.getByRole("button", { name: "Abbrechen" }).click();
	expect(sent).not.toHaveBeenCalled();

	await leave.click();
	await dialog.getByRole("button", { name: "Trotzdem verlassen" }).click();
	await expect.poll(() => listed).toEqual([[]]);
	expect(sent.mock.calls.map(([url, init]) => [url, init?.method])).toEqual([
		[`${location.origin}/api/workspaces/ws/members/u-test`, "DELETE"],
	]);
});
