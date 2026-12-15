// The activity page filtered by one item: picked by search, its changes with those of everything
// below it, or its own only; live changes follow the same filter. The tests run in German.

import type { ActivityEvent } from "@orbis/core/protocol";
import { afterEach, expect, test, vi } from "vitest";
import { page } from "vitest/browser";
import { cleanup, render } from "vitest-browser-react";
import * as accounts from "../../packages/ui/src/accounts";
import { Activity } from "../../packages/ui/src/views/Activity";
import { workspace } from "./workspace";

afterEach(() => {
	cleanup();
	vi.mocked(accounts.spaceCall).mockReset();
});

const event = (id: number, doc: string, title: string): ActivityEvent => ({
	id,
	ts: Date.now() - (100 - id) * 60_000,
	doc,
	title,
	type: "",
	kind: "created",
	origin: "web:Test;u=u-test",
	changes: [],
});

test("filter by an item: with everything below it, or only its own; live changes too", async () => {
	const repo = await workspace(false);
	const project = repo.create({ title: "Relaunch", pinned: "a" });
	const task = repo.create({ title: "Kickoff planen", parents: [project] });
	const step = repo.create({ title: "Raum buchen", parents: [task] });
	const other = repo.create({ title: "Einkaufsliste", pinned: "b" });
	const rows = {
		[project]: event(4, project, "Relaunch"),
		[task]: event(3, task, "Kickoff planen"),
		[step]: event(2, step, "Raum buchen"),
		[other]: event(1, other, "Einkaufsliste"),
	};
	// the server's answer: "under" the item and what is below it, "doc" the item alone
	const asked: string[] = [];
	vi.mocked(accounts.spaceCall).mockImplementation((_space, path) => {
		asked.push(path);
		const q = new URLSearchParams(path.split("?")[1]);
		const under = q.get("under");
		const doc = q.get("doc");
		const docs = under ? [project, task, step] : doc ? [doc] : Object.keys(rows);
		return Promise.resolve(docs.map((d) => rows[d]!) as never);
	});
	await render(<Activity />);
	const shown = (title: string) => page.getByRole("link", { name: new RegExp(`${title}$`) });
	await expect.element(shown("Einkaufsliste")).toBeVisible();
	await expect.element(shown("Raum buchen")).toBeVisible();

	await page.getByRole("button", { name: "Eintrag oder Bereich" }).click();
	const picker = page.getByRole("dialog", { name: "Verlauf eines Eintrags oder Bereichs" });
	await picker.getByRole("textbox").fill("Relaunch");
	await picker.getByRole("button", { name: /Relaunch$/ }).click();
	await expect.element(shown("Raum buchen")).toBeVisible();
	expect(asked.at(-1)).toContain(`under=${project}`);
	expect(shown("Einkaufsliste").query()).toBeNull();
	await expect.element(page.getByRole("radio", { name: "Mit allem darunter" })).toBeChecked();

	// a change below it arriving live joins; one elsewhere does not
	const later = repo.create({ title: "Agenda", parents: [step] });
	const beside = repo.create({ title: "Notizen" });
	repo.events = [
		{ ...event(6, later, "Agenda"), ts: Date.now() },
		{ ...event(5, beside, "Notizen"), ts: Date.now() },
	];
	(repo as unknown as { emit(): void }).emit();
	await expect.element(shown("Agenda")).toBeVisible();
	expect(shown("Notizen").query()).toBeNull();

	// only its own
	await page.getByRole("radio", { name: "Nur dieser Eintrag" }).click();
	await expect.element(shown("Kickoff planen")).not.toBeInTheDocument();
	expect(asked.at(-1)).toContain(`doc=${project}`);
	expect(shown("Agenda").query()).toBeNull();
	expect(shown("Raum buchen").query()).toBeNull();
	await expect.element(page.getByText("hat angelegt")).toBeVisible();

	// the filter off: everything again
	await page.getByRole("button", { name: "Filter entfernen" }).click();
	await expect.element(shown("Einkaufsliste")).toBeVisible();
	await expect.element(shown("Notizen")).toBeVisible();
	await expect.element(page.getByRole("button", { name: "Eintrag oder Bereich" })).toBeVisible();
});
