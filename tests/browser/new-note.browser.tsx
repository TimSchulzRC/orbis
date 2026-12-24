// A new note: the pen in the tray and the one in the inbox's head open the inbox panel at a new empty
// note, the caret in its title. Left empty, it goes when the panel closes or moves on to another entry.

import type { Repo } from "@orbis/sync";
import { afterEach, beforeEach, expect, test } from "vitest";
import { commands, page } from "vitest/browser";
import { cleanup, render } from "vitest-browser-react";
import { dismissShelf } from "../../packages/ui/src/ui/inbox";
import { Tray } from "../../packages/ui/src/ui/Tray";
import { workspace } from "./workspace";

let repo: Repo;
beforeEach(async () => {
	localStorage.removeItem("orbis.inbox.sorted");
	repo = await workspace();
	await render(
		<div className="fixed inset-x-0 bottom-0">
			<Tray desktop />
		</div>,
	);
});
afterEach(() => {
	dismissShelf();
	return cleanup();
});

const panel = () => page.getByRole("dialog", { name: "Eingang" });
const titleField = () => panel().getByRole("textbox", { name: "Titel" });
const found = (title: string) => repo.live().find((i) => i.title === title);
// the panel opens before it in the page, with a pen of its own in its head
const trayPen = () => page.getByRole("button", { name: "Neue Notiz" }).last();
const open = async () => {
	await trayPen().click();
	await expect.element(titleField()).toHaveFocus();
	await expect.element(titleField()).toHaveValue("");
};

test("the tray's button opens the inbox at a new note; written in, it stays in the inbox", async () => {
	await open();
	await commands.keys("type", "Call with Lena");
	await commands.keys("press", "Enter");
	await expect.poll(() => document.querySelector("article .cm-editor.cm-focused")).not.toBeNull();
	await commands.keys("type", "The meeting moves");
	await panel().getByRole("button", { name: "Schließen" }).click();
	await expect.element(panel()).not.toBeInTheDocument();
	await expect.poll(() => found("Call with Lena")?.body).toBe("The meeting moves");
	const note = found("Call with Lena")!;
	expect(note.place).toBeUndefined();
	expect(note.type).toBeNull();
});

test("left empty, the note goes when the panel closes", async () => {
	const before = repo.live().length;
	await open();
	expect(repo.live().length).toBe(before + 1);
	await commands.keys("press", "Escape");
	await commands.keys("press", "Escape");
	await expect.element(panel()).not.toBeInTheDocument();
	await expect.poll(() => repo.live().length).toBe(before);
});

test("the pen in the inbox's head starts a new note; on to another entry, the empty one goes", async () => {
	const before = repo.live().length;
	await page.getByRole("button", { name: /^Eingang: / }).click();
	await panel().getByRole("button", { name: "Neue Notiz" }).click();
	await expect.element(titleField()).toHaveFocus();
	await expect.element(titleField()).toHaveValue("");
	// it heads the list
	const first = document.querySelector("[data-row]")!;
	expect(
		first.getAttribute("aria-current") ??
			first.querySelector("[aria-current]")?.getAttribute("aria-current"),
	).toBe("true");
	expect(repo.live().length).toBe(before + 1);
	document.querySelectorAll<HTMLElement>("[data-row] button")[1]!.click();
	await expect.element(titleField()).not.toHaveValue("");
	await expect.poll(() => repo.live().length).toBe(before);
});

test("clicked again while the new note is still empty, the same note stays open", async () => {
	const before = repo.live().length;
	await open();
	const shown = () => document.querySelector("[data-row]")?.getAttribute("data-row");
	const first = shown();
	// the tray's button, then the one in the inbox's head
	await trayPen().click();
	await panel().getByRole("button", { name: "Neue Notiz" }).click();
	await expect.element(titleField()).toHaveFocus();
	expect(shown()).toBe(first);
	expect(repo.live().length).toBe(before + 1);
	// written in, the next click starts another
	await commands.keys("type", "First");
	await panel().getByRole("button", { name: "Neue Notiz" }).click();
	await expect.element(titleField()).toHaveValue("");
	expect(repo.live().length).toBe(before + 2);
});

test("pinned empty, the note stays: the panel moves on, the note is in the sidebar", async () => {
	const before = repo.live().length;
	await open();
	await commands.keys("press", "Escape"); // out of the title: the keys are the panel's
	await commands.keys("press", "a");
	await expect.poll(() => repo.live().find((i) => i.pinned && !i.title)).toBeTruthy();
	await panel().getByRole("button", { name: "Schließen" }).click();
	await expect.element(panel()).not.toBeInTheDocument();
	await new Promise((r) => setTimeout(r, 50));
	expect(repo.live().length).toBe(before + 1);
});
