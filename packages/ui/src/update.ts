// App update state, fed by the web app's service worker, or in the desktop app by GitHub releases.
import type { ReleaseChanges } from "@orbis/core/release";
import { createStore } from "./lib/store";

/** "ready": loaded, waiting to take over; "applying": local changes go out, then one reload. */
type UpdateState = "none" | "loading" | "ready" | "applying";
/** What the update brings: known in the desktop app, from the release notes on GitHub. */
export interface UpdateNotes {
	/** the release page */
	page?: string;
	/** newest release first */
	changes: ReleaseChanges[];
}

const state = createStore<UpdateState>("none");
const notes = createStore<UpdateNotes | null>(null);
/** What the last update brought, newest release first: known in the desktop app too. */
const installed = createStore<ReleaseChanges[]>([]);
export const useUpdate = state.use;
export const useUpdateNotes = notes.use;
export const useInstalledChanges = installed.use;
export const setInstalledChanges = installed.set;

let apply: () => void = () => {
	// nothing to apply until an update is ready
};
export function setUpdate(next: UpdateState, run?: () => void, about?: UpdateNotes) {
	if (run) apply = run;
	if (about) notes.set(about);
	state.set(next);
}
export const applyUpdate = () => apply();

let check: () => Promise<boolean> = async () => false;
/** `fn` resolves true when it found one. Without a service worker nothing is ever found. */
export function setUpdateCheck(fn: () => Promise<boolean>) {
	check = fn;
}
export const checkForUpdate = () => check();
