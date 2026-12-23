// Quick capture in an inbox view: a typed line names its place ("Garten: …" or "@Garten") and its
// due date (the last words). What is not recognized for sure stays in the title as typed.
import { describe, expect, test } from "bun:test";
import {
	captureInit,
	type PlaceCandidate,
	parseCapture,
	placeCandidates,
} from "@orbis/core/capture";
import { runSetup, SYS } from "@orbis/core/setup";
import { addCard, CARD, MemRepo } from "../support/helpers";

// a Wednesday
const today = "2026-12-09";
const places: PlaceCandidate[] = [
	{ id: "garden", title: "Garten" },
	{ id: "lake", title: "Haus am See" },
	{ id: "tax", title: "Fragen zum Vertrag" },
	{ id: "m", title: "MAX" },
];
const read = (text: string, more: Partial<Parameters<typeof parseCapture>[1]> = {}) =>
	parseCapture(text, { places, dates: true, today, ...more });

describe("the place", () => {
	test('"Name:" at the start names a place by its whole title, in any case', () => {
		expect(read("Garten: Hecke schneiden")).toEqual({
			title: "Hecke schneiden",
			place: { id: "garden", title: "Garten", token: "Garten:" },
		});
		expect(read("garten:  Hecke schneiden").place?.id).toBe("garden");
		expect(read("MAX: Peter wegen Übergabe antworten")).toMatchObject({
			title: "Peter wegen Übergabe antworten",
			place: { id: "m" },
		});
		expect(read("Haus am See: Fenster putzen").place?.id).toBe("lake");
	});

	test('"@Name" anywhere, also several words, a start of a title or with a comma after it', () => {
		expect(read("Hecke schneiden @Garten")).toMatchObject({
			title: "Hecke schneiden",
			place: { id: "garden", token: "@Garten" },
		});
		expect(read("Peter @max, wegen Übergabe fragen")).toMatchObject({
			title: "Peter wegen Übergabe fragen",
			place: { id: "m", token: "@max," },
		});
		expect(read("@Haus am See Fenster putzen")).toMatchObject({
			title: "Fenster putzen",
			place: { id: "lake", token: "@Haus am See" },
		});
		expect(read("Hecke @Gar schneiden").place?.id).toBe("garden");
	});

	test("what is no place for sure stays text: no such title, a part of one, several, a mail address", () => {
		expect(read("Frage: wie geht das")).toEqual({ title: "Frage: wie geht das" });
		// "Name:" needs the whole title, also where one title starts with it
		expect(read("Fragen: wie geht das").place).toBeUndefined();
		expect(read("Hecke @Ha schneiden").place?.id).toBe("lake");
		expect(read("Hecke @x schneiden").place).toBeUndefined();
		expect(read("Hecke @ schneiden").place).toBeUndefined();
		expect(read("Mail an peter@garten.de").place).toBeUndefined();
		expect(read("10:30 Garten").place).toBeUndefined();
		expect(read("https://garten.de ansehen").place).toBeUndefined();
		const twice = [...places, { id: "garden2", title: "garten" }];
		expect(read("Garten: Hecke schneiden", { places: twice })).toEqual({
			title: "Garten: Hecke schneiden",
		});
		expect(read("Hecke @Garten", { places: twice }).place).toBeUndefined();
		// nothing left to be the title
		expect(read("Garten:").place).toBeUndefined();
		expect(read("@Garten")).toEqual({ title: "@Garten" });
	});

	test("taken back, the place stays text", () => {
		expect(read("Garten: Hecke schneiden", { keep: { place: "Garten:" } })).toEqual({
			title: "Garten: Hecke schneiden",
		});
	});
});

describe("the due date", () => {
	test("the last words, as the server reads dates, in German and English", () => {
		const due = (text: string) => read(`Hecke schneiden ${text}`).due?.date;
		expect(due("heute")).toBe("2026-12-09");
		expect(due("morgen")).toBe("2026-12-10");
		expect(due("übermorgen")).toBe("2026-12-11");
		expect(due("Fr")).toBe("2026-12-11");
		expect(due("Freitag")).toBe("2026-12-11");
		expect(due("Mi")).toBe("2026-12-16");
		expect(due("10.12.")).toBe("2026-12-10");
		expect(due("2026-12-10")).toBe("2026-12-10");
		expect(due("+3d")).toBe("2026-12-12");
		expect(due("in 3 Tagen")).toBe("2026-12-12");
		expect(due("tomorrow")).toBe("2026-12-10");
		expect(due("Friday")).toBe("2026-12-11");
		expect(due("day after tomorrow")).toBe("2026-12-11");
		// a day without a year that has passed means the next one
		expect(due("5.1.")).toBe("2027-01-05");
		expect(read("Hecke schneiden in 3 Tagen")).toEqual({
			title: "Hecke schneiden",
			due: { date: "2026-12-12", token: "in 3 Tagen" },
		});
	});

	test("with the place: both go, in either order", () => {
		expect(read("Garten: Hecke schneiden Fr")).toEqual({
			title: "Hecke schneiden",
			place: { id: "garden", title: "Garten", token: "Garten:" },
			due: { date: "2026-12-11", token: "Fr" },
		});
		expect(read("Hecke schneiden morgen @Garten")).toMatchObject({
			title: "Hecke schneiden",
			place: { id: "garden" },
			due: { date: "2026-12-10" },
		});
	});

	test("words that only look like a date stay text", () => {
		expect(read("Things to do")).toEqual({ title: "Things to do" });
		expect(read("Lass es so")).toEqual({ title: "Lass es so" });
		expect(read("Klären, was gestern war")).toEqual({ title: "Klären, was gestern war" });
		expect(read("Termin vom 2026-01-10")).toEqual({ title: "Termin vom 2026-01-10" });
		expect(read("Heute wichtig: Steuer")).toEqual({ title: "Heute wichtig: Steuer" });
		// nothing left to be the title
		expect(read("morgen")).toEqual({ title: "morgen" });
	});

	test("only for a type with a due date; taken back, it stays text", () => {
		expect(read("Hecke schneiden morgen", { dates: false })).toEqual({
			title: "Hecke schneiden morgen",
		});
		expect(read("Hecke schneiden morgen", { keep: { due: "morgen" } })).toEqual({
			title: "Hecke schneiden morgen",
		});
	});
});

describe("in a workspace", () => {
	const setup = () => {
		const m = new MemRepo();
		runSetup(m.writer, "de");
		addCard(m.writer);
		return m;
	};

	test("the places: where entries of the type lie, entries of those types, the type's project", () => {
		const m = setup();
		m.add({ title: "Garten", type: SYS.project });
		m.add({ title: "Umzug", type: SYS.project });
		const area = m.add({ title: "Haushalt" });
		const call = m.add({ title: "Anrufen", type: SYS.task, parents: [area] });
		m.add({ title: "Rückruf", type: SYS.task, parents: [call] });
		m.add({ title: "Unteraufgabe woanders", type: SYS.task });
		// where only cards lie is no place for a task
		const books = m.add({ title: "Bücher" });
		m.add({ title: "Ein Buch", type: CARD, parents: [books] });
		const titles = placeCandidates(m.index(), { type: SYS.task })
			.map((i) => i.title)
			.sort();
		expect(titles).toEqual(["Anrufen", "Garten", "Haushalt", "Umzug"]);
		expect(placeCandidates(m.index(), { type: CARD }).map((i) => i.id)).toEqual([books]);
	});

	test("a line becomes what the view asks for, with its place as home and its due date", () => {
		const m = setup();
		const garden = m.add({ title: "Garten", type: SYS.project });
		const area = m.add({ title: "Haushalt" });
		const got = captureInit(
			m.index(),
			{ and: [{ type: SYS.task }, { in: { id: area } }] },
			"Garten: Hecke schneiden morgen",
			undefined,
			today,
		)!;
		expect(got.init).toMatchObject({
			type: SYS.task,
			title: "Hecke schneiden",
			parents: [garden, area],
			props: { p_due: "2026-12-10" },
		});
		// a type without a due date keeps the date as text
		const card = captureInit(m.index(), { type: CARD }, "Lesen morgen", undefined, today)!;
		expect(card.init).toMatchObject({ type: CARD, title: "Lesen morgen", parents: [] });
	});
});
