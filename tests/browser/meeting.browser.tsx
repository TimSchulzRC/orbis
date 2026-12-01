// Recording a meeting, with a stand-in for the desktop app's helper: the sidebar's row starts it in
// a new note, what is said goes into that note as it comes, ending it puts the summary on top.

import type { Repo } from "@orbis/sync";
import { afterEach, beforeEach, expect, test } from "vitest";
import { page } from "vitest/browser";
import { cleanup, render } from "vitest-browser-react";
import { setMeetingBridge } from "../../packages/ui/src/meeting";
import type { MeetingBridge, MeetingEvent, MeetingResult } from "../../packages/ui/src/platform";
import { MeetingRow } from "../../packages/ui/src/ui/Meeting";
import { AppToaster } from "../../packages/ui/src/ui/toasts";
import { workspace } from "./workspace";

let repo: Repo;
let emit: (e: MeetingEvent) => void;
let calls: string[];
let summarized: string;
let startResult: MeetingResult;

beforeEach(async () => {
	repo = await workspace();
	calls = [];
	summarized = "";
	startResult = { ok: true, value: undefined };
	const listeners = new Set<(e: MeetingEvent) => void>();
	emit = (e) => {
		for (const l of listeners) l(e);
	};
	const fake: MeetingBridge = {
		start: (lang) => {
			calls.push(`start ${lang}`);
			return Promise.resolve(startResult);
		},
		stop: () => {
			calls.push("stop");
			// the helper's last text comes before it ends
			emit({
				type: "text",
				source: "others",
				start: 9,
				end: 11,
				text: "Bis Freitag.",
				final: true,
			});
			emit({ type: "done" });
			emit({ type: "ended" });
			return Promise.resolve();
		},
		summarize: (transcript) => {
			summarized = transcript;
			emit({ type: "progress", done: 0, total: 2 });
			return Promise.resolve({
				ok: true,
				value: {
					overview: "Der Launch wurde geplant.",
					points: [],
					decisions: ["Launch am Montag"],
					tasks: ["Lena: Mail bis Freitag"],
				},
			});
		},
		onEvent: (l) => {
			listeners.add(l);
			return () => listeners.delete(l);
		},
	};
	setMeetingBridge(fake);
	await render(
		<>
			{/* as wide as the sidebar */}
			<div style={{ width: 240 }}>
				<MeetingRow rowClass="flex items-center gap-2" />
			</div>
			<AppToaster />
		</>,
	);
});
afterEach(() => {
	setMeetingBridge(undefined);
	return cleanup();
});

const note = () => repo.live().find((i) => i.title.startsWith("Meeting "));

test("start, text as it comes, stop: the note has the transcript and the summary on top", async () => {
	await page.getByRole("button", { name: "Meeting aufnehmen" }).click();
	await expect.poll(() => calls).toEqual(["start de"]);
	await expect.element(page.getByText(/^Aufnahme · 0:0\d$/)).toBeInTheDocument();
	expect(note()?.body).toBe("## Transkript\n\n");
	expect(location.hash).toContain(`/i/${note()!.id}`);

	emit({ type: "text", source: "me", start: 1, end: 3, text: "Hallo zu", final: false });
	await expect.element(page.getByText("Hallo zu", { exact: true })).toBeInTheDocument();
	emit({ type: "text", source: "me", start: 1, end: 3, text: "Hallo zusammen.", final: true });
	emit({ type: "text", source: "me", start: 4, end: 6, text: "Wann ist der Launch?", final: true });
	await expect
		.poll(() => note()?.body)
		.toBe("## Transkript\n\n**0:01 Ich:** Hallo zusammen. Wann ist der Launch?\n");
	// the volatile words are gone once final
	await expect.element(page.getByText("Hallo zu", { exact: true })).not.toBeInTheDocument();

	await page.getByRole("button", { name: "Aufnahme beenden" }).click();
	await expect
		.element(page.getByText("Die Zusammenfassung steht oben in der Notiz."))
		.toBeInTheDocument();
	expect(calls).toEqual(["start de", "stop"]);
	expect(summarized).toBe(
		"[0:01] Ich: Hallo zusammen.\n[0:04] Ich: Wann ist der Launch?\n[0:09] Andere: Bis Freitag.",
	);
	await expect
		.poll(() => note()?.body)
		.toBe(
			[
				"## Zusammenfassung",
				"",
				"Der Launch wurde geplant.",
				"",
				"### Entscheidungen",
				"",
				"- Launch am Montag",
				"",
				"### Aufgaben",
				"",
				"- [ ] Lena: Mail bis Freitag",
				"",
				"## Transkript",
				"",
				"**0:01 Ich:** Hallo zusammen. Wann ist der Launch?",
				"",
				"**0:09 Andere:** Bis Freitag.",
				"",
			].join("\n"),
		);
	// ready for the next one
	await expect.element(page.getByRole("button", { name: "Meeting aufnehmen" })).toBeInTheDocument();
});

test("when it cannot record, it says why, the note it made goes, the row stays", async () => {
	startResult = { ok: false, code: "microphone" };
	await page.getByRole("button", { name: "Meeting aufnehmen" }).click();
	await expect.element(page.getByText(/Orbis darf das Mikrofon nicht nutzen/)).toBeInTheDocument();
	await expect.element(page.getByRole("button", { name: "Meeting aufnehmen" })).toBeInTheDocument();
	await expect.poll(() => note()).toBeUndefined();
});

test("nothing said: no summary is asked for, the empty note goes", async () => {
	await page.getByRole("button", { name: "Meeting aufnehmen" }).click();
	await expect.element(page.getByRole("button", { name: "Aufnahme beenden" })).toBeInTheDocument();
	emit = () => undefined;
	await page.getByRole("button", { name: "Aufnahme beenden" }).click();
	await expect.element(page.getByText("In der Aufnahme wurde nichts erkannt.")).toBeInTheDocument();
	expect(summarized).toBe("");
	await expect.poll(() => note()).toBeUndefined();
});

test("nothing said, but the note was renamed meanwhile: it stays", async () => {
	await page.getByRole("button", { name: "Meeting aufnehmen" }).click();
	await expect.element(page.getByRole("button", { name: "Aufnahme beenden" })).toBeInTheDocument();
	repo.setTitle(note()!.id, "Meeting Budget");
	emit = () => undefined;
	await page.getByRole("button", { name: "Aufnahme beenden" }).click();
	await expect.element(page.getByText("In der Aufnahme wurde nichts erkannt.")).toBeInTheDocument();
	expect(repo.live().find((i) => i.title === "Meeting Budget")).toBeDefined();
});

test("nothing said, but the note was pinned meanwhile: it stays", async () => {
	await page.getByRole("button", { name: "Meeting aufnehmen" }).click();
	await expect.element(page.getByRole("button", { name: "Aufnahme beenden" })).toBeInTheDocument();
	const id = note()!.id;
	repo.pin(id, true);
	emit = () => undefined;
	await page.getByRole("button", { name: "Aufnahme beenden" }).click();
	await expect.element(page.getByText("In der Aufnahme wurde nichts erkannt.")).toBeInTheDocument();
	expect(repo.get(id)?.deleted).toBeFalsy();
});

test("the live line shows the newest words: a long text is cut off at its start", async () => {
	await page.getByRole("button", { name: "Meeting aufnehmen" }).click();
	await expect.element(page.getByRole("button", { name: "Aufnahme beenden" })).toBeInTheDocument();
	const text = "Wir haben zwei Optionen, Anfang Januar oder erst im Februar, ich bin für Januar";
	emit({ type: "text", source: "me", start: 1, end: 9, text, final: false });
	await expect.element(page.getByText(text)).toBeInTheDocument();
	const words = page.getByText(text).element().getBoundingClientRect();
	const line = page.getByText(text).element().parentElement!.getBoundingClientRect();
	expect(words.width).toBeGreaterThan(line.width);
	expect(Math.abs(words.right - (line.right - 10))).toBeLessThan(1);
});
