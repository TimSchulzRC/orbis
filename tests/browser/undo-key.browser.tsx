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

test("leaves an agent's step to the button of its notice", async () => {
	await render(<AppToaster />);
	const undone: string[] = [];
	notify.undo("mine", () => undone.push("mine"));
	notify.undo("the agent's", () => undone.push("agent"), "step");
	await expect.element(page.getByText("the agent's", { exact: true })).toBeVisible();
	expect(undoLast()).toBe(true);
	expect(undoLast()).toBe(false);
	expect(undone).toEqual(["mine"]);
	await page.getByRole("button", { name: "Rückgängig" }).first().click();
	expect(undone).toEqual(["mine", "agent"]);
});
