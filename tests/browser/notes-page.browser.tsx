// "Notes": the entries without a type, as a row among the types in the sidebar and a page of its own.

import { runQuery } from "@orbis/core/query";
import { SYS } from "@orbis/core/setup";
import { afterEach, expect, test } from "vitest";
import { page } from "vitest/browser";
import { cleanup, render } from "vitest-browser-react";
import type { Space } from "../../packages/ui/src/accounts";
import { ScopeContext } from "../../packages/ui/src/scope";
import { SpaceTree } from "../../packages/ui/src/ui/Sidebar";
import { groupInit } from "../../packages/ui/src/ui/Table";
import { NotesPage } from "../../packages/ui/src/views/Lists";
import { noFiles, workspace } from "./workspace";

afterEach(() => cleanup());

test("Notes leads the types without a type editor; its page lists the loose notes out of the inbox", async () => {
	const repo = await workspace(false);
	const area = repo.create({ title: "Area", pinned: "a" });
	repo.create({ title: "Placed", parents: [area] });
	repo.create({ title: "A task", type: SYS.task });
	const thought = repo.create({ title: "Thought" });
	await render(
		<ScopeContext.Provider value={{ id: "w1", repo, files: noFiles }}>
			<SpaceTree space={{ id: "w1", name: "Test" } as Space} />
			<main>
				<NotesPage />
			</main>
		</ScopeContext.Provider>,
	);
	const types = page.getByRole("navigation", { name: "Typen", exact: true });
	if (!types.query()) await page.getByRole("button", { name: "Typen", exact: true }).click();
	const rows = () => [...types.element().querySelectorAll<HTMLElement>("[data-type-row]")];
	expect(rows().map((r) => r.textContent)).toEqual(["Notizen", "Projekte", "Tasks", "Dateien"]);
	expect(rows()[0]!.querySelector('[aria-label="Typ bearbeiten"]')).toBeNull();

	const main = page.getByRole("main");
	await expect.element(main.getByText("Thought")).not.toBeInTheDocument();
	repo.setInbox(thought, false);
	await expect.element(main.getByText("Thought")).toBeVisible();
	expect(main.getByText("Placed").query()).toBeNull();
	expect(main.getByText("A task").query()).toBeNull();
	// made here, it is a note at once and not one more to sort
	await main.getByRole("button", { name: "Neu: Notiz" }).first().click();
	const made = repo.live().find((i) => !i.title)!;
	expect(runQuery({ where: { inbox: true } }, { ix: repo.index() }).items).toEqual([]);
	repo.setTitle(made.id, "Written here");
	await expect.element(main.getByText("Written here")).toBeVisible();
});

test("a note made under a place group returns to the inbox when it loses that place", async () => {
	const repo = await workspace(false);
	const area = repo.create({ title: "Area", pinned: "a" });
	await Promise.resolve(); // changes are readable after the tick
	const group = { key: area, label: "Area", path: [area], items: [] };
	const init = groupInit({ type: null, inbox: 0 }, "path", group, repo.index());
	const id = repo.create({ ...init, title: "Placed" });
	const inbox = () => runQuery({ where: { inbox: true } }, { ix: repo.index() }).items;
	await Promise.resolve();
	expect(inbox()).toEqual([]);
	repo.removeParent(id, area);
	await Promise.resolve();
	expect(inbox().map((i) => i.id)).toEqual([id]);
});
