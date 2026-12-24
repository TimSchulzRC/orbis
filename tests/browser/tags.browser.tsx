// The tag picker in the page head.
import { expect, test } from "vitest";
import { page } from "vitest/browser";
import { render } from "vitest-browser-react";
import { ItemPage } from "../../packages/ui/src/views/ItemPage";
import { workspace } from "./workspace";

test("moving the pointer over the tags in the list keeps the page; a click adds the tag", async () => {
	const repo = await workspace(false);
	repo.create({ title: "Other", tags: ["alpha", "beta"] });
	const id = repo.create({ title: "Project" });
	await render(<ItemPage id={id} isNew={false} />);
	await page.getByRole("button", { name: "Tags hinzufügen" }).click();
	await page.getByRole("option", { name: /#alpha/ }).hover();
	await page.getByRole("option", { name: /#beta/ }).hover();
	await page.getByRole("option", { name: /#beta/ }).click();
	await expect.poll(() => repo.get(id)!.tags).toEqual(["beta"]);
});
