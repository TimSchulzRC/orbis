// A right click on an entry in a list opens its menu, which acts on that entry; in a field the
// browser's own menu stays.

import { SYS } from "@orbis/core/setup";
import { isDone } from "@orbis/core/traits";
import { afterEach, expect, test } from "vitest";
import { page } from "vitest/browser";
import { cleanup } from "vitest-browser-react";
import { useIndex } from "../../packages/ui/src/hooks";
import { EntryMenuHost, onEntryContextMenu } from "../../packages/ui/src/ui/EntryMenu";
import { TypeList } from "../../packages/ui/src/views/Lists";
import { renderIn, workspace } from "./workspace";

afterEach(() => cleanup());

const Tasks = () => (
	<>
		<main onContextMenu={onEntryContextMenu}>
			<TypeList type={useIndex().get(SYS.task)!} />
		</main>
		<EntryMenuHost />
	</>
);

test("a right click in a table finishes that entry and moves it to the trash", async () => {
	const repo = await workspace();
	const id = repo.create({ title: "Call the printer", type: SYS.task });
	await renderIn(repo, <Tasks />, "ws");
	await page.getByRole("tab", { name: "Alle" }).click();
	const row = page.getByText("Call the printer", { exact: true }).first();

	await row.click({ button: "right" });
	await page.getByRole("button", { name: "Erledigt", exact: true }).click();
	expect(isDone(repo.get(id)!, repo.index().schemaOf(repo.get(id)!))).toBe(true);

	await row.click({ button: "right" });
	// done: nothing left to finish
	await expect.element(page.getByRole("button", { name: "In den Papierkorb" })).toBeVisible();
	expect(page.getByRole("button", { name: "Erledigt", exact: true }).query()).toBeNull();
	await page.getByRole("button", { name: "In den Papierkorb" }).click();
	expect(repo.get(id)?.deleted).toBe(true);
});

test("in a field the browser's own menu opens", async () => {
	const repo = await workspace();
	await renderIn(repo, <Tasks />, "ws");
	const events: boolean[] = [];
	const note = (e: Event) => events.push(e.defaultPrevented);
	window.addEventListener("contextmenu", note);
	await page.getByLabelText("Fällig", { exact: true }).first().click({ button: "right" });
	window.removeEventListener("contextmenu", note);
	expect(events).toEqual([false]);
});
