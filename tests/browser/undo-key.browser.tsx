// The app's keys. ⌘Z takes back what the notices on screen offer to, the newest first.

import { SYS } from "@orbis/core/presets";
import { afterEach, expect, test } from "vitest";
import { commands, page, userEvent } from "vitest/browser";
import { cleanup, render } from "vitest-browser-react";
import { App } from "../../packages/ui/src/App";
import { dismissShelf, openShelf } from "../../packages/ui/src/ui/inbox";
import { openSettings } from "../../packages/ui/src/ui/settings-open";
import { AppToaster, notify, undoLast } from "../../packages/ui/src/ui/toasts";
import { workspace } from "./workspace";

afterEach(() => {
	dismissShelf();
	return cleanup();
});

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

test("N is the menu's in an open menu, and writes a note with the inbox panel open", async () => {
	const repo = await workspace();
	const empty = () => repo.live().filter((i) => i.inbox && !i.title).length;
	location.hash = `#/i/${SYS.task}`;
	await render(<App />);
	await page.getByRole("button", { name: /^Filter/ }).click();
	await expect.element(page.getByRole("menuitem").first()).toBeVisible();
	await userEvent.keyboard("n");
	expect(empty()).toBe(0);
	await userEvent.keyboard("{Escape}");
	openShelf();
	await expect.element(page.getByRole("dialog", { name: "Eingang" })).toHaveFocus();
	await userEvent.keyboard("N"); // without Shift, as Caps Lock makes it
	expect(empty()).toBe(1);
});

test("⌘B folds the sidebar, but not below an open dialog", async () => {
	await workspace();
	await render(<App />);
	const folded = () =>
		document.querySelector("[data-sidebar-toggle]")!.getAttribute("aria-expanded") === "false";
	await expect.poll(() => document.querySelector("[data-sidebar-toggle]")).not.toBeNull();
	openSettings();
	const dialog = page.getByRole("dialog");
	await expect.element(dialog).toBeVisible();
	await expect.poll(() => document.activeElement?.closest("[role=dialog]")).toBeTruthy();
	await commands.keys("press", "ControlOrMeta+b");
	expect(folded()).toBe(false);
	await userEvent.keyboard("{Escape}");
	await expect.element(dialog).not.toBeInTheDocument();
	await commands.keys("press", "ControlOrMeta+B");
	await expect.poll(folded).toBe(true);
	await commands.keys("press", "ControlOrMeta+b");
	await expect.poll(folded).toBe(false);
});
