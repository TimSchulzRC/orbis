// Recording a meeting, with a stand-in for the desktop app's helper: the sidebar's row starts it in
// a new note, what is said goes into that note as it comes, ending it puts the recording into the
// note and the summary on top. The language (found out, or one) and the workspace come from the
// settings; the note may move while it records; a recording can be transcribed again; the desktop
// app's commands (a call began or ended, the pill clicked) start and stop it.

import { initItem, newId, setFileMeta } from "@orbis/core/model";
import type { Repo } from "@orbis/sync";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { page } from "vitest/browser";
import { cleanup, render } from "vitest-browser-react";
import * as accounts from "../../packages/ui/src/accounts";
import type { DeviceFiles } from "../../packages/ui/src/files";
import {
	setMeetingBridge,
	setMeetingSettings,
	takeMeetingCommand,
} from "../../packages/ui/src/meeting";
import { moveToSpace } from "../../packages/ui/src/move";
import type {
	MeetingBridge,
	MeetingCommand,
	MeetingEvent,
	MeetingResult,
	MeetingStatus,
} from "../../packages/ui/src/platform";
import * as current from "../../packages/ui/src/repo";
import {
	MeetingRow,
	MeetingSettingsGroup,
	TranscribeDialog,
} from "../../packages/ui/src/ui/Meeting";
import { AppToaster } from "../../packages/ui/src/ui/toasts";
import { noFiles, workspace } from "./workspace";

let repo: Repo;
let emit: (e: MeetingEvent) => void;
let calls: string[];
let summarized: string;
let startResult: MeetingResult;
/** the sound the helper hands over when the recording ends */
let sound: Uint8Array | undefined;
let soundSeconds: number;
/** what a transcription again says, and what it got */
let again: MeetingEvent[];
let transcribed: { audio: Uint8Array; lang: string } | undefined;
let statuses: MeetingStatus[];
let pending: MeetingCommand | null;
let detect: boolean;

beforeEach(async () => {
	repo = await workspace();
	calls = [];
	summarized = "";
	startResult = { ok: true, value: undefined };
	sound = undefined;
	soundSeconds = 60;
	again = [];
	transcribed = undefined;
	statuses = [];
	pending = null;
	detect = true;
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
			if (sound) emit({ type: "audio", data: sound, seconds: soundSeconds });
			emit({ type: "done" });
			emit({ type: "ended" });
			return Promise.resolve();
		},
		languages: () => Promise.resolve({ ok: true, value: ["de-DE", "en-GB", "fr-FR"] }),
		transcribe: (audio, lang) => {
			transcribed = { audio, lang };
			for (const e of again) emit(e);
			return Promise.resolve({ ok: true, value: undefined });
		},
		status: (s) => statuses.push(s),
		takeCommand: () => {
			const c = pending;
			pending = null;
			return Promise.resolve(c);
		},
		detectCalls: () => Promise.resolve(detect),
		setDetectCalls: (on) => {
			detect = on;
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
	setMeetingSettings({ lang: null, languages: null, space: null });
	// as setup.ts has them
	vi.mocked(accounts.replica).mockImplementation(() => ({ repo: current.repo, files: noFiles }));
	vi.mocked(accounts.spaceById).mockReset();
	return cleanup();
});

/** A second workspace "ws2" next to "ws" (the one open): its replica and its entry in the list. */
async function secondWorkspace() {
	const open = repo;
	const other = await workspace(false);
	current.setRepo(open);
	vi.mocked(accounts.replica).mockImplementation((id) => ({
		repo: id === "ws2" ? other : open,
		files: noFiles,
	}));
	vi.mocked(accounts.spaceById).mockImplementation((id) =>
		id === "ws2" || id === "ws" ? { id, name: id, role: "owner" } : undefined,
	);
	return other;
}

const note = () => repo.live().find((i) => i.title.startsWith("Meeting "));

test("start, text as it comes, stop: the note has the transcript and the summary on top", async () => {
	await page.getByRole("button", { name: "Meeting aufnehmen" }).click();
	await expect.poll(() => calls).toEqual(["start auto:de,en"]);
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
	expect(calls).toEqual(["start auto:de,en", "stop"]);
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

test("the workspace set for meetings gets the note; one that is gone, the open one", async () => {
	const other = await secondWorkspace();
	setMeetingSettings({ space: "ws2" });
	await page.getByRole("button", { name: "Meeting aufnehmen" }).click();
	await expect.element(page.getByRole("button", { name: "Aufnahme beenden" })).toBeInTheDocument();
	const there = other.live().find((i) => i.title.startsWith("Meeting "));
	expect(there?.body).toBe("## Transkript\n\n");
	expect(note()).toBeUndefined();
	expect(location.hash).toContain(`ws2/i/${there!.id}`);
	await page.getByRole("button", { name: "Aufnahme beenden" }).click();
	await expect.element(page.getByRole("button", { name: "Meeting aufnehmen" })).toBeInTheDocument();

	setMeetingSettings({ space: "gone" });
	await page.getByRole("button", { name: "Meeting aufnehmen" }).click();
	await expect.poll(() => note()?.body).toBe("## Transkript\n\n");
});

test("the note moves to another workspace while recording: the rest and the summary go there", async () => {
	const other = await secondWorkspace();
	await page.getByRole("button", { name: "Meeting aufnehmen" }).click();
	await expect.element(page.getByRole("button", { name: "Aufnahme beenden" })).toBeInTheDocument();
	emit({ type: "text", source: "me", start: 1, end: 3, text: "Hallo zusammen.", final: true });
	await expect.poll(() => note()?.body).toContain("Hallo zusammen.");
	const moved = await moveToSpace(note()!.id, "ws", "ws2");
	expect(note()).toBeUndefined();
	emit({ type: "text", source: "me", start: 4, end: 6, text: "Wann ist der Launch?", final: true });
	await page.getByRole("button", { name: "Aufnahme beenden" }).click();
	await expect
		.element(page.getByText("Die Zusammenfassung steht oben in der Notiz."))
		.toBeInTheDocument();
	const body = other.get(moved)?.body ?? "";
	expect(body).toMatch(/^## Zusammenfassung\n/);
	expect(body).toContain(
		"## Transkript\n\n**0:01 Ich:** Hallo zusammen. Wann ist der Launch?\n\n**0:09 Andere:** Bis Freitag.\n",
	);
});

/** Files kept in the workspace in memory: what the recording becomes in the note. */
function keptFiles() {
	const kept = new Map<string, Blob>();
	const files = {
		add: (blob: Blob, name: string, opts?: { parent?: string }) => {
			const id = newId();
			const hash = String(kept.size + 1).padStart(64, "0");
			kept.set(hash, blob);
			current.repo.change(id, (doc) => {
				initItem(doc, { kind: "file", title: name, parents: opts?.parent ? [opts.parent] : [] });
				setFileMeta(doc, { hash, name, mime: blob.type, filetype: "audio", size: blob.size });
			});
			return Promise.resolve({ id, name });
		},
		content: (hash: string) => Promise.resolve(kept.get(hash)),
	} as unknown as DeviceFiles;
	vi.mocked(accounts.replica).mockImplementation(() => ({ repo: current.repo, files }));
	return kept;
}

test("the language is found out among the app's and English, unless one is picked for this meeting", async () => {
	const chip = page.getByRole("button", {
		name: "Sprache der Aufnahme: Automatisch (Deutsch, Englisch)",
	});
	await expect.element(chip).toHaveTextContent("Auto");
	await chip.click();
	const items = page.getByRole("button", { name: /^(Automatisch|Deutsch|Englisch|Französisch)/ });
	await expect.element(items.nth(3)).toBeInTheDocument();
	expect(items.elements().map((e) => e.textContent)).toEqual([
		"Automatisch (Deutsch, Englisch)",
		"Deutsch (Deutschland)",
		"Englisch (Vereinigtes Königreich)",
		"Französisch (Frankreich)",
	]);
	await page.getByRole("button", { name: "Französisch (Frankreich)" }).click();
	await expect.poll(() => calls).toEqual(["start fr-FR"]);
	await expect.element(page.getByTitle("Französisch (Frankreich)")).toHaveTextContent("fr");
	await page.getByRole("button", { name: "Aufnahme beenden" }).click();
	await expect.element(chip).toBeInTheDocument();

	// found out: "…" until the helper knows
	await page.getByRole("button", { name: "Meeting aufnehmen" }).click();
	await expect.poll(() => calls).toEqual(["start fr-FR", "stop", "start auto:de,en"]);
	emit({ type: "detecting", languages: ["de-DE", "en-US"] });
	await expect.element(page.getByTitle("Sprache wird erkannt …")).toHaveTextContent("…");
	emit({ type: "language", lang: "en-US" });
	await expect.element(page.getByTitle("Englisch (Vereinigte Staaten)")).toHaveTextContent("en");
	// the desktop app hears it: its pill shows the language
	expect(statuses.at(-1)).toMatchObject({ phase: "recording", lang: "en-US", recorded: true });
});

test("the settings: the languages it is found out among, or one for all; calls noticed", async () => {
	await render(<MeetingSettingsGroup />);
	const language = page.getByRole("combobox", { name: "Sprache der Transkription" });
	await expect.element(language).toHaveValue("");
	await expect
		.element(page.getByRole("option", { name: "Automatisch (Deutsch, Englisch)" }))
		.toBeInTheDocument();
	await page.getByRole("combobox", { name: "Sprache hinzufügen" }).selectOptions("fr-FR");
	await page.getByRole("button", { name: "Deutsch entfernen" }).click();
	await page.getByRole("button", { name: "Meeting aufnehmen" }).click();
	await expect.poll(() => calls).toEqual(["start auto:en,fr-FR"]);
	expect(localStorage.getItem("orbis.meeting.languages")).toBe('["en","fr-FR"]');
	await page.getByRole("button", { name: "Aufnahme beenden" }).click();

	await language.selectOptions("fr-FR");
	await expect
		.element(page.getByRole("combobox", { name: "Sprache hinzufügen" }))
		.not.toBeInTheDocument();
	await page.getByRole("button", { name: "Meeting aufnehmen" }).click();
	await expect.poll(() => calls.at(-1)).toBe("start fr-FR");

	const notice = page.getByRole("checkbox", { name: "Meetings erkennen" });
	await expect.element(notice).toBeChecked();
	await notice.click();
	expect(detect).toBe(false);
});

test("the recording goes into the note; transcribed again in another language, the text is made anew", async () => {
	const kept = keptFiles();
	sound = new Uint8Array([1, 2, 3]);
	await page.getByRole("button", { name: "Meeting aufnehmen" }).click();
	await expect.element(page.getByRole("button", { name: "Aufnahme beenden" })).toBeInTheDocument();
	emit({ type: "text", source: "me", start: 1, end: 3, text: "Hallo zusammen.", final: true });
	await page.getByRole("button", { name: "Aufnahme beenden" }).click();
	await expect
		.element(page.getByText("Die Zusammenfassung steht oben in der Notiz."))
		.toBeInTheDocument();
	const id = note()!.id;
	const name = `${note()!.title}.m4a`;
	expect(note()!.body).toContain(
		`## Transkript\n\n![[${name}]]\n\n**0:01 Ich:** Hallo zusammen.\n\n**0:09 Andere:** Bis Freitag.\n`,
	);
	expect(await [...kept.values()][0]!.arrayBuffer()).toEqual(sound.buffer);
	// below the note: it goes along when the note moves to another workspace
	expect(
		repo
			.index()
			.childrenOf(id)
			.map((c) => repo.get(c)?.title),
	).toEqual([name]);

	// it was English after all
	again = [
		{ type: "language", lang: "en-GB" },
		{ type: "progress", done: 30, total: 60 },
		{ type: "text", source: "me", start: 1, end: 3, text: "Hello all.", final: true },
		{ type: "text", source: "others", start: 9, end: 11, text: "By Friday.", final: true },
	];
	await render(<TranscribeDialog id={id} onClose={() => undefined} space="ws" />);
	await page.getByRole("combobox", { name: "Sprache der Transkription" }).selectOptions("en-GB");
	await page.getByRole("button", { name: "Neu transkribieren" }).click();
	await expect.poll(() => transcribed?.lang).toBe("en-GB");
	expect([...transcribed!.audio]).toEqual([1, 2, 3]);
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
				`![[${name}]]`,
				"",
				"**0:01 Ich:** Hello all.",
				"",
				"**0:09 Andere:** By Friday.",
				"",
			].join("\n"),
		);
	expect(summarized).toBe("[0:01] Ich: Hello all.\n[0:09] Andere: By Friday.");
	// no pill for it: nothing is being recorded
	expect(statuses.filter((s) => s.phase === "transcribing").every((s) => !s.recorded)).toBe(true);
});

test("nothing recognized in a long recording: the note stays with it, to transcribe again", async () => {
	keptFiles();
	sound = new Uint8Array([7]);
	await page.getByRole("button", { name: "Meeting aufnehmen" }).click();
	await expect.element(page.getByRole("button", { name: "Aufnahme beenden" })).toBeInTheDocument();
	const stop = emit;
	emit = (e) => e.type !== "text" && stop(e);
	await page.getByRole("button", { name: "Aufnahme beenden" }).click();
	await expect.element(page.getByText(/Mit „Neu transkribieren …“/)).toBeInTheDocument();
	expect(summarized).toBe("");
	expect(note()?.body).toMatch(/^## Transkript\n\n!\[\[Meeting .*\.m4a\]\]\n$/);
});

test("the desktop app's commands: a call began (record), it ended (stop), asked before the page was up", async () => {
	emit({ type: "command", command: "record" });
	await expect.poll(() => calls).toEqual(["start auto:de,en"]);
	await expect.element(page.getByRole("button", { name: "Aufnahme beenden" })).toBeInTheDocument();
	emit({ type: "command", command: "stop" });
	await expect.poll(() => calls).toEqual(["start auto:de,en", "stop"]);
	await expect.element(page.getByRole("button", { name: "Meeting aufnehmen" })).toBeInTheDocument();
	pending = "record";
	await takeMeetingCommand();
	await expect.poll(() => calls.at(-1)).toBe("start auto:de,en");
	expect(pending).toBeNull();
});
