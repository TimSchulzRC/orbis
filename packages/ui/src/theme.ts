// index.html sets <html data-theme> before the first paint to avoid a flash; this keeps it current.
import { createStore } from "./lib/store";
import { desktop } from "./platform";
import { KEYS } from "./ui/storage";

type ThemeChoice = "system" | "light" | "dark";
const KEY = KEYS.theme;
/** Page background per mode, for the browser bar and PWA status bar. */
const BAR = { light: "#f7f6f3", dark: "#121212" } as const;

const media = matchMedia("(prefers-color-scheme: dark)");

function current(): { choice: ThemeChoice; resolved: "light" | "dark" } {
	const saved = localStorage.getItem(KEY);
	if (saved === "light" || saved === "dark") return { choice: saved, resolved: saved };
	return { choice: "system", resolved: media.matches ? "dark" : "light" };
}

const theme = createStore(current());
/** `resolved` is for canvas drawings that read colours once. */
export const useTheme = theme.use;

function apply() {
	const now = current();
	const dark = now.resolved === "dark";
	document.documentElement.dataset.theme = now.resolved;
	desktop?.theme(now.choice);
	document.querySelector('meta[name="theme-color"]')?.setAttribute("content", BAR[now.resolved]);
	document
		.querySelector('link[rel="icon"]')
		?.setAttribute("href", dark ? "/icon-dark.svg" : "/icon.svg");
	theme.set(now);
}

export function setTheme(choice: ThemeChoice) {
	if (choice === "system") localStorage.removeItem(KEY);
	else localStorage.setItem(KEY, choice);
	apply();
}

media.addEventListener("change", () => theme.get().choice === "system" && apply());
window.addEventListener("storage", (e) => e.key === KEY && apply()); // another tab chose
apply();
