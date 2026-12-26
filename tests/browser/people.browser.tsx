// A property of people: chosen from the members on a page or by dragging a card on a board, and
// "me" in a view's filter stands for whoever looks. The inbox is one's own.

import type { ViewTab } from "@orbis/core/model";
import { initItem, initType } from "@orbis/core/model";
import { personOrigin } from "@orbis/core/origin";
import { type Cond, tabDef } from "@orbis/core/query";
import { writeProp } from "@orbis/core/traits";
import { useState } from "react";
import { afterEach, expect, test } from "vitest";
import { page, userEvent } from "vitest/browser";
import { cleanup } from "vitest-browser-react";
import { FilterMenu } from "../../packages/ui/src/ui/FilterMenu";
import { Results } from "../../packages/ui/src/ui/Results";
import { useViewFields } from "../../packages/ui/src/ui/view-fields";
import { InboxPanel } from "../../packages/ui/src/views/Review";
import { Properties } from "./properties";
import { renderIn, workspace } from "./workspace";

afterEach(() => cleanup());

const MIA = { id: "u-mia", name: "Mia Bergmann" };
const NOAH = { id: "u-noah", name: "Noah Keller" };
const VIDEO = "t-video";
const TAB: ViewTab = { id: "t", pos: "a", kind: "board", group: "Editor", columns: ["Editor"] };

/** Videos on a board by editor, with the view's filter over it. Mia is signed in. */
async function setup() {
	const repo = await workspace(false, [MIA, NOAH]);
	repo.change(VIDEO, (d) =>
		initType(d, {
			name: "Video",
			properties: [{ id: "p_editor", name: "Editor", kind: "person" }],
		}),
	);
	const id = repo.create({ title: "Intro", type: VIDEO });
	repo.create({ title: "Idea", type: VIDEO });
	repo.create({ title: "Review", type: VIDEO, props: { p_editor: [NOAH.id] } });
	const editor = () => repo.index().get(id)!.props.p_editor;
	return { repo, id, editor };
}

function Board() {
	const base: Cond = { type: VIDEO };
	const [filter, setFilter] = useState<Cond>();
	return (
		<>
			<FilterMenu base={base} fields={useViewFields(base)} onChange={setFilter} where={filter} />
			<Results
				def={tabDef({ type: VIDEO }, { ...TAB, where: filter })}
				look={{ key: "people", tab: TAB, add: { type: VIDEO } }}
			/>
		</>
	);
}

/** The column whose head names `name`. */
const column = (name: string) =>
	[...document.querySelectorAll<HTMLElement>("li")].find((li) =>
		li.querySelector("p")?.textContent?.includes(name),
	);
const cards = (name: string) =>
	[...(column(name)?.querySelectorAll("[data-id] a") ?? [])].map((a) => a.textContent);

const card = (title: string) =>
	[...document.querySelectorAll<HTMLElement>("[data-id][draggable]")].find((x) =>
		x.textContent?.startsWith(title),
	)!;

test("a card dragged to a member's column is theirs, a new one made there too", async () => {
	const { repo, editor } = await setup();
	await renderIn(repo, <Board />);
	await expect.poll(() => cards("Noah Keller")).toEqual(["Review"]);
	expect(cards("Mia Bergmann")).toEqual([]);
	await userEvent.dragAndDrop(
		page.elementLocator(card("Intro")),
		page.elementLocator(column("Mia Bergmann")!),
	);
	await expect.poll(editor).toEqual([MIA.id]);
	await expect.poll(() => cards("Mia Bergmann")).toEqual(["Intro"]);
	// back out: nobody's
	await userEvent.dragAndDrop(
		page.elementLocator(card("Intro")),
		page.elementLocator(column("Ohne Editor")!),
	);
	await expect.poll(editor).toBeUndefined();
	await userEvent.click(
		page.elementLocator(column("Noah Keller")!.querySelector("button[aria-label^='Neu']")!),
	);
	await userEvent.keyboard("Outro{Enter}");
	await expect
		.poll(() => repo.live().find((i) => i.title === "Outro")?.props.p_editor)
		.toEqual([NOAH.id]);

	await page.getByRole("button", { name: "Filter" }).click();
	await page.getByRole("menuitem", { name: /^Editor/ }).click();
	await page.getByRole("menuitemcheckbox", { name: "Ich", exact: true }).click();
	await expect.poll(() => cards("Noah Keller")).toEqual([]);
});

test("a page's property offers the members, oneself first", async () => {
	const { repo, id, editor } = await setup();
	await renderIn(repo, <Properties id={id} />);
	await page.getByRole("button", { name: "Mehr" }).click();
	await page.getByRole("button", { name: "Editor setzen" }).click();
	await page.getByRole("button", { name: "Noah Keller" }).click();
	await expect.poll(editor).toEqual([NOAH.id]);
	// now a badge at the top, with the property's name
	const badge = page.getByRole("button", { name: "Editor setzen (Noah Keller)" });
	await expect.element(badge).toBeVisible();
	await badge.click();
	await page.getByRole("button", { name: "Wert entfernen" }).click();
	await expect.poll(editor).toBeUndefined();
});

test("what somebody assigns to me is in my inbox and says who it was; their own notes are not", async () => {
	const { repo, id } = await setup();
	const schema = repo.index().schemaOf(repo.get(id));
	repo.change(id, (d) => writeProp(d, schema, "p_editor", [MIA.id], repo.index().as(NOAH.id)));
	repo.change("n-noah", (d) =>
		initItem(d, { title: "Noah's thought", createdBy: personOrigin(NOAH, "Mac") }),
	);
	repo.create({ title: "My thought", type: null });
	await renderIn(repo, <InboxPanel desktop />);
	const list = page.getByRole("list").first();
	await expect.element(list.getByText("Intro")).toBeVisible();
	await expect.element(list.getByText("Von Noah Keller zugewiesen")).toBeVisible();
	await expect.element(list.getByText("My thought")).toBeVisible();
	expect(document.body.textContent).not.toContain("Noah's thought");
});
