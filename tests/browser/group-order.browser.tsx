// Groups by status show what is being worked on first, then what is open, done last; board
// columns go todo, active, done from left to right. A group dragged by its heading (a column by
// its head, a row of the view's group settings) goes to another place, and the view keeps that
// order.

import type { ViewKind, ViewTab } from "@orbis/core/model";
import { runQuery, tabDef } from "@orbis/core/query";
import { blockSource, findBlocks, queryFence, readBlock } from "@orbis/core/query-blocks";
import { parseQuery } from "@orbis/core/query-text";
import { SYS } from "@orbis/core/setup";
import { useState } from "react";
import { afterEach, expect, test } from "vitest";
import { page, userEvent } from "vitest/browser";
import { cleanup, render } from "vitest-browser-react";
import { useRepo } from "../../packages/ui/src/hooks";
import { ScopeContext } from "../../packages/ui/src/scope";
import { groupOrderPatch, viewGroups } from "../../packages/ui/src/ui/groups";
import { Results } from "../../packages/ui/src/ui/Results";
import { useViewFields, ViewSettings } from "../../packages/ui/src/ui/Views";
import { ItemPage } from "../../packages/ui/src/views/ItemPage";
import { noFiles, workspace } from "./workspace";

afterEach(() => cleanup());

let run = 0;
let saved: Partial<ViewTab>[] = [];

function View({ kind }: { kind: ViewKind }) {
	const [tab, setTab] = useState<ViewTab>({
		id: "t",
		pos: "a",
		kind,
		group: "status",
		hideEmpty: true,
	});
	return (
		<Results
			def={tabDef({ type: SYS.project }, tab)}
			look={{
				key: `group-order-${run}`,
				tab,
				onLook: (patch) => {
					saved.push(patch);
					setTab((t) => ({ ...t, ...patch }));
				},
			}}
		/>
	);
}

/** A workspace with one project in work, one open, one done. */
async function projects() {
	const repo = await workspace(false);
	const pairs: [string, string][] = [
		["Later", "st_backlog"],
		["Running", "st_active"],
		["Shipped", "st_done"],
	];
	for (const [title, status] of pairs)
		repo.create({ title, type: SYS.project, props: { p_status: status } });
	return repo;
}

async function setup(kind: ViewKind) {
	saved = [];
	run++;
	const repo = await projects();
	await render(
		<ScopeContext.Provider value={{ id: "w1", repo, files: noFiles }}>
			<View kind={kind} />
		</ScopeContext.Provider>,
	);
}

/** Drags the element `from` onto `onto`, near its top (or its left edge). */
const drag = (from: Element, onto: Element) =>
	userEvent.dragAndDrop(page.elementLocator(from), page.elementLocator(onto), {
		targetPosition: { x: 10, y: 10 },
	});

test("a table grouped by status: active on top, then open, then done; a heading dragged moves its group", async () => {
	await setup("table");
	const sections = () => [...document.querySelectorAll<HTMLElement>("section[aria-label]")];
	const order = () => sections().map((s) => s.getAttribute("aria-label"));
	await expect.poll(order).toEqual(["In Bearbeitung", "Backlog", "Erledigt"]);
	const head = (label: string) =>
		sections()
			.find((s) => s.getAttribute("aria-label") === label)!
			.querySelector("[draggable=true]")!;
	// done up to the top
	await drag(head("Erledigt"), sections()[0]!);
	await expect.poll(order).toEqual(["Erledigt", "In Bearbeitung", "Backlog"]);
	expect(saved.at(-1)!.groupOrder).toEqual(["st_done", "st_active", "st_backlog"]);
	// and the open ones down below the active ones
	await drag(head("Backlog"), sections()[1]!);
	await expect.poll(order).toEqual(["Erledigt", "Backlog", "In Bearbeitung"]);
});

test("a list grouped by status: the same order; a heading dragged moves its group", async () => {
	await setup("list");
	const headings = () =>
		[...document.querySelectorAll<HTMLElement>("p.text-xs.font-semibold")].filter((p) =>
			p.textContent?.includes("·"),
		);
	const order = () => headings().map((p) => p.textContent?.split(" · ")[0]);
	await expect.poll(order).toEqual(["In Bearbeitung", "Backlog", "Erledigt"]);
	await drag(headings()[0]!, headings()[2]!.parentElement!);
	await expect.poll(order).toEqual(["Backlog", "Erledigt", "In Bearbeitung"]);
	expect(saved.at(-1)!.groupOrder).toEqual(["st_backlog", "st_done", "st_active"]);
});

test("board columns go open, active, done; a column dragged by its head moves", async () => {
	await setup("board");
	const columns = () => [...document.querySelectorAll<HTMLElement>("ul > li.shrink-0")];
	const order = () => columns().map((c) => c.querySelector("p")!.textContent?.replace(/\d+$/, ""));
	await expect.poll(order).toEqual(["Backlog", "In Bearbeitung", "Erledigt"]);
	await drag(columns()[2]!.querySelector("p[draggable=true]")!, columns()[0]!);
	await expect.poll(order).toEqual(["Erledigt", "Backlog", "In Bearbeitung"]);
	expect(saved.at(-1)!.groupOrder).toEqual(["st_done", "st_backlog", "st_active"]);
});

function Settings() {
	const fields = useViewFields({ type: SYS.project });
	const [tab, setTab] = useState<ViewTab>({ id: "t", pos: "a", kind: "table", group: "status" });
	const def = tabDef({ type: SYS.project }, tab);
	const repo = useRepo();
	const items = runQuery(def, { ix: repo.index() }).items;
	return (
		<ViewSettings
			fields={fields}
			groups={viewGroups(items, def, { ix: repo.index() }, tab)}
			onLook={(patch) => {
				saved.push(patch);
				setTab((t) => ({ ...t, ...patch }));
			}}
			part="group"
			tab={tab}
		/>
	);
}

test("the view's group settings list the groups in their order; a row dragged moves its group", async () => {
	saved = [];
	const repo = await workspace(false);
	await render(
		<ScopeContext.Provider value={{ id: "w1", repo, files: noFiles }}>
			<Settings />
		</ScopeContext.Provider>,
	);
	const li = () => [...document.querySelectorAll<HTMLElement>("li[draggable=true]")];
	const rows = () => li().map((x) => x.textContent);
	await expect
		.poll(rows)
		.toEqual(["Planung", "In Bearbeitung", "Pausiert", "Backlog", "Erledigt", "Abgebrochen"]);
	// "Backlog" onto "Planung": up, so before it
	await drag(li()[3]!, li()[0]!);
	await expect
		.poll(rows)
		.toEqual(["Backlog", "Planung", "In Bearbeitung", "Pausiert", "Erledigt", "Abgebrochen"]);
	expect(saved.at(-1)!.groupOrder).toEqual([
		"st_backlog",
		"st_planning",
		"st_active",
		"st_paused",
		"st_done",
		"st_canceled",
	]);
});

test("a query block with one view keeps the order its groups are dragged into", async () => {
	const repo = await projects();
	const { def } = parseQuery("typ:Projekt gruppe:status", repo.index());
	const id = repo.create({
		title: "Block",
		body: `${queryFence(blockSource({ ...def, view: "table" }))}\n`,
	});
	await render(<ItemPage id={id} isNew={false} />);
	const sections = () => [
		...document.querySelectorAll<HTMLElement>(".cm-queryblock section[aria-label]"),
	];
	const order = () => sections().map((x) => x.getAttribute("aria-label"));
	await expect
		.poll(order)
		.toEqual(["Planung", "In Bearbeitung", "Pausiert", "Backlog", "Erledigt", "Abgebrochen"]);
	await drag(sections()[4]!.querySelector("[draggable=true]")!, sections()[0]!);
	await expect
		.poll(order)
		.toEqual(["Erledigt", "Planung", "In Bearbeitung", "Pausiert", "Backlog", "Abgebrochen"]);
	const stored = readBlock(findBlocks(repo.get(id)!.body)[0]!.src, repo.index()).def;
	expect(stored.tabs?.[0]?.groupOrder).toEqual([
		"st_done",
		"st_planning",
		"st_active",
		"st_paused",
		"st_backlog",
		"st_canceled",
	]);
});

test("a group not shown now keeps its saved place when the others are put in order", () => {
	const g = (key: string) => ({ key, items: [] });
	// "done" was put first and later "todo" last; now "done" is empty and hidden as empty
	expect(
		groupOrderPatch([g("active"), g("todo")], "todo", "active", ["done", "active", "todo"]),
	).toEqual({ groupOrder: ["done", "todo", "active"] });
	expect(
		groupOrderPatch([g("todo"), g("active")], "active", "todo", ["todo", "done", "active"]),
	).toEqual({ groupOrder: ["active", "todo", "done"] });
});
