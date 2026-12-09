// Data from a newer Orbis in the desktop app: a reload would load the same pages again, so the
// banner updates the app instead, or says that there is no newer version for this system yet.

import { afterEach, beforeEach, expect, test } from "vitest";
import { page } from "vitest/browser";
import { cleanup, render } from "vitest-browser-react";
import { TooNewDesktop } from "../../packages/ui/src/App";
import { setLang } from "../../packages/ui/src/i18n";
import { AppToaster } from "../../packages/ui/src/ui/toasts";
import { setUpdate, setUpdateCheck } from "../../packages/ui/src/update";

let applied: number;
let checks: number;

beforeEach(() => {
	setLang("de");
	applied = 0;
	checks = 0;
	render(
		<>
			<TooNewDesktop />
			<AppToaster />
		</>,
	);
});

afterEach(() => {
	cleanup();
	setUpdate("none", () => {
		// nothing to apply
	});
	setUpdateCheck(() => Promise.resolve(false));
});

/** The check the desktop app's updates set (apps/web/src/update.ts), counted. */
const checkWith = (found: () => boolean) =>
	setUpdateCheck(() => {
		checks++;
		return Promise.resolve().then(found);
	});
const button = () => page.getByRole("button", { name: "Aktualisieren" });

test("the banner asks for an update, not a reload", async () => {
	await expect.element(page.getByText(/zum Schreiben bitte Orbis aktualisieren/)).toBeVisible();
	expect(page.getByRole("button", { name: "Neu laden" }).query()).toBeNull();
});

test("no newer version for this system yet: it says so and installs nothing", async () => {
	checkWith(() => false);
	await button().click();
	await expect
		.element(page.getByText(/Für dieses System gibt es noch keine neuere Version/))
		.toBeVisible();
	expect(checks).toBe(1);
	expect(applied).toBe(0);
});

test("a version the check finds is installed right away", async () => {
	checkWith(() => {
		setUpdate("ready", () => applied++);
		return true;
	});
	await button().click();
	await expect.poll(() => applied).toBe(1);
	expect(checks).toBe(1);
});

test("a second click during the check installs nothing twice", async () => {
	let answer: (found: boolean) => void = () => {
		// set by the check
	};
	setUpdateCheck(() => {
		checks++;
		return new Promise<boolean>((r) => {
			answer = (found) => {
				setUpdate("ready", () => applied++);
				r(found);
			};
		});
	});
	await button().click();
	await button().click();
	answer(true);
	await expect.poll(() => applied).toBe(1);
	expect(checks).toBe(1);
});

test("an update found before is installed without looking again", async () => {
	checkWith(() => true);
	setUpdate("ready", () => applied++);
	await button().click();
	await expect.poll(() => applied).toBe(1);
	expect(checks).toBe(0);
});

test("a failed check is no 'nothing newer'", async () => {
	checkWith(() => {
		throw new Error("offline");
	});
	await button().click();
	await expect
		.element(page.getByText("Konnte nicht nach einer neuen Version suchen"))
		.toBeVisible();
	expect(applied).toBe(0);
});
