// The status button with a new version of the desktop app: hovering it shows what the update
// changes, release by release; a click still updates. Afterwards the settings list it. Saving a
// change does not move the button.

import { afterEach, expect, test, vi } from "vitest";
import { page } from "vitest/browser";
import { cleanup, render } from "vitest-browser-react";
import { setLang } from "../../packages/ui/src/i18n";
import { repo } from "../../packages/ui/src/repo";
import { StatusButton } from "../../packages/ui/src/ui/StatusButton";
import { setInstalledChanges, setUpdate } from "../../packages/ui/src/update";
import { AboutSection } from "../../packages/ui/src/views/Settings";

afterEach(() => {
	cleanup();
	setUpdate("none");
	setInstalledChanges([]);
	vi.restoreAllMocks();
	Object.assign(repo.status, { online: false, synced: false });
});

test("hovering the update button lists what the update brings", async () => {
	setLang("de");
	// online and caught up: otherwise the button shows that first
	Object.assign(repo.status, { online: true, synced: true });
	let applied = 0;
	setUpdate("ready", () => applied++, {
		page: "https://example.org/releases/v0.0.1-nightly.20261208.1",
		changes: [
			{
				version: "0.0.1-nightly.20261208.1",
				items: ["Dictation gets its own group in the settings"],
			},
			{
				version: "0.0.1-nightly.20261207.2",
				items: ["Settings get sections, and on/off settings use switches"],
			},
		],
	});
	render(<StatusButton />);
	const button = page.getByRole("button", { name: "Neue Version verfügbar" });
	await button.hover();
	const card = page.getByRole("tooltip");
	await expect.element(card.getByText("Neu in 0.0.1-nightly.20261208.1")).toBeVisible();
	await expect
		.element(card.getByText("Dictation gets its own group in the settings"))
		.toBeVisible();
	await expect.element(card.getByText("Neu in 0.0.1-nightly.20261207.2")).toBeVisible();
	await expect
		.element(card.getByRole("link", { name: "Release-Notes auf GitHub" }))
		.toHaveAttribute("href", "https://example.org/releases/v0.0.1-nightly.20261208.1");
	await button.click();
	expect(applied).toBe(1);
});

test("the status icon stays still while a change is being saved", async () => {
	setLang("de");
	Object.assign(repo.status, { online: true, synced: true });
	vi.spyOn(repo.status, "pending", "get").mockReturnValue(1);
	await render(<StatusButton />);
	const button = page.getByRole("button", { name: "Gleiche 1 Änderung ab…" });
	await expect.element(button).toHaveAttribute("data-status", "ok");
	expect(button.element().querySelector(".animate-spin")).toBeNull();
});

test("the settings list what the last update brought", async () => {
	setLang("de");
	const version = "0.0.1-nightly.20261208.1";
	vi.spyOn(window, "fetch").mockImplementation(async () => Response.json({ version }));
	setInstalledChanges([{ version, items: ["Dictation gets its own group in the settings"] }]);
	await render(<AboutSection />);
	await expect.element(page.getByText("Orbis (Nightly)")).toBeVisible();
	await expect
		.element(page.getByText("Dictation gets its own group in the settings"))
		.toBeVisible();
});
