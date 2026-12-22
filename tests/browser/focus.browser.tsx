// Focus looks the same everywhere and is set in one place: styles.css, in the grey of --focus.
import { afterEach, beforeEach, expect, test } from "vitest";
import { page, userEvent } from "vitest/browser";
import { cleanup, render } from "vitest-browser-react";
import { Input } from "../../packages/ui/src/components/ui/input";
import { NativeSelect } from "../../packages/ui/src/components/ui/native-select";
import { Textarea } from "../../packages/ui/src/components/ui/textarea";
import { Button } from "../../packages/ui/src/ui/primitives";
import { noop } from "./workspace";

const GREY = "rgb(138, 138, 138)";

beforeEach(() => {
	document.documentElement.dataset.theme = "dark";
});
afterEach(() => {
	cleanup();
	delete document.documentElement.dataset.theme;
});

test("a field with a border shows focus on that border only", async () => {
	await render(
		<>
			<Input aria-label="input" />
			<Textarea aria-label="textarea" />
			<NativeSelect aria-label="select">
				<option>Text</option>
			</NativeSelect>
		</>,
	);
	for (const name of ["input", "textarea", "select"]) {
		const field = page.getByLabelText(name, { exact: true });
		(field.element() as HTMLElement).focus();
		await expect.element(field).toHaveStyle({ borderColor: GREY, outlineStyle: "none" });
		// no glow around it; Tailwind's shadow slots are there, but clear
		expect(getComputedStyle(field.element()).boxShadow).not.toMatch(/ 3px/);
	}
});

test("a button shows an outline by keyboard, not by mouse", async () => {
	await render(
		<>
			<Button onClick={noop}>Cancel</Button>
			<Button onClick={noop}>Save</Button>
		</>,
	);
	const clicked = page.getByRole("button", { name: "Cancel" });
	const button = page.getByRole("button", { name: "Save" });
	await clicked.click();
	await expect.element(clicked).toHaveStyle({ outlineStyle: "none" });
	await userEvent.tab();
	await expect.element(button).toHaveFocus();
	await expect.element(button).toHaveStyle({ outlineStyle: "solid", outlineColor: GREY });
});

test("no component brings focus colours of its own", () => {
	const sources = import.meta.glob<string>("../../packages/ui/src/**/*.{ts,tsx}", {
		query: "?raw",
		import: "default",
		eager: true,
	});
	const own = /focus(-visible|-within)?:(border-|ring-|outline-)/;
	expect(Object.keys(sources).length).toBeGreaterThan(50);
	expect(Object.keys(sources).filter((file) => own.test(sources[file]!))).toEqual([]);
});
