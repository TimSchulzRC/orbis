import type { Index } from "@orbis/core/graph";
import { LANGS, type Lang } from "@orbis/core/i18n";
import { type Item, type ItemInit, initType, newId, SETTINGS_ID } from "@orbis/core/model";
import { freshColor } from "@orbis/core/palette";
import { addPresets, type PresetKey, presetType } from "@orbis/core/presets";
import type { Repo } from "@orbis/sync";
import { openItem } from "./hooks";
import { getLang } from "./i18n";
import { repo as current } from "./repo";
import { KEYS } from "./ui/storage";

export function createAndOpen(init: ItemInit, repo: Repo = current, space?: string) {
	const id = repo.create(init);
	openItem(id, { space, query: "?new=1" });
	return id;
}

/** Nothing written and nothing hangs on it: an item opened new and left so is discarded. */
export function isBlank(item: Item, ix: Index): boolean {
	return (
		!item.title.trim() &&
		!item.body.trim() &&
		!item.rules.trim() &&
		!item.tags.length &&
		!item.refs.length &&
		!item.updates.length &&
		!ix.childrenOf(item.id).length &&
		!ix.backlinks(item.id).length &&
		!Object.keys(item.extra).length
	);
}

const RECENT = KEYS.recentPlaces;
const RECENT_SHOWN = 6;
/** Kept larger than shown because the list is shared by all workspaces. */
const RECENT_KEPT = 30;

function storedPlaces(): string[] {
	try {
		const ids = JSON.parse(localStorage.getItem(RECENT) ?? "[]");
		return Array.isArray(ids) ? ids.filter((x): x is string => typeof x === "string") : [];
	} catch {
		return [];
	}
}
/** Newest first. */
export function recentPlaces(repo: Repo = current): string[] {
	const ix = repo.index();
	return storedPlaces()
		.filter((id) => ix.get(id)?.kind === "note")
		.slice(0, RECENT_SHOWN);
}
/** One list for all workspaces; each reads only its own ids. */
export function rememberPlace(id: string) {
	const ids = [id, ...storedPlaces().filter((x) => x !== id)].slice(0, RECENT_KEPT);
	localStorage.setItem(RECENT, JSON.stringify(ids));
}

export function createType(name: string, repo: Repo = current): string {
	const id = newId();
	repo.change(id, (d) =>
		initType(
			d,
			{ name, color: freshColor([...repo.index().types.values()].map((x) => x.schema.color)) },
			{ createdBy: repo.origin },
		),
	);
	return id;
}

/** The language a workspace was set up in: its types are named in it. */
export function workspaceLang(ix: Index): Lang {
	const lang = ix.all.get(SETTINGS_ID)?.settings?.setupLang;
	return LANGS.find((l) => l === lang) ?? getLang();
}

/** Adds ready-made types, connected with those the workspace has. Returns their ids. */
export function addPresetTypes(keys: PresetKey[], repo: Repo = current): string[] {
	const ix = repo.index();
	return addPresets(repo.writer, workspaceLang(ix), keys, {
		find: (key) => presetType(ix, key),
		newId,
		createdBy: repo.origin,
	});
}
