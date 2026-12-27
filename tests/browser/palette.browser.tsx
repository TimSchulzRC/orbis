// The command palette: one dialog, its field focused; it finds pages as one types; Esc closes it.
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { commands, page } from "vitest/browser";
import { cleanup, render } from "vitest-browser-react";
import { PaletteHost } from "../../packages/ui/src/ui/CommandPalette";
import { openPalette } from "../../packages/ui/src/ui/palette-open";
import { workspace } from "./workspace";

beforeEach(async () => {
	await workspace();
	await render(
		<>
			<button onClick={() => openPalette()} type="button">
				Suche
			</button>
			<PaletteHost />
		</>,
	);
});
afterEach(() => cleanup());

const dialog = page.getByRole("dialog");
const field = dialog.getByRole("textbox");
const hit = dialog.getByText(/Relaunch/).first();
const gone = () => vi.waitFor(() => expect(document.querySelector("[role=dialog]")).toBeNull());

test("one dialog with its field focused; typing finds the page", async () => {
	openPalette();
	await expect.element(field).toHaveFocus();
	expect(document.querySelectorAll("[role=dialog]")).toHaveLength(1);
	await commands.keys("type", "relaunch");
	await expect.element(hit).toBeVisible();
});

test("opened with a query (a tag, an old search link), it shows its hits right away", async () => {
	openPalette("relaunch");
	await expect.element(field).toHaveValue("relaunch");
	await expect.element(hit).toBeVisible();
});

test("Esc closes it: it fades out, then the focus is back where it was", async () => {
	const opener = page.getByRole("button", { name: "Suche" });
	await opener.click();
	await expect.element(field).toHaveFocus();
	await commands.keys("press", "Escape");
	await gone();
	await expect.element(opener).toHaveFocus();
});

test("opened again while it fades out, it lies above the backdrop and starts empty", async () => {
	// right away, and at the moment the backdrop's fade is over
	for (const backdropGone of [false, true]) {
		openPalette("relaunch");
		await expect.element(field).toHaveValue("relaunch");
		await expect.element(field).toHaveFocus();
		await commands.keys("press", "Escape");
		const backdrop = document.querySelector("[data-slot=dialog-overlay][data-state=closed]");
		if (backdropGone) {
			for (const fade of backdrop?.getAnimations() ?? []) fade.finish();
			await vi.waitFor(() => expect(backdrop?.isConnected).toBeFalsy());
		}
		openPalette();
		await expect.element(field).toHaveValue("");
		await expect.element(field).toHaveFocus();
		const box = field.element().getBoundingClientRect();
		expect(document.elementFromPoint(box.x + 20, box.y + 20)).toBe(field.element());
		await commands.keys("press", "Escape");
		await gone();
	}
});
