// Parts whose code loads after the start (ui/later.tsx).

import { type ReactNode, useEffect, useLayoutEffect, useState } from "react";
import { afterEach, expect, test } from "vitest";
import { page } from "vitest/browser";
import { cleanup, render } from "vitest-browser-react";
import { PageBoundary } from "../../packages/ui/src/ui/ErrorBoundary";
import { later } from "../../packages/ui/src/ui/later";
import { AppToaster } from "../../packages/ui/src/ui/toasts";

afterEach(() => cleanup());

test("a part whose code doesn't load says so, and opening it again tries once more", async () => {
	let offline = true;
	const load = () =>
		offline ? Promise.reject(new Error("offline")) : Promise.resolve(() => <p>The part</p>);
	const Part = later(load);
	const Page = later(load, { page: true });
	await render(<AppToaster />);

	const dialog = await render(<Part />);
	await expect.element(page.getByRole("button", { name: "Neu laden" })).toBeVisible();
	await dialog.unmount();
	const broken = await render(
		<PageBoundary>
			<Page />
		</PageBoundary>,
	);
	await expect
		.element(page.getByText("Diese Seite konnte nicht angezeigt werden").last())
		.toBeVisible();
	await expect.element(broken.getByText("offline")).toBeVisible();

	offline = false;
	await render(<Part />);
	await expect.element(page.getByText("The part")).toBeVisible();
});

test("a dialog whose code doesn't load closes, so opening it again tries once more", async () => {
	let offline = true;
	const screen = await render(null);
	const Dialog = later(
		() => (offline ? Promise.reject(new Error("offline")) : Promise.resolve(() => <p>Settings</p>)),
		{ failed: () => void screen.rerender(null) },
	);
	await render(<AppToaster />);
	await screen.rerender(<Dialog />);
	await expect.element(page.getByRole("button", { name: "Neu laden" }).last()).toBeVisible();
	offline = false;
	await screen.rerender(<Dialog />);
	await expect.element(page.getByText("Settings")).toBeVisible();
});

/** Draws `children` a moment later, as render() leaves no time between drawing and the effects. */
function DrawnLater({ children, onDrawn }: { children: ReactNode; onDrawn: () => void }) {
	const [open, setOpen] = useState(false);
	useEffect(() => void setTimeout(() => setOpen(true), 50), []);
	useLayoutEffect(() => {
		if (open) onDrawn();
	}, [open, onDrawn]);
	return open && children;
}

test("a part whose code comes just after the page is drawn shows", async () => {
	const code = Promise.withResolvers<() => ReactNode>();
	const Part = later(() => code.promise);
	void Part.ahead();
	await render(
		<DrawnLater onDrawn={() => code.resolve(() => <p>The part</p>)}>
			<Part />
		</DrawnLater>,
	);
	await expect.element(page.getByText("The part")).toBeVisible();
});
