// The sidebar shows a workspace's icon before its name, chosen in the workspace's settings, else a
// default one. With the mouse anywhere on the row but its buttons the chevron takes its place.

import { SETTINGS_ID } from "@orbis/core/model";
import { afterEach, expect, test } from "vitest";
import { page, userEvent } from "vitest/browser";
import { cleanup, render } from "vitest-browser-react";
import type { Space } from "../../packages/ui/src/accounts";
import { ScopeContext } from "../../packages/ui/src/scope";
import { SpaceTree } from "../../packages/ui/src/ui/SpaceTree";
import { openSpaceSettings } from "../../packages/ui/src/ui/settings-open";
import { SettingsHost } from "../../packages/ui/src/views/Settings";
import { noFiles, workspace } from "./workspace";

afterEach(() => cleanup());

async function setup() {
	const repo = await workspace(false);
	await render(
		<ScopeContext.Provider value={{ id: "ws", repo, files: noFiles }}>
			<div style={{ width: 256 }}>
				<SpaceTree space={{ id: "ws", name: "Personal" } as Space} />
			</div>
			<SettingsHost />
		</ScopeContext.Provider>,
	);
	const fold = page.getByRole("button", { name: "Personal", exact: true });
	const svg = (name: string) =>
		page.elementLocator(fold.element().querySelector(`.lucide-${name}`)!);
	return { repo, fold, svg };
}

test("the icon gives way to the chevron with the mouse on the row, not on its buttons", async () => {
	const { fold, svg } = await setup();
	await expect.element(svg("layers")).toBeVisible();
	await expect.element(svg("chevron-right")).not.toBeVisible();
	await userEvent.hover(page.elementLocator(fold.element().querySelector("[data-space-divider]")!));
	await expect.element(svg("chevron-right")).toBeVisible();
	await expect.element(svg("layers")).not.toBeVisible();
	await userEvent.hover(page.getByRole("button", { name: "Aktionen für Personal" }));
	await expect.element(svg("layers")).toBeVisible();
	await expect.element(svg("chevron-right")).not.toBeVisible();
});

test("an icon chosen in the settings shows in the sidebar", async () => {
	const { repo } = await setup();
	openSpaceSettings("ws");
	await page.getByRole("button", { name: "Symbol", exact: true }).click();
	await page.getByRole("button", { name: "rocket", exact: true }).click();
	await expect.poll(() => repo.get(SETTINGS_ID)!.settings!.icon).toBe("rocket");
	await expect
		.poll(() => document.querySelector("[data-space-icon] .lucide-rocket"))
		.not.toBeNull();
});
