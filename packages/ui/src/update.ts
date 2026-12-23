// App update state, fed by the web app's service worker, or in the desktop app by GitHub releases.
import type { ReleaseNotes } from "@orbis/core/release";
import { useSyncExternalStore } from "react";

/** "ready": loaded, waiting to take over; "applying": local changes go out, then one reload. */
export type UpdateState = "none" | "loading" | "ready" | "applying";

let state: UpdateState = "none";
let apply: () => void = () => {
	// nothing to apply until an update is ready
};
let check: () => Promise<boolean> = async () => false;
const listeners = new Set<() => void>();

// known in the desktop app only, from the release notes on GitHub
/** What the update brings. */
let notes: ReleaseNotes | null = null;
/** What the version running now brought. */
let installed: ReleaseNotes | null = null;

export function setUpdate(next: UpdateState, run?: () => void, about?: ReleaseNotes) {
	state = next;
	if (run) apply = run;
	if (about) notes = about;
	for (const f of listeners) f();
}

export function setInstalledNotes(next: ReleaseNotes | null) {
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
export const useInstalledNotes = () => useSyncExternalStore(subscribe, () => installed);
