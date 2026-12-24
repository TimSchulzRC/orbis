// With several workspaces, the card of any inbox entry says which one it lies in and moves it to
// another: there it waits in the inbox again and stays open, at its position in the list.

import { SYS } from "@orbis/core/presets";
import type { Repo } from "@orbis/sync";
import { beforeEach, expect, test, vi } from "vitest";
import { commands, page } from "vitest/browser";
import { render } from "vitest-browser-react";
import * as accounts from "../../packages/ui/src/accounts";
import { InboxPanel } from "../../packages/ui/src/views/Review";
import { noFiles, workspace } from "./workspace";

let work: Repo;
let personal: Repo;
beforeEach(async () => {
	work = await workspace(false);
	personal = await workspace(false);
	const spaces: accounts.Space[] = [
		{ id: "ws", name: "Personal", role: "owner" },
		{ id: "ws2", name: "Work", role: "owner" },
	];
	vi.mocked(accounts.useAccounts).mockReturnValue({
		account: null,
		remotes: [],
		spaces,
		active: spaces[0],
		shown: spaces,
	});
	vi.mocked(accounts.shownSpaces).mockReturnValue(spaces);
	vi.mocked(accounts.spaceById).mockImplementation((id) => spaces.find((s) => s.id === id));
	vi.mocked(accounts.replica).mockImplementation((id) => ({
		repo: id === "ws2" ? work : personal,
		files: noFiles,
	}));
});

test("an entry already there moves to another workspace and stays open in the inbox, with its type", async () => {
	const now = Date.now();
	for (const [title, age] of [
		["First", 1],
		["Offer", 2],
		["Last", 3],
	] as const)
		personal.create({ title, type: SYS.task, inbox: now, created: now - age * 60_000 });
	await render(
		<main>
			<InboxPanel desktop />
		</main>,
	);
	const rows = () =>
		[...document.querySelectorAll("[data-row]")].map(
			(r) => /First|Offer|Last/.exec(r.textContent ?? "")?.[0],
		);
	const title = page.getByRole("article").getByRole("textbox", { name: "Titel" });
	await expect.poll(rows).toEqual(["First", "Offer", "Last"]);
	await commands.keys("press", "j");
	await expect.element(title).toHaveValue("Offer");

	await page.getByRole("button", { name: "Workspace: Personal" }).click();
	await page.getByRole("button", { name: "Work", exact: true }).last().click();

	await expect.element(page.getByRole("button", { name: "Workspace: Work" })).toBeVisible();
	await expect.element(title).toHaveValue("Offer");
	expect(rows()).toEqual(["First", "Offer", "Last"]);
	expect(work.live().find((i) => i.title === "Offer")?.type).toBe(SYS.task);
	expect(personal.live().some((i) => i.title === "Offer")).toBe(false);
	// only a new note's choice decides where the next ones go
	expect(localStorage.getItem("orbis.capture.space")).toBeNull();
});
