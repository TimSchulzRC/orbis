// Whether the sidebar draws the faint lines along an open row's entries (this device; on unless
// turned off in the settings).
import { useSyncExternalStore } from "react";
import { KEYS, readJSON, writeJSON } from "./storage";

const listeners = new Set<() => void>();
const read = () => readJSON<boolean>(KEYS.sidebarLines, true);
const notify = () => {
	for (const l of listeners) l();
};

export function setTreeLines(on: boolean) {
	if (on) localStorage.removeItem(KEYS.sidebarLines);
	else writeJSON(KEYS.sidebarLines, false);
	notify();
}

// another tab chose
window.addEventListener("storage", (e) => e.key === KEYS.sidebarLines && notify());

export const useTreeLines = () =>
	useSyncExternalStore((l) => {
		listeners.add(l);
		return () => listeners.delete(l);
	}, read);
