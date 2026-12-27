// A right click on an entry in a list opens its menu, which acts on that entry; in a field the
// browser's own menu stays.

import { addComment } from "@orbis/core/comments";
import { todayISO } from "@orbis/core/date";
import { mentionOf } from "@orbis/core/mentions";
import { singleTab } from "@orbis/core/model";
import { personOrigin } from "@orbis/core/origin";
import { isInInbox } from "@orbis/core/placement";
import { tabDef } from "@orbis/core/query";
import { SYS } from "@orbis/core/setup";
import { isDone } from "@orbis/core/traits";
import { afterEach, expect, test } from "vitest";
import { page } from "vitest/browser";
import { cleanup } from "vitest-browser-react";
import { useIndex } from "../../packages/ui/src/hooks";
import { EntryMenuHost, onEntryContextMenu } from "../../packages/ui/src/ui/EntryMenu";
import { Results } from "../../packages/ui/src/ui/Results";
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
	const mia = { id: "u-mia", name: "Mia Bergmann" };
	const noah = { id: "u-noah", name: "Noah Keller" };
	const repo = await workspace(true, [mia, noah]);
	const id = repo.create({ title: "Call the printer", type: SYS.task });
	await renderIn(repo, <Tasks />, "ws");
	await page.getByRole("tab", { name: "Alle" }).click();
	const row = page.getByText("Call the printer", { exact: true }).first();

	await row.click({ button: "right" });
	await page.getByRole("button", { name: "Erledigt", exact: true }).click();
	expect(isDone(repo.get(id)!, repo.index().schemaOf(repo.get(id)!))).toBe(true);

	// done, but asked about since: that can be checked off
	const inInbox = () => isInInbox(repo.get(id)!, repo.index());
	repo.change(id, (d) => addComment(d, { by: personOrigin(noah), text: `${mentionOf(mia)}?` }));
	await expect.poll(inInbox).toBe(true);
	await row.click({ button: "right" });
	await page.getByRole("button", { name: "Im Eingang erledigt" }).click();
	await expect.poll(inInbox).toBe(false);

	await row.click({ button: "right" });
	// done: nothing left to finish
	await expect.element(page.getByRole("button", { name: "In den Papierkorb" })).toBeVisible();
	expect(page.getByRole("button", { name: "Erledigt", exact: true }).query()).toBeNull();
	await page.getByRole("button", { name: "In den Papierkorb" }).click();
	expect(repo.get(id)?.deleted).toBe(true);
});

test("only a right click on the selected text itself leaves the browser's own menu", async () => {
	const repo = await workspace(false);
	const id = repo.create({ title: "Call the printer", type: SYS.task });
	await renderIn(
		repo,
		<>
			<main onContextMenu={onEntryContextMenu}>
				<p data-id={id}>Call the printer</p>
				{/* draggable like the rows of a list: a press on it leaves the selection */}
				<p data-id={id} draggable>
					Another row
				</p>
			</main>
			<EntryMenuHost />
		</>,
		"ws",
	);
	const selected = page.getByText("Call the printer");
	const menu = page.getByRole("button", { name: "In den Papierkorb" });
	getSelection()!.selectAllChildren(selected.element());
	await selected.click({ button: "right" });
	expect(menu.query()).toBeNull();
	await page.getByText("Another row").click({ button: "right" });
	await expect.element(menu).toBeVisible();
});

test("a right click on a bar of the timeline opens the menu, not the entry", async () => {
	const repo = await workspace(false);
	repo.create({ title: "Call the printer", type: SYS.task, props: { p_due: todayISO() } });
	const tab = singleTab({ display: "timeline" });
	await renderIn(
		repo,
		<>
			<main onContextMenu={onEntryContextMenu}>
				<Results def={tabDef({ type: SYS.task }, tab)} look={{ key: "bar", tab }} />
			</main>
			<EntryMenuHost />
		</>,
		"ws",
	);
	const { hash } = location;
	await page.getByTitle(/^Call the printer/).click({ button: "right" });
	await expect.element(page.getByRole("button", { name: "In den Papierkorb" })).toBeVisible();
	expect(location.hash).toBe(hash);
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
