// App update state, fed by the web app's service worker, or in the desktop app by GitHub releases.
import type { ReleaseChanges } from "@orbis/core/release";
import { useSyncExternalStore } from "react";

/** "ready": loaded, waiting to take over; "applying": local changes go out, then one reload. */
export type UpdateState = "none" | "loading" | "ready" | "applying";

let state: UpdateState = "none";
let apply: () => void = () => {
	// nothing to apply until an update is ready
};
let check: () => Promise<boolean> = async () => false;
const listeners = new Set<() => void>();

/** What the update brings: known in the desktop app, from the release notes on GitHub. */
export interface UpdateNotes {
	/** the release page */
	page?: string;
	/** newest release first */
	changes: ReleaseChanges[];
}
let notes: UpdateNotes | null = null;
/** What the last update brought, newest release first: known in the desktop app too. */
let installed: ReleaseChanges[] = [];

export function setUpdate(next: UpdateState, run?: () => void, about?: UpdateNotes) {
	state = next;
	if (run) apply = run;
	if (about) notes = about;
	for (const f of listeners) f();
}

export function setInstalledChanges(next: ReleaseChanges[]) {
	installed = next;
	for (const f of listeners) f();
}

/** `fn` resolves true when it found one. Without a service worker nothing is ever found. */
export function setUpdateCheck(fn: () => Promise<boolean>) {
	check = fn;
}

export const applyUpdate = () => apply();
export const checkForUpdate = () => check();
const subscribe = (f: () => void) => {
	listeners.add(f);
	return () => listeners.delete(f);
};
export const useUpdate = () => useSyncExternalStore(subscribe, () => state);
export const useUpdateNotes = () => useSyncExternalStore(subscribe, () => notes);
export const useInstalledChanges = () => useSyncExternalStore(subscribe, () => installed);
