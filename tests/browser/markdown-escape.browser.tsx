// Synced data goes into the HTML a note's text renders to: a workspace id (from a server) and a
// file's facts (from another member or server) stay attribute values and never become markup.
import type { Item } from "@orbis/core/model";
import { expect, test } from "vitest";
import { embedHTML, renderMarkdown } from "../../packages/ui/src/ui/Markdown";
import { workspace } from "./workspace";

const EVIL = `x" onerror="alert(1)" a="`;

/** The rendered HTML as the browser parses it: no handler attribute, no element from the data. */
function parsed(html: string) {
	const box = document.createElement("div");
	box.innerHTML = html;
	return {
		handlers: [...box.querySelectorAll("*")].flatMap((el) =>
			el.getAttributeNames().filter((name) => name.startsWith("on")),
		),
		box,
	};
}

test("a file's facts and the workspace id stay attribute values in an embed", () => {
	for (const filetype of ["image", "audio", "pdf"] as const) {
		const item = {
			id: "f1",
			title: "File",
			body: "",
			created: EVIL,
			file: { hash: EVIL, display: EVIL, thumb: EVIL, filetype, size: 1, name: "f", mime: "x" },
		} as unknown as Item;
		const { handlers, box } = parsed(embedHTML(item, undefined, `w"><img src=x onerror=alert(1)>`));
		expect(handlers).toEqual([]);
		expect(box.querySelectorAll("img").length).toBeLessThanOrEqual(1);
	}
});

test("a link's workspace id stays inside its href", async () => {
	const repo = await workspace(false);
	repo.create({ title: "Target" });
	const space = `w"><img src=x onerror=alert(1)>`;
	const { handlers, box } = parsed(renderMarkdown("See [[Target]] and [[Missing]].", repo, space));
	expect(handlers).toEqual([]);
	expect(box.querySelector("img")).toBeNull();
	expect(box.querySelectorAll("a.wikilink")).toHaveLength(2);
});
