// ⌘Z takes back what the notices on screen offer to, the newest first.

import { afterEach, expect, test } from "vitest";
import { page } from "vitest/browser";
import { cleanup, render } from "vitest-browser-react";
import { AppToaster, notify, undoLast } from "../../packages/ui/src/ui/toasts";

afterEach(() => cleanup());

test("undoes the newest step first and only what a notice still offers", async () => {
	await render(<AppToaster />);
	const undone: string[] = [];
	for (const step of ["first", "second", "third"]) notify.undo(step, () => undone.push(step));
	await expect.element(page.getByText("third", { exact: true })).toBeVisible();
	// by its button: the key goes on with the one before
	await page.getByRole("button", { name: "Rückgängig" }).first().click();
	expect(undoLast()).toBe(true);
	expect(undoLast()).toBe(true);
	expect(undone).toEqual(["third", "second", "first"]);
	expect(undoLast()).toBe(false);
});
