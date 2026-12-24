// "New type": ready-made types to pick, those already there taken; a name makes an empty one.

import { SYS } from "@orbis/core/presets";
import { expect, test, vi } from "vitest";
import { page } from "vitest/browser";
import { render } from "vitest-browser-react";
import { NewTypeDialog } from "../../packages/ui/src/views/Types";
import { workspace } from "./workspace";

test("adds the ready-made types picked and connects them; those the workspace has can't be picked", async () => {
	const repo = await workspace(); // Projekte and Tasks chosen; Personen and Bücher with the examples
	const onClose = vi.fn();
	await render(<NewTypeDialog onClose={onClose} />);
	for (const name of ["Projekte", "Tasks", "Personen", "Bücher"])
		await expect.element(page.getByRole("button", { name })).toBeDisabled();
	await page.getByRole("button", { name: "Firmen" }).click();
	await page.getByRole("button", { name: "Filme" }).click();
	expect(onClose).not.toHaveBeenCalled();
	await page.getByRole("button", { name: "2 Typen hinzufügen" }).click();
	expect(onClose).toHaveBeenCalled();
	const props = (name: string) => {
		const ix = repo.index();
		return ix.types.get(ix.typeByName(name)!)!.schema.properties.map((p) => p.name);
	};
	await expect.poll(() => props("Firma")).toContain("Personen");
	expect(props("Person")).toContain("Firma");
	// the chosen types are the user's own, those the examples brought go with them
	expect(repo.get(SYS.project)!.source).toBeUndefined();
	expect(repo.get(SYS.person)!.source).toBe("example");
});
