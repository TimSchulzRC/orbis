// The graph keeps its entries when the theme changes: only the colours are new.

import { afterEach, expect, test } from "vitest";
import { cleanup } from "vitest-browser-react";
import { setTheme } from "../../packages/ui/src/theme";
import { GraphView } from "../../packages/ui/src/views/Graph";
import { renderIn, workspace } from "./workspace";

afterEach(async () => {
	setTheme("system");
	await cleanup();
});

/** How many different colours the graph's canvas shows, the empty one left out. */
function colors() {
	const canvas = document.querySelector("canvas")!;
	const { data } = canvas.getContext("2d")!.getImageData(0, 0, canvas.width, canvas.height);
	const pixels = new Uint32Array(data.buffer).filter((x) => x !== 0);
	return new Set(pixels);
}

test("the graph still shows its entries after the theme changes, in the new colours", async () => {
	const repo = await workspace(false);
	const parent = repo.create({ title: "Parent" });
	for (const title of ["One", "Two"]) repo.place(repo.create({ title }), parent);
	setTheme("light");
	await renderIn(
		repo,
		<div style={{ width: 600, height: 400 }}>
			<GraphView />
		</div>,
	);
	await expect.poll(() => colors().size).toBeGreaterThan(0);
	const light = colors();
	setTheme("dark");
	await expect.poll(() => [...colors()].some((x) => !light.has(x))).toBe(true);
	expect(colors().size).toBeGreaterThan(0);
});
