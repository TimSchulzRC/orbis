// The status button with a new version of the desktop app: hovering it shows what the update
// changes, release by release; a click still updates. Afterwards the settings list it.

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

const VERSION = "0.0.1-nightly.20261208.1";
const PAGE = `https://github.com/TimSchulzRC/orbis/releases/tag/v${VERSION}`;
const ITEM = "Dictation gets its own group in the settings";
const installed = () => setInstalledChanges([{ version: VERSION, items: [ITEM] }]);
const serverRuns = (version: string) =>
	vi
		.spyOn(window, "fetch")
		.mockImplementation(async () => Response.json({ name: "orbis", version, commit: "abc1234" }));

test("up to date, the status button says nothing about the installed version", async () => {
	setLang("de");
	Object.assign(repo.status, { online: true, synced: true });
	installed();
	await render(<StatusButton />);
	await page.getByRole("button", { name: "Alles mit dem Server abgeglichen" }).hover();
	// the whole tooltip: no changes in it
	await expect
		.element(page.getByRole("tooltip"))
		.toHaveTextContent(
			"Alles mit dem Server abgeglichenKlicken, um nach einer neuen Version zu suchen",
		);
});

test("the settings list what the last update brought", async () => {
	setLang("de");
	serverRuns(VERSION);
	installed();
	await render(<AboutSection />);
	await expect.element(page.getByText("Orbis (Nightly)")).toBeVisible();
	await expect.element(page.getByText(`Neu in ${VERSION}`)).toBeVisible();
	await expect.element(page.getByText(ITEM)).toBeVisible();
});

test("without notes (in a browser) the settings link to the release", async () => {
	setLang("de");
	serverRuns(VERSION);
	await render(<AboutSection />);
	await expect
		.element(page.getByRole("link", { name: "Release-Notes auf GitHub" }))
		.toHaveAttribute("href", PAGE);
	expect(page.getByText("Letztes Update").query()).toBeNull();
});

test("a dev build links to no release", async () => {
	setLang("de");
	serverRuns("dev");
	await render(<AboutSection />);
	await expect.element(page.getByText("Orbis (Dev)")).toBeVisible();
	expect(page.getByRole("link").query()).toBeNull();
});
