// Parts whose code loads after the start (ui/later.tsx).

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
