// The block of a workspace named "Test" in the sidebar, and what a test does with its rows.

import type { Repo } from "@orbis/sync";
import type { ReactNode } from "react";
import { commands, page, userEvent } from "vitest/browser";
import type { Space } from "../../packages/ui/src/accounts";
import { SpaceTree } from "../../packages/ui/src/ui/SpaceTree";
import { renderIn } from "./workspace";

/** `beside`: the page next to it. */
export const renderTree = (repo: Repo, beside?: ReactNode) =>
	renderIn(
		repo,
		<div style={{ display: "flex", gap: 40 }}>
			<div style={{ width: 256 }}>
				<SpaceTree space={{ id: "w1", name: "Test" } as Space} />
			</div>
			{beside}
		</div>,
	);

/** The row a link stands in. Found by its place among the rows: look it up again once they change. */
const rowOf = (link: ReturnType<typeof page.getByRole>) =>
	page.elementLocator(link.element().parentElement!);

export const treeRow = (title: string) =>
	rowOf(page.getByRole("region", { name: "Test" }).getByRole("link", { name: title, exact: true }));

/** The rows of "Types", unfolded: it stays as the test before left it. */
export async function openTypes() {
	const types = page.getByRole("navigation", { name: "Typen", exact: true });
	if (!types.query()) await page.getByRole("button", { name: "Typen", exact: true }).click();
	return types;
}

export const typeRow = async (name: string) =>
	rowOf((await openTypes()).getByRole("link", { name, exact: true }));

/** Drops `source` on `title`'s row, `at` of its height from the top. */
export function dropOn(
	source: Parameters<typeof userEvent.dragAndDrop>[0],
	title: string,
	at: number,
) {
	const row = treeRow(title);
	const { height } = row.element().getBoundingClientRect();
	return userEvent.dragAndDrop(source, row, { targetPosition: { x: 120, y: height * at } });
}

/** Drags the edge of a side column `by` pixels to the right. */
export async function dragEdge(edge: Element, by: number) {
	const r = edge.getBoundingClientRect();
	const x = r.left + r.width / 2;
	const y = r.top + r.height / 2;
	await commands.mouse("move", x, y);
	await commands.mouse("down");
	await commands.mouse("move", x + by, y, { steps: 5 });
	await commands.mouse("up");
}
