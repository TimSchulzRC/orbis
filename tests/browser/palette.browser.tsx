// The command palette: one dialog, its field focused; it finds pages as one types; Esc closes it.
import { useState } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { commands, page } from "vitest/browser";
import { cleanup, render } from "vitest-browser-react";
import { CommandPalette } from "../../packages/ui/src/ui/CommandPalette";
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
	cleanup();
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
	const [query, setQuery] = useState<string | null>(null);
	return (
		<>
			<button onClick={() => setQuery("")} type="button">
				Suche
			</button>
			<CommandPalette onClose={() => setQuery(null)} query={query} />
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
