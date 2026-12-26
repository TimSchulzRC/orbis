// Comments on a page: about a passage chosen in the text, naming a member, answered and closed.
import { addComment, passageOf } from "@orbis/core/comments";
import { inboxReason } from "@orbis/core/inbox";
import { personOrigin } from "@orbis/core/origin";
import { expect, test } from "vitest";
import { page, userEvent } from "vitest/browser";
import { ItemPage } from "../../packages/ui/src/views/ItemPage";
import { renderIn, workspace } from "./workspace";

const MIA = { id: "u-mia", name: "Mia Bergmann" };
const NOAH = { id: "u-noah", name: "Noah Keller" };

const marked = () => document.querySelector(".cm-commented")?.textContent;

test("a selected passage gets a comment that names a member; answered, it can be closed", async () => {
	const repo = await workspace(false, [MIA, NOAH]);
	const id = repo.create({ title: "Drehbuch", body: "Das Intro.\n\nDann das Angebot." });
	await renderIn(repo, <ItemPage id={id} isNew={false} />);
	await userEvent.tripleClick(page.getByText("Das Intro."));
	const start = page.getByRole("button", { name: "Kommentieren" });
	await expect.element(start).toBeVisible();
	(start.element() as HTMLElement).click();
	// typed before the field is there, it must not replace the passage
	const early = new KeyboardEvent("keydown", { key: "x", bubbles: true, cancelable: true });
	document.activeElement!.dispatchEvent(early);
	expect(early.defaultPrevented).toBe(true);
	const field = page.getByRole("textbox", { name: "Kommentar zu Drehbuch schreiben" });
	await expect.element(field).toHaveFocus();
	const noah = page.getByRole("option", { name: "Noah Keller" });
	await userEvent.keyboard("@n");
	await expect.element(noah).toBeVisible();
	// closes the list, not the panel
	await userEvent.keyboard("{Escape}");
	await expect.element(noah).not.toBeInTheDocument();
	await userEvent.keyboard("o");
	await expect.element(noah).toBeVisible();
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

test("beside the open panel a commented passage can be written in, and an undo brings its mark back", async () => {
	await page.viewport(1440, 900);
	const repo = await workspace(false, [MIA, NOAH]);
	const id = repo.create({ title: "Drehbuch", body: "Das Intro.\n\nDann das Angebot." });
	repo.change(id, (d) => {
		const passage = passageOf(d.getText("body"), 0, 10);
		addComment(d, { by: personOrigin(NOAH), text: "Kürzen?", passage });
	});
	await renderIn(repo, <ItemPage id={id} isNew={false} />);
	await expect.poll(marked).toBe("Das Intro.");
	await userEvent.click(page.getByText("Das Intro."));
	const panel = page.getByRole("dialog");
	await expect.element(panel.getByText("Kürzen?")).toBeVisible();
	await userEvent.keyboard("{Home}{ArrowRight}{ArrowRight}{ArrowRight} neue");
	await expect.poll(marked).toBe("Das neue Intro.");

	await userEvent.keyboard("{Home}{Shift>}{End}{/Shift}{Delete}");
	await expect.poll(marked).toBeUndefined();
	await userEvent.keyboard("{Control>}z{/Control}");
	await expect.poll(() => marked() ?? "").toMatch(/^Das .*Intro\.$/);
	await panel.getByRole("button", { name: "Schließen" }).click();
	await page.viewport(1280, 900);
});

test("typed faster than the page draws, a comment keeps every letter", async () => {
	const repo = await workspace(false, []);
	const id = repo.create({ title: "Drehbuch" });
	await renderIn(repo, <ItemPage id={id} isNew={false} />);
	await page.getByRole("button", { name: "Kommentare" }).click();
	const field = page.getByRole("textbox", { name: "Kommentar zu Drehbuch schreiben" });
	await userEvent.click(field);
	const text = "0123456789".repeat(10);
	for (const [i, c] of [...text].entries()) {
		document.execCommand("insertText", false, c);
		await new Promise((r) => setTimeout(r, i % 4));
	}
	await userEvent.keyboard("{Control>}{Enter}{/Control}");
	const said = () => Object.values(repo.get(id)?.comments ?? {}).map((c) => c.text);
	await expect.poll(said).toEqual([text]);
	await expect.element(field).toHaveTextContent("Kommentar schreiben, @ für Personen …");
});
