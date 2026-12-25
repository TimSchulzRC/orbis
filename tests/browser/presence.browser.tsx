// The other members on a page: their avatars in its head, their caret and selection in its text.
import { PERSONAL } from "@orbis/core/model";
import { type Presence, toB64 } from "@orbis/core/protocol";
import type { Repo } from "@orbis/sync";
import { expect, test } from "vitest";
import { page, userEvent } from "vitest/browser";
import * as Y from "yjs";
import { ItemPage } from "../../packages/ui/src/views/ItemPage";
import { rect } from "./open-editor";
import { renderIn, workspace } from "./workspace";

const MIA = { id: "u-mia", name: "Mia Bergmann" };
const JONAS = { id: "u-jonas", name: "Jonas Weber" };
const TEXT = "Kapitel eins\n\nKapitel zwei";

const comes = (repo: Repo, who: typeof MIA, at: Presence | null) =>
	repo.peers.receive({ t: "presence", area: PERSONAL, conn: who.id, who, at });

/** A selection as another device sends it. */
function selection(repo: Repo, id: string, anchor: number, head: number) {
	const text = repo.getDoc(id).getText("body");
	const place = (at: number) =>
		toB64(Y.encodeRelativePosition(Y.createRelativePositionFromTypeIndex(text, at)));
	return { anchor: place(anchor), head: place(head) };
}

/** Where a word starts on the screen. */
function startOf(word: string) {
	const walker = document.createTreeWalker(
		document.querySelector(".cm-content")!,
		NodeFilter.SHOW_TEXT,
	);
	while (walker.nextNode()) {
		const at = walker.currentNode.textContent!.indexOf(word);
		if (at < 0) continue;
		const range = document.createRange();
		range.setStart(walker.currentNode, at);
		range.setEnd(walker.currentNode, at + word.length);
		return range.getBoundingClientRect();
	}
	throw new Error(`no ${word}`);
}

test("the others on the page show in its head and in its text", async () => {
	const repo = await workspace(false);
	const id = repo.create({ title: "Drehbuch", body: TEXT });
	await renderIn(repo, <ItemPage id={id} isNew={false} />);
	const people = page.getByRole("button", { name: /^Auch auf dieser Seite/ });
	await expect.element(page.getByText("Kapitel eins")).toBeVisible();
	await expect.element(people).not.toBeInTheDocument();

	comes(repo, MIA, { doc: id, sel: selection(repo, id, 22, 22) });
	comes(repo, JONAS, { doc: id, sel: selection(repo, id, 0, 7) });
	await expect
		.element(people)
		.toHaveAccessibleName("Auch auf dieser Seite: Mia Bergmann, Jonas Weber");
	await people.click();
	await expect.element(page.getByRole("listitem").filter({ hasText: "Mia" })).toBeVisible();
	await userEvent.keyboard("{Escape}");

	// Mia's caret before "zwei", also after writing in front of it here
	const caret = () =>
		[...document.querySelectorAll(".cm-other")].find((el) => /Mia/.test(el.textContent!))!;
	const atZwei = () => Math.abs(rect(caret()).left + 1 - startOf("zwei").left) < 1.5;
	await expect.poll(atZwei).toBe(true);
	expect(rect(document.querySelector(".cm-other-selection")!).width).toBeCloseTo(
		startOf("Kapitel").width,
		-1,
	);
	await userEvent.click(page.getByText("Kapitel eins"));
	await userEvent.keyboard("{Home}Das {ArrowDown}{ArrowDown}{Home}Und ");
	await expect.element(page.getByText("Und Kapitel zwei")).toBeVisible();
	await expect.poll(atZwei).toBe(true);

	// her name has faded; it shows again when she moves, not when somebody else writes
	const name = () => caret().firstElementChild as HTMLElement;
	for (const fade of name().getAnimations()) fade.finish();
	await expect.element(name()).toHaveStyle({ opacity: "0" });
	await userEvent.keyboard("nun ");
	await expect.poll(atZwei).toBe(true);
	await expect.element(name()).toHaveStyle({ opacity: "0" });
	comes(repo, MIA, { doc: id, sel: selection(repo, id, 2, 2) });
	await expect.element(name()).toHaveStyle({ opacity: "1" });

	comes(repo, MIA, null);
	comes(repo, JONAS, { doc: "another" });
	await expect.element(people).not.toBeInTheDocument();
	await expect.poll(() => document.querySelector(".cm-other, .cm-other-selection")).toBeNull();
});
