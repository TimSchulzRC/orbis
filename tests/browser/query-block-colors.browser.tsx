// A query block is a card in the text: the timeline's names, which stay put while the bars scroll,
// take the card's colour, not the page's.

import { blockSource, queryFence } from "@orbis/core/query-blocks";
import { parseQuery } from "@orbis/core/query-text";
import type { Repo } from "@orbis/sync";
import { afterEach, beforeAll, describe, expect, test } from "vitest";
import { cleanup, render } from "vitest-browser-react";
import { ItemPage } from "../../packages/ui/src/views/ItemPage";
import { workspace } from "./workspace";

let repo: Repo;
beforeAll(async () => {
	repo = await workspace();
	document.documentElement.dataset.theme = "dark";
});
afterEach(() => cleanup());

async function block(view: string, sticky: string) {
	const { def } = parseQuery("typ:Projekt", repo.index());
	const id = repo.create({
		title: `Block ${view}`,
		body: `${queryFence(blockSource({ ...def, view: view as never }))}\n`,
	});
	await render(<ItemPage id={id} isNew={false} />);
	await expect.poll(() => document.querySelector(`.cm-queryblock ${sticky}`)).not.toBeNull();
	const card = document.querySelector(".cm-queryblock .rounded-xl")!;
	const cells = [...document.querySelectorAll(`.cm-queryblock ${sticky}`)];
	return { card: getComputedStyle(card).backgroundColor, cells };
}

const bg = (el: Element) => getComputedStyle(el).backgroundColor;
const pageBg = () => getComputedStyle(document.body).backgroundColor;

describe("in a query block", () => {
	test("the timeline's names have the card's colour", async () => {
		const { card, cells } = await block("timeline", ".group\\/row > .sticky");
		expect(card).not.toBe(pageBg());
		expect(cells.length).toBeGreaterThan(0);
		for (const c of cells) expect(bg(c)).toBe(card);
	});
});
