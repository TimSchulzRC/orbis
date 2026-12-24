// A query block with a single view keeps all that is set in it, as a type's view does.

import { SYS } from "@orbis/core/presets";
import type { QueryDef } from "@orbis/core/query";
import { useState } from "react";
import { afterEach, expect, test } from "vitest";
import { page } from "vitest/browser";
import { cleanup } from "vitest-browser-react";
import { QueryBlockView } from "../../packages/ui/src/ui/QueryBlock";
import { renderIn, workspace } from "./workspace";

afterEach(() => cleanup());

let stored: QueryDef;
/** A block in a page: what is set in it is stored there. */
function Block() {
	const [def, setDef] = useState(stored);
	stored = def;
	return <QueryBlockView onChange={setDef} src={JSON.stringify(def)} />;
}

test("a board hides a group and gets rows, both stay", async () => {
	const repo = await workspace(false);
	repo.create({ title: "Entwurf", type: SYS.task, props: { p_priority: "pr_high" } });
	stored = { where: { type: SYS.task }, view: "board", group: "Status" };
	await renderIn(repo, <Block />);
	await page.getByRole("button", { name: "Gruppieren" }).click();
	const menu = page.getByRole("dialog");
	const hidden = () => page.getByRole("button", { name: "Einblenden" }).elements().length;
	await menu.getByRole("button", { name: "Gruppe ausblenden" }).last().click();
	await expect.poll(hidden).toBe(1);
	await menu.getByRole("button", { name: "Priorität" }).last().click();
	await expect.poll(() => stored.tabs?.[0]?.subgroup).toBe("Priorität");
	expect(hidden()).toBe(1);
	// the board's rows, one for each priority
	await expect
		.element(page.getByRole("button", { name: "Gruppe einklappen" }).first())
		.toBeVisible();
});
