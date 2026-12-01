// A meeting's note: the transcript grows paragraph by paragraph, the summary goes on top.
import { expect, test } from "bun:test";
import {
	appendLine,
	clock,
	type MeetingLabels,
	type MeetingLine,
	meetingBody,
	type Paragraph,
	placeSummary,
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
