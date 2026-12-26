// Comments on a page: about a passage chosen in the text, naming a member, answered and closed.
import { addComment } from "@orbis/core/comments";
import { inboxReason } from "@orbis/core/inbox";
import { personOrigin } from "@orbis/core/origin";
import { expect, test } from "vitest";
import { page, userEvent } from "vitest/browser";
import { ItemPage } from "../../packages/ui/src/views/ItemPage";
import { renderIn, workspace } from "./workspace";

const MIA = { id: "u-mia", name: "Mia Bergmann" };
const NOAH = { id: "u-noah", name: "Noah Keller" };

test("a selected passage gets a comment that names a member; answered, it can be closed", async () => {
	const repo = await workspace(false, [MIA, NOAH]);
	const id = repo.create({ title: "Drehbuch", body: "Das Intro.\n\nDann das Angebot." });
	await renderIn(repo, <ItemPage id={id} isNew={false} />);
	await userEvent.tripleClick(page.getByText("Das Intro."));
	await page.getByRole("button", { name: "Kommentieren" }).click();
	const field = page.getByRole("textbox", { name: "Kommentar zu Drehbuch schreiben" });
	await expect.element(field).toHaveFocus();
	await userEvent.keyboard("@no");
	await expect.element(page.getByRole("option", { name: "Noah Keller" })).toBeVisible();
	// typed on and chosen as fast as people type
	await userEvent.keyboard("a");
	await new Promise((r) => setTimeout(r, 40));
	await userEvent.keyboard("{Enter} kürzen?{Control>}{Enter}{/Control}");

	const first = () => Object.entries(repo.get(id)!.comments ?? {})[0];
	await expect
		.poll(() => first()?.[1])
		.toMatchObject({
			text: "[@Noah Keller](person:u-noah) kürzen?",
			passage: { words: "Das Intro." },
		});
	const his = repo.index().as(NOAH.id);
	expect(inboxReason(his.get(id)!, his)).toMatchObject({ why: "mentioned", person: MIA });
	const panel = page.getByRole("dialog");
	await expect.element(panel.getByText("@Noah Keller kürzen?")).toBeVisible();
	const marked = () => document.querySelector(".cm-commented")?.textContent;
	expect(marked()).toBe("Das Intro.");

	const answer = { by: personOrigin(NOAH), text: "Mach ich", to: first()![0] };
	repo.change(id, (d) => addComment(d, answer));
	await expect.element(panel.getByText("Mach ich")).toBeVisible();
	await panel.getByRole("button", { name: "Abschließen" }).click();
	await expect.element(panel.getByText("Keine offenen Kommentare.")).toBeVisible();
	expect(marked()).toBeUndefined();
	await panel.getByRole("button", { name: "Abgeschlossene zeigen (1)" }).click();
	await expect.element(panel.getByText("Mach ich")).toBeVisible();
});
