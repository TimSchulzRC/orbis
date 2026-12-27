// Settings open as a dialog over the current page, either the app's or one workspace's (`space`),
// each at one of its sections; "#/settings" opens them too, and any other address closes them
// (e.g. Back).
import { createStore } from "../lib/store";

/** The app's sections by group, in the order the dialog lists them. */
export const APP_GROUPS = {
	general: ["appearance", "shortcuts", "files", "account", "workspaces", "about"],
	dictation: ["dictation", "dictionary", "history"],
} as const;
export type AppGroup = keyof typeof APP_GROUPS;
export type AppSection = (typeof APP_GROUPS)[AppGroup][number];
export const APP_SECTIONS: readonly AppSection[] = Object.values(APP_GROUPS).flat();
export const SPACE_SECTIONS = ["general", "members", "agents", "sync"] as const;
export type SpaceSection = (typeof SPACE_SECTIONS)[number];
export type Section = AppSection | SpaceSection;

/** The account of the app's own server among the accounts (the others: their server's address). */
export const OWN_ACCOUNT = "";

interface OpenSettings {
	/** the address they were opened on */
	at: string;
	/** the workspace whose settings these are; null: the app's */
	space: string | null;
	/** none: the first one */
	section?: Section;
	/** one account of several, on its own page within "account" (OWN_ACCOUNT or a further server's address) */
	account?: string;
}
const open = createStore<OpenSettings | null>(null);
export const settingsOpen = open.get;
export const useSettingsOpen = open.use;
const at = () => open.get()?.at ?? location.hash;

/** The app's settings. Takes no argument: safe as an onClick. */
export const openSettings = () => open.set({ at: at(), space: null });
/** The app's settings at `section` (from a workspace's: back to the list of workspaces). */
export const openSettingsAt = (section?: AppSection) =>
	open.set({ at: at(), space: null, section });
/** The settings of workspace `id`, in the same dialog. */
export const openSpaceSettings = (id: string, section?: SpaceSection) =>
	open.set({ at: at(), space: id, section });

const change = (patch: Partial<OpenSettings>) => {
	const now = open.get();
	if (now) open.set({ ...now, ...patch });
};
/** Another section of what is open. */
export const showSection = (section: Section) => change({ section, account: undefined });
/** One account's page in the app's "account" section; without one, the list of accounts. */
export const showAccount = (account?: string) =>
	change({ space: null, section: "account", account });
export const closeSettings = () => open.set(null);
addEventListener("hashchange", () => {
	const now = open.get();
	if (now && location.hash !== now.at) closeSettings();
});
