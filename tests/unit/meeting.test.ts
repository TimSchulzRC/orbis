// A meeting's note: the transcript grows paragraph by paragraph, the summary goes on top.
import { expect, test } from "bun:test";
import {
	appendLine,
	clock,
	type MeetingLabels,
	type MeetingLine,
	meetingBody,
	type Paragraph,
	placeRecording,
	placeSummary,
	replaceSummary,
	replaceTranscript,
	transcriptText,
} from "@orbis/core/meeting";

const labels: MeetingLabels = {
	me: "Ich",
	others: "Andere",
	transcript: "Transkript",
	summary: "Zusammenfassung",
	points: "Wichtigste Punkte",
	decisions: "Entscheidungen",
	tasks: "Aufgaben",
	notes: "Notizen",
};

const english: MeetingLabels = {
	me: "Me",
	others: "Others",
	transcript: "Transcript",
	summary: "Summary",
	points: "Key points",
	decisions: "Decisions",
	tasks: "Tasks",
	notes: "Notes",
};

/** The body after writing `lines` one by one, the way the app does. */
function write(lines: MeetingLine[], start = meetingBody(labels)) {
	let body = start;
	let last: Paragraph | null = null;
	for (const line of lines) {
		const next = appendLine(body, line, last, labels);
		body = body.slice(0, next.at) + next.insert + body.slice(next.at);
		last = next.paragraph;
	}
	return body;
}

test("clock", () => {
	expect(clock(0)).toBe("0:00");
	expect(clock(42.7)).toBe("0:42");
	expect(clock(725)).toBe("12:05");
	expect(clock(3723)).toBe("1:02:03");
});

test("one source speaking on stays one paragraph; another source or a pause starts a new one", () => {
	const body = write([
		{ source: "me", start: 1, end: 4, text: "Hallo zusammen." },
		{ source: "me", start: 5, end: 8, text: "Fangen wir an." },
		{ source: "others", start: 9, end: 12, text: "Gern." },
		{ source: "others", start: 50, end: 52, text: "Noch eine Frage." },
	]);
	expect(body).toBe(
		[
			"## Transkript",
			"",
			"**0:01 Ich:** Hallo zusammen. Fangen wir an.",
			"",
			"**0:09 Andere:** Gern.",
			"",
			"**0:50 Andere:** Noch eine Frage.",
			"",
		].join("\n"),
	);
});

test("a long stretch of one speaker gets a new paragraph with its time every 45 seconds", () => {
	const lines: MeetingLine[] = Array.from({ length: 12 }, (_, i) => ({
		source: "me",
		start: i * 10,
		end: i * 10 + 9,
		text: `Satz ${i}.`,
	}));
	const body = write(lines);
	expect(body.match(/\*\*\d+:\d+ Ich:\*\*/g)).toEqual([
		"**0:00 Ich:**",
		"**0:50 Ich:**",
		"**1:40 Ich:**",
	]);
});

test("text typed below the transcript meanwhile: the next line starts a paragraph after it", () => {
	let body = write([{ source: "me", start: 1, end: 2, text: "Eins." }]);
	body += "Eigene Zeile";
	body = write([{ source: "me", start: 3, end: 4, text: "Zwei." }], body);
	expect(body).toEndWith("Eigene Zeile\n\n**0:03 Ich:** Zwei.\n");
});

test("the transcript for the model: one line each, in order of time", () => {
	expect(
		transcriptText(
			[
				{ source: "others", start: 9, end: 10, text: "Gern." },
				{ source: "me", start: 1, end: 4, text: "Hallo." },
			],
			labels,
		),
	).toBe("[0:01] Ich: Hallo.\n[0:09] Andere: Gern.");
});

const summary = {
	overview: "Es ging um den Launch.",
	points: ["Termin steht"],
	decisions: [],
	tasks: ["Lena schreibt die Mail bis Freitag"],
};
const apply = (body: string) => {
	const { at, insert } = placeSummary(body, summary, labels);
	return body.slice(0, at) + insert + body.slice(at);
};

test("the summary goes on top; empty lists are left out, tasks are a checklist", () => {
	expect(apply("## Transkript\n\n**0:01 Ich:** Hallo.\n")).toBe(
		[
			"## Zusammenfassung",
			"",
			"Es ging um den Launch.",
			"",
			"### Wichtigste Punkte",
			"",
			"- Termin steht",
			"",
			"### Aufgaben",
			"",
			"- [ ] Lena schreibt die Mail bis Freitag",
			"",
			"## Transkript",
			"",
			"**0:01 Ich:** Hallo.",
			"",
		].join("\n"),
	);
});

test("notes written above the transcript follow the summary under a heading of their own", () => {
	const body = apply("Budget klären\n\n## Transkript\n\n**0:01 Ich:** Hallo.\n");
	expect(body).toContain(
		"- [ ] Lena schreibt die Mail bis Freitag\n\n## Notizen\n\nBudget klären\n\n## Transkript",
	);
	// with a heading of their own they keep it
	expect(apply("## Agenda\n- Budget\n\n## Transkript\n")).toContain(
		"Freitag\n\n## Agenda\n- Budget",
	);
});

test("a sentence's end at the start of the next text joins it; a new paragraph leaves it out", () => {
	const body = write([
		{ source: "others", start: 1, end: 4, text: "Das lösen wir bis Mitte nächster Woche" },
		{ source: "others", start: 5, end: 8, text: ". Gut, dann zur Frage" },
		{ source: "me", start: 9, end: 10, text: "? Ich bin für Januar." },
		{ source: "others", start: 30, end: 31, text: "." },
	]);
	expect(body).toBe(
		[
			"## Transkript",
			"",
			"**0:01 Andere:** Das lösen wir bis Mitte nächster Woche. Gut, dann zur Frage",
			"",
			"**0:09 Ich:** Ich bin für Januar.",
			"",
		].join("\n"),
	);
});

test("the recording goes to the top of the transcript", () => {
	const at = (body: string) => {
		const p = placeRecording(body, "Meeting.m4a", labels);
		return body.slice(0, p.at) + p.insert + body.slice(p.at);
	};
	expect(at("## Transkript\n\n**0:01 Ich:** Hallo.\n")).toBe(
		"## Transkript\n\n![[Meeting.m4a]]\n\n**0:01 Ich:** Hallo.\n",
	);
	expect(at("Notiz\n\n## Transkript\n\n")).toBe("Notiz\n\n## Transkript\n\n![[Meeting.m4a]]\n");
});

const fresh = { overview: "Neu.", points: [], decisions: [], tasks: [] };
/** Transcribed again, then summarized again, as the app does. */
const again = (body: string, lines: MeetingLine[], l = labels, known: MeetingLabels[] = []) =>
	replaceSummary(replaceTranscript(body, lines, l, known), fresh, l, known);

test("transcribed again: new transcript, new summary in place of the old; notes, recording, own lines stay", () => {
	const body = [
		"## Zusammenfassung",
		"",
		"Alt.",
		"",
		"### Aufgaben",
		"",
		"- [ ] Alt",
		"",
		"## Notizen",
		"",
		"Budget klären",
		"",
		"## Transkript",
		"",
		"![[Meeting.m4a]]",
		"",
		"**0:01 Ich:** Hello together.",
		"",
		"Eigene Zeile",
		"",
		"**0:09 Andere:** Until Friday.",
		"",
	].join("\n");
	const lines: MeetingLine[] = [
		{ source: "others", start: 9, end: 11, text: "Bis Freitag." },
		{ source: "me", start: 1, end: 3, text: "Hallo zusammen." },
	];
	// the summary stays until the new one is there
	expect(replaceTranscript(body, lines, labels)).toStartWith("## Zusammenfassung\n\nAlt.");
	expect(again(body, lines)).toBe(
		[
			"## Zusammenfassung",
			"",
			"Neu.",
			"",
			"## Notizen",
			"",
			"Budget klären",
			"",
			"## Transkript",
			"",
			"![[Meeting.m4a]]",
			"",
			"**0:01 Ich:** Hallo zusammen.",
			"",
			"**0:09 Andere:** Bis Freitag.",
			"",
			"Eigene Zeile",
			"",
		].join("\n"),
	);
	// a section after the transcript stays after it
	expect(
		replaceTranscript(
			"## Transkript\n\n**0:01 Ich:** Alt.\n\n## Danach\n\nText\n",
			[{ source: "me", start: 2, end: 3, text: "Neu." }],
			labels,
		),
	).toBe("## Transkript\n\n**0:02 Ich:** Neu.\n\n## Danach\n\nText\n");
});

test("transcribed again: a heading of one's own after the summary stays", () => {
	const body =
		"## Zusammenfassung\n\nAlt.\n\n# Meine Notizen\n\nBudget\n\n## Transkript\n\n**0:01 Ich:** Alt.\n";
	expect(again(body, [{ source: "me", start: 1, end: 2, text: "Neu." }])).toBe(
		"## Zusammenfassung\n\nNeu.\n\n# Meine Notizen\n\nBudget\n\n## Transkript\n\n**0:01 Ich:** Neu.\n",
	);
});

test("transcribed again after the app's language changed: the old headings are found, the new ones written", () => {
	const body =
		"## Zusammenfassung\n\nAlt.\n\n## Transkript\n\n![[Meeting.m4a]]\n\n**0:01 Ich:** Alt.\n";
	expect(
		again(body, [{ source: "me", start: 1, end: 2, text: "New." }], english, [english, labels]),
	).toBe("## Summary\n\nNeu.\n\n## Transcript\n\n![[Meeting.m4a]]\n\n**0:01 Me:** New.\n");
});

test("a summary written by hand is not the one replaced", () => {
	// the first summary failed; one's own came below one's notes
	const body = "Notiz\n\n## Summary\n\nMeine eigene.\n\n## Transcript\n\n**0:01 Me:** Old.\n";
	expect(again(body, [{ source: "me", start: 1, end: 2, text: "New." }], english)).toBe(
		"## Summary\n\nNeu.\n\n## Notes\n\nNotiz\n\n## Summary\n\nMeine eigene.\n\n## Transcript\n\n**0:01 Me:** New.\n",
	);
});

test("only the lines said go: a heading right below one, indented code, blank lines stay", () => {
	const body =
		"## Transkript\n\n**0:01 Ich:** Alt.\n## Entscheidungen\n\n    code\n        tiefer\n\n\nEnde\n";
	expect(replaceTranscript(body, [{ source: "me", start: 1, end: 2, text: "Neu." }], labels)).toBe(
		"## Transkript\n\n**0:01 Ich:** Neu.\n\n## Entscheidungen\n\n    code\n        tiefer\n\n\nEnde\n",
	);
});

test("lines said after a heading written during the recording are replaced too", () => {
	const body = write(
		[{ source: "me", start: 1, end: 2, text: "Eins." }],
		"## Transkript\n\n**0:00 Ich:** Null.\n\n# Meine Notizen\n\nBudget\n",
	);
	expect(body).toEndWith("Budget\n\n**0:01 Ich:** Eins.\n");
	expect(
		replaceTranscript(
			body,
			[
				{ source: "me", start: 0, end: 1, text: "Zero." },
				{ source: "me", start: 1, end: 2, text: "One." },
			],
			labels,
		),
	).toBe("## Transkript\n\n**0:00 Ich:** Zero. One.\n\n# Meine Notizen\n\nBudget\n");
});
