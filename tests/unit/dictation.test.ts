// The shapes dictation keeps (packages/core/src/dictation.ts): a shortcut as the keyboard shows
// it, and the dictionary read tolerantly, with what is learned from corrections.
import { expect, test } from "bun:test";
import { learnWord, readShortcut, readWords, shortcutLabel } from "@orbis/core/dictation";
import { makeT } from "@orbis/core/i18n";

test("a shortcut's label: modifiers in the Mac's order, the key as it types, sides of a modifier", () => {
	const de = makeT("de");
	const en = makeT("en");
	expect(shortcutLabel({ key: 63, mods: [] }, de)).toBe("fn");
	expect(shortcutLabel({ key: 54, mods: [] }, de)).toBe("rechte ⌘");
	expect(shortcutLabel({ key: 58, mods: [] }, en)).toBe("left ⌥");
	// modifiers together: the side does not count
	expect(shortcutLabel({ key: 61, mods: ["ctrl"] }, de)).toBe("⌃⌥");
	expect(shortcutLabel({ key: 55, mods: ["shift", "opt"] }, en)).toBe("⌥⇧⌘");
	expect(shortcutLabel({ key: 63, mods: ["ctrl"] }, de)).toBe("fn ⌃");
	expect(shortcutLabel({ key: 2, mods: ["cmd", "ctrl", "opt"], char: "d" }, de)).toBe("⌃⌥⌘D");
	expect(shortcutLabel({ key: 96, mods: [] }, de)).toBe("F5");
	expect(shortcutLabel({ key: 96, mods: ["shift"] }, de)).toBe("⇧ F5");
	expect(shortcutLabel({ key: 49, mods: ["opt"] }, de)).toBe("⌥ Leertaste");
	expect(shortcutLabel({ key: 123, mods: ["ctrl"] }, de)).toBe("⌃←");
});

test("a shortcut from stored JSON", () => {
	expect(readShortcut({ key: 2, mods: ["opt", "fn", "cmd"], char: "d" })).toEqual({
		key: 2,
		mods: ["opt", "cmd"],
		char: "d",
	});
	expect(readShortcut("fn")).toBeNull();
	expect(readShortcut({ key: 1.5, mods: [] })).toBeNull();
	expect(readShortcut({ key: 400 })).toBeNull();
});

test("the dictionary: trimmed, each word once, its spellings joined", () => {
	expect(
		readWords([
			{ word: "  Seeburger ", heard: [" See  Burger", "seeburger", "See Burger", 1] },
			{ word: "seeburger", heard: ["Seeburg"] },
			{ word: "", heard: ["x"] },
			{ word: "BIS", learned: true },
			null,
		]),
	).toEqual([
		{ word: "Seeburger", heard: ["See Burger", "Seeburg"] },
		{ word: "BIS", heard: [], learned: true },
	]);
});

test("learned: a new word, or one more spelling of a known one", () => {
	const words = readWords([{ word: "Seeburger", heard: ["See Burger"] }]);
	expect(learnWord(words, "Seeburger", "Seeburg")).toEqual([
		{ word: "Seeburger", heard: ["See Burger", "Seeburg"] },
	]);
	expect(learnWord(words, "Tippern", "Zickern")).toEqual([
		{ word: "Seeburger", heard: ["See Burger"] },
		{ word: "Tippern", heard: ["Zickern"], learned: true },
	]);
});
