// The activity page filtered by one entry, picked by search: its changes with those of everything
// below it, or only its own; live changes too. The tests run in German.

import type { ActivityEvent } from "@orbis/core/protocol";
import type { Repo } from "@orbis/sync";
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
/** As the server's "event" message does it. */
const arrives = (repo: Repo, e: ActivityEvent) =>
	(repo as unknown as { onActivity(e: ActivityEvent): void }).onActivity(e);

test("filter by an entry: with everything below it, or only its own changes", async () => {
	const repo = await workspace(false);
	const project = repo.create({ title: "Relaunch", pinned: "a" });
	const task = repo.create({ title: "Kickoff planen", parent: project });
	const step = repo.create({ title: "Raum buchen", parent: task });
	const other = repo.create({ title: "Einkaufsliste", pinned: "b" });
	const rows = [
		event(4, project, "Relaunch"),
		event(3, task, "Kickoff planen"),
		event(2, step, "Raum buchen"),
		event(1, other, "Einkaufsliste"),
	];
	// the answer for everything below comes late: by then only the entry itself is asked for
	const late = Promise.withResolvers<void>();
	vi.mocked(accounts.spaceCall).mockImplementation(async (_space, path) => {
		const q = new URLSearchParams(path.split("?")[1]);
		if (q.get("doc")) return rows.filter((e) => e.doc === q.get("doc")) as never;
		if (!q.get("under")) return rows as never;
		expect(q.get("under")).toBe(project);
		await late.promise;
		return rows.slice(0, 3) as never;
	});
	await render(<Activity />);
	const row = (title: string) => page.getByRole("link", { name: new RegExp(`${title}$`) });
	await expect.element(row("Einkaufsliste")).toBeVisible();

	await page.getByRole("button", { name: "Eintrag oder Bereich" }).click();
	const picker = page.getByRole("dialog", { name: "Eintrag oder Bereich" });
	await picker.getByRole("textbox").fill("Relaunch");
	await picker.getByRole("button", { name: /Relaunch$/ }).click();
	await expect.element(page.getByRole("radio", { name: "Mit allem darunter" })).toBeChecked();
	await expect.element(row("Einkaufsliste")).not.toBeInTheDocument();
	await page.getByRole("radio", { name: "Nur dieser Eintrag" }).click();
	await expect.element(row("Relaunch")).toBeVisible();
	late.resolve();
	await new Promise((r) => setTimeout(r, 50));
	expect(row("Raum buchen").query()).toBeNull();
	await page.getByRole("radio", { name: "Mit allem darunter" }).click();
	await expect.element(row("Raum buchen")).toBeVisible();

	// live: a change below it joins, also one that deletes; one elsewhere does not
	const agenda = repo.create({ title: "Agenda", parent: step });
	repo.remove(agenda);
	const beside = repo.create({ title: "Notizen" });
	arrives(repo, { ...event(5, beside, "Notizen"), ts: Date.now() });
	arrives(repo, { ...event(6, agenda, "Agenda"), kind: "deleted", ts: Date.now() });
	await expect.element(row("Agenda")).toBeVisible();
	expect(row("Notizen").query()).toBeNull();

	await page.getByRole("radio", { name: "Nur dieser Eintrag" }).click();
	await expect.element(row("Raum buchen")).not.toBeInTheDocument();
	expect(row("Agenda").query()).toBeNull();
	await expect.element(row("Relaunch")).toBeVisible();

	await page.getByRole("button", { name: "Filter entfernen" }).click();
	await expect.element(row("Einkaufsliste")).toBeVisible();
	await expect.element(row("Notizen")).toBeVisible();
});
