import { afterAll, expect, test } from "bun:test";
import { join } from "node:path";
import {
	EX_ARTICLE,
	EXAMPLE,
	exampleFiles,
	fileFacts,
	listExamples,
	removeExamples,
	restoreExamples,
	writeExamples,
} from "@orbis/core/examples";
import type { Lang } from "@orbis/core/i18n";
import { touch } from "@orbis/core/model";
import { inbox } from "@orbis/core/placement";
import { SYS } from "@orbis/core/presets";
import { runQuery } from "@orbis/core/query";
import { findBlocks, readBlock } from "@orbis/core/query-blocks";
import { runSetup } from "@orbis/core/setup";
import { Blobs, sha256 } from "@orbis/server/blobs";
import { setUp } from "@orbis/server/setup";
import { Store } from "@orbis/server/store";
import { MemRepo, removeTempDirs, tempDir } from "../support/helpers";

afterAll(removeTempDirs);

// German by default: these tests check the German examples
function world(lang: Lang = "de") {
	const m = new MemRepo();
	runSetup(m.writer, lang, ["project"]);
	const files = Object.fromEntries(
		exampleFiles(lang).map((f) => [f.key, fileFacts(f, sha256(f.bytes))]),
	);
	writeExamples(m.writer, lang, files);
	return m;
}
const blockTitles = (m: MemRepo, body: string, i: number, thisId?: string) => {
	const ix = m.index();
	return runQuery(readBlock(findBlocks(body)[i]!.src, ix).def, { ix, thisId }).items.map(
		(x) => x.title,
	);
};

for (const lang of ["de", "en"] as Lang[])
	test(`the examples (${lang}): marked, linked, in the language of the setup`, () => {
		const m = world(lang);
		const ix = m.index();
		const ex = ix.live.filter((i) => i.source === EXAMPLE);
		expect(ex.length).toBeGreaterThanOrEqual(30);
		expect(ex.length).toBeLessThanOrEqual(45);
		// every [[link]] of the examples finds its target, also the embedded image and the PDF
		for (const i of ex) expect(ix.missingLinks(i)).toEqual([]);
		expect(ix.get("ex-welcome")!.title).toBe(
			lang === "de" ? "So funktioniert Orbis" : "How Orbis works",
		);
		// progress across levels
		expect(ix.parentOf("ex-relaunch")).toBe("ex-nordlicht");
		expect(ix.progress("ex-relaunch").done).toBe(2);
		// the books: a ready-made type, the progress from the pages; the client's contact
		expect(ix.typePlural(SYS.book)).toBe(lang === "de" ? "Bücher" : "Books");
		expect(ix.progressOf(ix.get("ex-b-moor")!)).toEqual({ done: 120, total: 280, numbers: true });
		expect(ix.textLinks(ix.get("ex-nordlicht")!).map((l) => l.to)).toEqual(["ex-p-mara"]);
		// the inbox: four entries, one bundle; the idea mentions the project
		expect(
			inbox(ix)
				.map((i) => i.id)
				.sort(),
		).toEqual(["ex-i-bike", "ex-i-podcast", "ex-i-references", "ex-i-trip"]);
		expect(ix.textLinks(ix.get("ex-i-references")!).map((l) => l.to)).toEqual(["ex-relaunch"]);
		// the query page and the reading list
		expect(blockTitles(m, ix.get("ex-week")!.body, 0).length).toBe(3);
		expect(blockTitles(m, ix.get("ex-personal")!.body, 0, "ex-personal").length).toBe(3);
		expect(blockTitles(m, ix.get("ex-work")!.body, 0, "ex-work")).toContain(
			lang === "de" ? "Website-Relaunch" : "Website relaunch",
		);
	});

test("running the examples twice adds nothing", () => {
	const m = world();
	const before = m.index().live.length;
	writeExamples(m.writer, "de", {});
	expect(m.index().live.length).toBe(before);
});

test("removing the examples: unchanged ones by default, types only when nothing is left of them", () => {
	const m = world();
	// edited by the user, and one with an own entry below it: both marked, not chosen by default
	m.change("ex-b-city", (d) => touch(d, Date.now() + 1000));
	const own = m.add({ title: "My note", parent: "ex-learn" });
	const ownBook = m.add({ title: "My book", type: EX_ARTICLE, parent: own });
	const list = listExamples(m.index());
	const by = (id: string) => list.find((e) => e.id === id)!;
	expect(by("ex-b-city").changed).toBe(true);
	expect(by("ex-learn").changed).toBe(true);
	expect(by("ex-relaunch").changed).toBe(false);
	expect(by(EX_ARTICLE).inUse).toBe(true);
	expect(list.at(-1)!.isType).toBe(true);

	const chosen = list.filter((e) => !e.changed && !e.inUse).map((e) => e.id);
	const removed = removeExamples(m.writer, m.index(), [...chosen, EX_ARTICLE]);
	const ix = m.index();
	expect(ix.get("ex-relaunch")).toBeUndefined();
	expect(ix.get("ex-b-city")).toBeDefined();
	expect(ix.get("ex-learn")).toBeDefined();
	expect(ix.get(own)).toBeDefined();
	// Person goes (its people went), Book stays (one book was kept), Article stays (an own entry)
	expect(ix.types.has(SYS.person)).toBe(false);
	expect(ix.types.has(SYS.book)).toBe(true);
	expect(ix.types.has(EX_ARTICLE)).toBe(true);
	// Project was chosen for the workspace and stays; Task only came with the examples
	expect(ix.types.has(SYS.project)).toBe(true);
	expect(ix.types.has(SYS.task)).toBe(false);
	expect(ix.get(ownBook)).toBeDefined();
	// nothing of the user's own: only examples
	expect(removed).not.toContain(own);

	restoreExamples(m.writer, removed);
	expect(m.index().get("ex-relaunch")).toBeDefined();
	expect(m.index().types.has(SYS.person)).toBe(true);
});

test("removeExamples ignores ids that are not examples", () => {
	const m = world();
	const own = m.add({ title: "My own" });
	expect(removeExamples(m.writer, m.index(), [own, SYS.project])).toEqual([]);
	expect(m.index().get(own)).toBeDefined();
	expect(m.index().types.has(SYS.project)).toBe(true);
});

test("on the server: set up with the examples, the files' contents stored", async () => {
	const dir = tempDir("orbis-ex-");
	const store = new Store(dir);
	const blobs = new Blobs(join(dir, "blobs"), store);
	await setUp(store, blobs, "de", { examples: true });
	const files = store.live().filter((r) => r.source === EXAMPLE && r.file);
	expect(files.map((f) => f.file!.filetype).sort()).toEqual(["image", "pdf"]);
	for (const f of files) expect(blobs.has(f.file!.hash)).toBe(true);
	expect(files.find((f) => f.file!.filetype === "pdf")!.file!.pages).toBe(1);
	expect(store.records.get(SYS.project)).toBeDefined();
});
