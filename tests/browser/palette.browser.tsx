// The command palette: one dialog, its field focused; it finds pages as one types; Esc closes it.
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { commands, page } from "vitest/browser";
import { cleanup, render } from "vitest-browser-react";
import { CommandPalette, PaletteHost } from "../../packages/ui/src/ui/CommandPalette";
import { openPalette } from "../../packages/ui/src/ui/palette-open";
import { workspace } from "./workspace";

const onClose = vi.fn();
beforeEach(async () => {
	await workspace();
	onClose.mockClear();
	await render(<CommandPalette onClose={onClose} query="" />);
});
afterEach(() => cleanup());

test("one dialog with its field focused; typing finds the page", async () => {
	expect(document.querySelectorAll("[role=dialog]")).toHaveLength(1);
	await expect.element(page.getByRole("dialog").getByRole("textbox")).toHaveFocus();
	await commands.keys("type", "relaunch");
	await expect
		.element(
			page
				.getByRole("dialog")
				.getByText(/Relaunch/)
				.first(),
		)
		.toBeVisible();
});

test("Esc closes it", async () => {
	await expect.element(page.getByRole("dialog").getByRole("textbox")).toHaveFocus();
	await commands.keys("press", "Escape");
	expect(onClose).toHaveBeenCalled();
});

test("opened with a query (a tag, an old search link), it shows its hits right away", async () => {
	await cleanup();
	await render(<CommandPalette onClose={onClose} query="relaunch" />);
	await expect.element(page.getByRole("dialog").getByRole("textbox")).toHaveValue("relaunch");
	await expect
		.element(
			page
				.getByRole("dialog")
				.getByText(/Relaunch/)
				.first(),
		)
		.toBeVisible();
});

function Page() {
	return (
		<>
			<button onClick={() => openPalette()} type="button">
				Suche
			</button>
			<PaletteHost />
		</>
	);
}

test("it fades out, then the focus is back where it was", async () => {
	await cleanup();
	await render(<Page />);
	const opener = page.getByRole("button", { name: "Suche" });
	await opener.click();
	await expect.element(page.getByRole("dialog").getByRole("textbox")).toHaveFocus();
	await commands.keys("press", "Escape");
	await vi.waitFor(() => expect(document.querySelector("[role=dialog]")).toBeNull());
	await expect.element(opener).toHaveFocus();
});

test("opened again while it fades out, it lies above the backdrop and starts empty", async () => {
	await cleanup();
	await render(<PaletteHost />);
	const field = page.getByRole("dialog").getByRole("textbox");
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
		await vi.waitFor(() => expect(document.querySelector("[role=dialog]")).toBeNull());
	}
});
