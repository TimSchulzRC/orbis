// Focus looks the same everywhere: styles.css sets it, in the grey of --focus.
import { expect, test } from "vitest";
import { page, userEvent } from "vitest/browser";
import { render } from "vitest-browser-react";
import { Input } from "../../packages/ui/src/components/ui/input";
import { Button } from "../../packages/ui/src/ui/primitives";

const GREY = "rgb(138, 138, 138)";

test("a field shows focus on its border, a button as an outline", async () => {
	await render(
		<>
			<Input />
			<Button>Save</Button>
		</>,
	);
	const field = page.getByRole("textbox");
	await field.click();
	await expect.element(field).toHaveStyle({ borderColor: GREY, outlineStyle: "none" });
	await userEvent.tab();
	await expect
		.element(page.getByRole("button"))
		.toHaveStyle({ outlineStyle: "solid", outlineColor: GREY });
});

test("no component brings focus colours of its own", () => {
	const sources = import.meta.glob("../../packages/ui/src/**/*.tsx", {
		query: "?raw",
		eager: true,
	});
	const own = /focus(-visible|-within)?:(border|ring|outline)-/;
	expect(JSON.stringify(sources)).not.toMatch(own);
});
