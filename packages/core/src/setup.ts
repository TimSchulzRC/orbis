// The first setup of a workspace: its settings and the presets chosen for it (presets.ts).
import type * as Y from "yjs";
import { type Lang, translate } from "./i18n";
import {
	FORMAT,
	type Item,
	type ItemInit,
	initItem,
	SETTINGS_ID,
	setMeta,
	setSchemaField,
	setSettings,
	type ViewTab,
} from "./model";
import { addPresets, DEFAULT_PRESETS, PRESETS, type PresetKey, SYS } from "./presets";
import type { Cond } from "./query";
import { keyBetween, keysFor } from "./sortkey";

export interface Writer {
	change(id: string, fn: (doc: Y.Doc) => void): void;
	get(id: string): Item | undefined;
}

/** The type's views; a type without any shows one table of all. */
export function typeTabs(type: Item, lang: Lang): ViewTab[] {
	if (type.schema?.views?.length) return type.schema.views;
	return [
		{ id: "v_all", name: translate(lang, "setup.view.all"), kind: "table", pos: keysFor(1)[0]! },
	];
}

/** What the "Notes" page lists: the notes without a type that are not in the inbox. */
export const NOTES_WHERE: Cond = { and: [{ without: "type" }, { not: { inbox: true } }] };

/** The views of the "Notes" page; without any stored, the notes that lie nowhere else. */
export function notesTabs(settings: Item | undefined, lang: Lang): ViewTab[] {
	return (
		settings?.settings?.notesViews ?? [
			{
				id: "v_loose",
				name: translate(lang, "setup.view.noPlace"),
				kind: "table",
				pos: keysFor(1)[0]!,
				where: { and: [{ without: "parents" }, { not: { pinned: true } }] },
			},
		]
	);
}

/**
 * Stores the current FORMAT, so an older app stays read-only even offline once it has synced this.
 * Runs when the server opens a workspace; a second run changes nothing.
 */
export function upgradeSetup(w: Writer) {
	const settings = w.get(SETTINGS_ID);
	if (settings && (settings.settings?.format ?? 0) < FORMAT)
		w.change(SETTINGS_ID, (doc) => setSettings(doc, { format: FORMAT }));
}

/**
 * The presets a workspace starts with, in their order under "Types" and in the phone's bar, and as
 * tiles at the top. Those already there stay as they are. Returns the new types' ids.
 */
export function startPresets(
	w: Writer,
	lang: Lang,
	keys: readonly PresetKey[],
	init: Pick<ItemInit, "createdBy" | "source" | "created"> = {},
): string[] {
	const last = (key: (i: Item) => string | undefined) =>
		PRESETS.map((k) => w.get(SYS[k]))
			.flatMap((i) => (i && key(i)) || [])
			.sort()
			.at(-1);
	let pos = last((i) => i.schema?.pos);
	let pinned = last((i) => i.pinned);
	const ids = addPresets(w, lang, keys, { ...init, find: (k) => SYS[k], newId: (k) => SYS[k] });
	for (const id of ids) {
		pos = keyBetween(pos, null);
		pinned = keyBetween(pinned, null);
		w.change(id, (d) => {
			setSchemaField(d, "pos", pos!);
			setMeta(d, { pinned: pinned! }, init.created);
		});
	}
	return ids;
}

/** With `[]` as presets there are only notes and files. Safe to run twice (fixed ids merge). */
export function runSetup(
	w: Writer,
	lang: Lang,
	origin?: string,
	presets: readonly PresetKey[] = DEFAULT_PRESETS,
) {
	startPresets(w, lang, presets, { createdBy: origin });
	if (!w.get(SETTINGS_ID))
		w.change(SETTINGS_ID, (doc) => {
			initItem(doc, { kind: "settings", title: "Settings" });
			setSettings(doc, { setupLang: lang, format: FORMAT });
		});
}
