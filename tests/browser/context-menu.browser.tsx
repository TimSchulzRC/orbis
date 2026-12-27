// A right click opens the "…" menu of a row at the mouse, with the same entries; the "…" button
// still opens it below itself.
import { afterEach, expect, test, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { cleanup, render } from "vitest-browser-react";
import { MenuItem, MoreMenu, useContextMenu } from "../../packages/ui/src/ui/primitives";

const onTrash = vi.fn();
function Row({ title = "Website relaunch", extra }: { title?: string; extra?: string }) {
	const menu = useContextMenu();
	return (
		// biome-ignore lint/a11y/noStaticElementInteractions: the right click is a mouse shortcut; the "…" button in the row is the way for keyboards
		<div
			onContextMenu={menu.onContextMenu}
			style={{ display: "flex", gap: 8, width: 320, padding: "0 40px" }}
		>
			<span style={{ flex: 1 }}>{title}</span>
			<MoreMenu menu={menu}>
				{(close) => (
					<>
						{extra && <MenuItem onClick={close}>{extra}</MenuItem>}
						<MenuItem
							danger
							icon={<span aria-hidden>PS</span>} // as a person's initials
							onClick={() => {
								close();
								onTrash();
							}}
						>
							Move to trash
						</MenuItem>
					</>
				)}
			</MoreMenu>
		</div>
	);
}
afterEach(() => {
	cleanup();
	onTrash.mockClear();
});

test("a right click opens the menu at the mouse, its entries work", async () => {
	await render(<Row />);
	await page.getByText("Website relaunch").click({ button: "right" });
	const entry = page.getByRole("button", { name: "Move to trash" });
	await expect.element(entry).toBeVisible();
	// at the mouse: left of the "…" button, below the text
	const text = page.getByText("Website relaunch").element().getBoundingClientRect();
	const menu = document.querySelector("[data-popover]")!.getBoundingClientRect();
	expect(menu.left).toBeLessThan(text.right);
	await entry.click();
	expect(onTrash).toHaveBeenCalledOnce();
	await expect.element(entry).not.toBeInTheDocument();
});

test("the … button still opens it", async () => {
	await render(<Row />);
	await page.getByRole("button", { name: "Mehr" }).click();
	await expect.element(page.getByRole("button", { name: "Move to trash" })).toBeVisible();
});

test("the … button opens it again while it still fades out", async () => {
	await render(
		<>
			<style>{"[data-popover] { animation-duration: 10s !important }"}</style>
			<Row />
		</>,
	);
	const more = page.getByRole("button", { name: "Mehr" });
	await more.click();
	const entry = page.getByRole("button", { name: "Move to trash" });
	await entry.click();
	const button = more.element() as HTMLElement;
	expect(document.querySelector('[data-popover][data-state="closed"]')).not.toBeNull();
	// at once, before the mouse could get there
	button.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
	button.click();
	await new Promise((r) => setTimeout(r, 300));
	expect(document.querySelector('[data-popover][data-state="open"]')).not.toBeNull();
	await expect.element(entry).toBeVisible();
});

test("a right click on the next row opens its menu, while the first one fades out", async () => {
	await render(
		<div style={{ paddingTop: 40 }}>
			<Row title="Small systems" />
			<Row extra="Make main place" title="Why offline" />
		</div>,
	);
	// the menu opens right of the mouse; the "…" button sits right of the text
	const first = page.getByText("Small systems");
	const { width } = first.element().getBoundingClientRect();
	await first.click({ button: "right", position: { x: width - 5, y: 8 } });
	await expect.element(page.getByRole("button", { name: "Move to trash" })).toBeVisible();
	// left of that, right below: where the fading menu would sit if it went back to its "…" button
	await page.getByText("Why offline").click({ button: "right", position: { x: width - 45, y: 8 } });
	await expect.element(page.getByRole("button", { name: "Make main place" })).toBeVisible();
});

test("the arrow keys and first letters move through a menu", async () => {
	await render(<Row extra="Pin to sidebar" />);
	const more = page.getByRole("button", { name: "Mehr" });
	const pin = page.getByRole("button", { name: "Pin to sidebar" });
	const trash = page.getByRole("button", { name: "Move to trash" });
	await more.click();
	await userEvent.keyboard("{ArrowDown}");
	await expect.element(pin).toHaveFocus();
	await userEvent.keyboard("{ArrowDown}");
	await expect.element(trash).toHaveFocus();
	await userEvent.keyboard("{ArrowDown}");
	await expect.element(pin).toHaveFocus();
	await userEvent.keyboard("mo{Enter}");
	expect(onTrash).toHaveBeenCalledOnce();
	await expect.element(more).toHaveFocus();
});
