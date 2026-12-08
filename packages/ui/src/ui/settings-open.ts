// Settings open as a dialog over the current page, either the app's or one workspace's (`space`),
// each at one of its sections; "#/settings" opens them too, and any other address closes them
// (e.g. Back).
import { useSyncExternalStore } from "react";

/**
 * The groups of the app's settings, each with its sections, in the order the dialog lists them:
 * "general" (what is not dictation), "dictation" (its settings, the dictionary, the history).
 */
export const APP_GROUPS = {
	general: ["general", "files", "account", "workspaces"],
	dictation: ["dictation", "dictionary", "history"],
} as const;
export type AppGroup = keyof typeof APP_GROUPS;
export type AppSection = (typeof APP_GROUPS)[AppGroup][number];
/** The sections of the app's settings and of a workspace's (one group without a name). */
export const APP_SECTIONS: readonly AppSection[] = Object.values(APP_GROUPS).flat();
export const SPACE_SECTIONS = ["general", "members", "capture", "agents", "sync"] as const;
export type SpaceSection = (typeof SPACE_SECTIONS)[number];
export type Section = AppSection | SpaceSection;

// `at`: the address it was opened on; `section` undefined: the first one
let open: { at: string; space: string | null; section?: Section } | null = null;
const listeners = new Set<() => void>();
const set = (next: typeof open) => {
	open = next;
	for (const f of listeners) f();
};
const at = () => open?.at ?? location.hash;

/** The app's settings. Takes no argument: safe as an onClick. */
export const openSettings = () => set({ at: at(), space: null });
/** The app's settings at `section` (from a workspace's: back to the list of workspaces). */
export const openSettingsAt = (section?: AppSection) => set({ at: at(), space: null, section });
/** The settings of workspace `id`, in the same dialog. */
export const openSpaceSettings = (id: string, section?: SpaceSection) =>
	set({ at: at(), space: id, section });
/** Another section of what is open. */
export const showSection = (section: Section) => open && set({ ...open, section });
export const closeSettings = () => set(null);
addEventListener("hashchange", () => open !== null && location.hash !== open.at && closeSettings());

/** Whether the dialog is open (null: not), and with which workspace's settings (`space` null: the app's). */
export const settingsOpen = () => open;
export const useSettingsOpen = () =>
	useSyncExternalStore((f) => {
		listeners.add(f);
		return () => listeners.delete(f);
	}, settingsOpen);
