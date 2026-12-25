// A query block is a card in the text: the timeline's names, which stay put while the bars scroll,
// take the card's colour, not the page's.

import { blockSource, queryFence } from "@orbis/core/query-blocks";
import { parseQuery } from "@orbis/core/query-text";
import { afterEach, expect, test } from "vitest";
import { commands } from "vitest/browser";
import { cleanup, render } from "vitest-browser-react";
import { ItemPage } from "../../packages/ui/src/views/ItemPage";
import { workspace } from "./workspace";

afterEach(() => cleanup());

test("the timeline's names in a query block have the card's colour", async () => {
	// in the dark theme page and card differ; the pointer stays off the rows, which it would colour
	document.documentElement.dataset.theme = "dark";
	await commands.mouse("move", 0, 0);
	const repo = await workspace();
	const { def } = parseQuery("typ:Projekt", repo.index());
	const body = `${queryFence(blockSource({ ...def, view: "timeline" }))}\n`;
	await render(<ItemPage id={repo.create({ title: "Block", body })} isNew={false} />);
	const names = () => [...document.querySelectorAll(".cm-queryblock .group\\/row > .sticky")];
	await expect.poll(() => names().length).toBeGreaterThan(0);
	const colour = (el: Element) => getComputedStyle(el).backgroundColor;
	const card = colour(document.querySelector(".cm-queryblock .rounded-xl")!);
	expect(card).not.toBe(colour(document.body));
	for (const name of names()) expect(colour(name)).toBe(card);
});
