// The list to sort through ("ansicht:sortieren"): its keys and what its notices say.
import { afterEach, expect, test } from "vitest";
import { commands, page } from "vitest/browser";
import { cleanup } from "vitest-browser-react";
import { useIndex } from "../../packages/ui/src/hooks";
import { ConfirmHost } from "../../packages/ui/src/ui/feedback";
import { Triage } from "../../packages/ui/src/ui/Triage";
import { AppToaster } from "../../packages/ui/src/ui/toasts";
import { renderIn, workspace } from "./workspace";

afterEach(() => cleanup());

function List({ ids }: { ids: string[] }) {
	const ix = useIndex();
	return <Triage items={ids.flatMap((id) => ix.get(id) ?? [])} />;
}

test("'y' on a file leaves the keys to the list; the notice counts what was deleted along", async () => {
	const repo = await workspace(false);
	const plan = repo.create({ kind: "file", title: "Plan.pdf" });
	const trip = repo.create({ title: "Reise" });
	const hotel = repo.create({ title: "Hotel", parent: trip });
	repo.create({ title: "Zimmer", parent: hotel });
	await renderIn(
		repo,
		<>
			<List ids={[plan, trip, hotel]} />
			<ConfirmHost />
			<AppToaster />
		</>,
		"ws",
	);
	const selected = () => document.querySelector("[data-triage][aria-selected=true]")?.textContent;
	await page.getByText("Plan.pdf").first().click();
	await commands.keys("press", "y");
	await commands.keys("press", "j");
	await expect.poll(selected).toContain("Reise");

	// marked are an entry and one below it: each counts once
	await commands.keys("press", "J");
	await commands.keys("press", "x");
	const dialog = page.getByRole("dialog", { name: "2 Einträge löschen" });
	await expect.element(dialog.getByText("1 Eintrag liegt darunter.")).toBeVisible();
	await dialog.getByRole("button", { name: "Alle 3 löschen" }).click();
	await expect.element(page.getByText("3 Einträge in den Papierkorb")).toBeVisible();
});
