import { sameValue } from "@orbis/core/equal";
import type { Index } from "@orbis/core/graph";
import type { Repo } from "@orbis/sync";
import {
	type KeyboardEvent as ReactKeyboardEvent,
	useCallback,
	useContext,
	useEffect,
	useEffectEvent,
	useRef,
	useState,
	useSyncExternalStore,
} from "react";
import { activeSpace } from "./accounts";
import { navigate, parseHash, spaceHref } from "./address";
import { files } from "./files";
import { PHONE } from "./lib/platform";
import { repo } from "./repo";
import { ScopeContext } from "./scope";
import { readJSON, writeJSON } from "./ui/storage";

/** The replica of this part of the page, for what a click does: never re-renders. */
export const useScopedRepo = () => useContext(ScopeContext)?.repo ?? repo;

/** Re-renders on changes to the entries of this part of the page (it may be another workspace's). */
export function useRepo() {
	const scoped = useScopedRepo();
	useSyncExternalStore(scoped.subscribe, scoped.getVersion);
	return scoped;
}

/** Re-renders on changes to the sync status and the live activity, too. */
export function useSyncedRepo() {
	const scoped = useRepo();
	useSyncExternalStore(scoped.subscribe, scoped.getStatusVersion);
	return scoped;
}

/** One value read from the replica: re-renders only when it changes. */
export function useRepoValue<T>(read: (repo: Repo) => T): T {
	const scoped = useScopedRepo();
	return useSyncExternalStore(scoped.subscribe, () => read(scoped));
}

/** What `read` finds in the entries: re-renders only when that changes. For rows, of which there are many. */
export function useIndexValue<T>(read: (ix: Index) => T): T {
	const scoped = useScopedRepo();
	const known = useRef<{ repo: Repo; read: typeof read; version: number; value: T }>(null);
	return useSyncExternalStore(scoped.subscribe, () => {
		const version = scoped.getVersion();
		const last = known.current;
		if (last?.repo === scoped && last.read === read && last.version === version) return last.value;
		const next = read(scoped.index());
		const value = last && sameValue(last.value, next) ? last.value : next;
		known.current = { repo: scoped, read, version, value };
		return value;
	});
}

export { navigate, parseHash, spaceHref };

export function useIndex() {
	return useRepo().index();
}

export const useFiles = () => useContext(ScopeContext)?.files ?? files;
export const useSpaceId = () => useContext(ScopeContext)?.id ?? activeSpace()?.id;

interface Route {
	path: string; // without the title slug after an item's id
	parts: string[];
	query: URLSearchParams;
	space?: string;
}

// The title after an item's id ("/i/<id>/<title>") is only for people reading the address.
function parse(): Route {
	const { space, rest } = parseHash();
	const [whole, qs] = rest.split("?");
	const path = whole!.startsWith("/i/") ? whole!.split("/").slice(0, 3).join("/") : whole!;
	return {
		path,
		parts: path.split("/").filter(Boolean).map(safeDecode),
		query: new URLSearchParams(qs ?? ""),
		space,
	};
}

function safeDecode(s: string) {
	try {
		return decodeURIComponent(s);
	} catch {
		return s;
	}
}

let route = parse();
const routeListeners = new Set<() => void>();
const sameRoute = (a: Route, b: Route) =>
	a.path === b.path && a.space === b.space && a.query.toString() === b.query.toString();
const reroute = () => {
	const next = parse();
	if (sameRoute(route, next)) return; // only the title behind an item's id is new
	route = next;
	for (const f of routeListeners) f();
};
window.addEventListener("hashchange", reroute);
const onRoute = (f: () => void) => {
	routeListeners.add(f);
	return () => routeListeners.delete(f);
};

export const useRoute = () => useSyncExternalStore(onRoute, () => route);

/** Whether the address is such a one: re-renders only when that changes. */
export const useRouteIs = (test: (route: Route) => boolean) =>
	useSyncExternalStore(onRoute, () => test(route));

/** Whether the open page is this item's, for what a click does. */
export const isOpenItem = (id: string) => route.parts[0] === "i" && route.parts[1] === id;

function replaceHash(hash: string) {
	history.replaceState(history.state, "", `#${hash}`);
	reroute();
}

/** `null` removes a parameter; no history entry. */
export function setParams(params: Record<string, string | null>) {
	const [path, qs] = location.hash.replace(/^#/, "").split("?");
	const query = new URLSearchParams(qs ?? "");
	for (const [k, v] of Object.entries(params)) v === null ? query.delete(k) : query.set(k, v);
	const next = query.toString();
	if (next !== (qs ?? "")) replaceHash(path + (next ? `?${next}` : ""));
}

/** Ids like "sys:project" keep their colon: allowed in a path and easier to read. */
const seg = (s: string) => encodeURIComponent(s).replace(/%3A/gi, ":");

export const itemPath = (id: string) => `/i/${seg(id)}`;
export const itemHref = (id: string) => `#${itemPath(id)}`;

const MAX_SLUG = 60;

/** "Projektplan Q4" → "projektplan-q4" */
function slug(title: string) {
	const umlauts: Record<string, string> = { ä: "ae", ö: "oe", ü: "ue", ß: "ss" };
	return title
		.toLowerCase()
		.replace(/[äöüß]/g, (c) => umlauts[c]!)
		.normalize("NFKD")
		.replace(/[\u0300-\u036f]/g, "")
		.replace(/[^a-z0-9]+/g, "-")
		.slice(0, MAX_SLUG)
		.replace(/^-+|-+$/g, "");
}

/** Puts the title after the item's id in the address, so a shared link says where it leads. */
export function showTitle(title: string) {
	const [path, qs] = location.hash.replace(/^#/, "").split("?");
	const at = /^((?:\/w\/[^/?]+)?\/i\/[^/]+)/.exec(path!)?.[1];
	if (!at) return;
	const titleSlug = slug(title);
	const next = at + (titleSlug ? `/${titleSlug}` : "") + (qs ? `?${qs}` : "");
	if (next !== location.hash.replace(/^#/, "")) replaceHash(next);
}

export const openItem = (
	id: string,
	opts: { space?: string; replace?: boolean; query?: string } = {},
) => navigate(itemPath(id) + (opts.query ?? ""), opts);

/** For a page that is gone (deleted, left). */
export const leavePage = () => (history.length > 1 ? history.back() : navigate("/"));

// The Navigation API knows the app's own entries only, so "back" never leaves the app. A browser
// without it keeps both ways open: a step with nothing behind it does nothing.
const entries: Navigation | undefined = window.navigation;
const ways = () => (entries ? Number(entries.canGoBack) + 2 * Number(entries.canGoForward) : 3);

/** Whether there is a page before and after this one, as in a browser's toolbar. */
export function useHistoryWays() {
	const open = useSyncExternalStore((f) => {
		entries?.addEventListener("currententrychange", f);
		return () => entries?.removeEventListener("currententrychange", f);
	}, ways);
	return { back: open % 2 === 1, forward: open >= 2 };
}

/** Names the workspace, so a link opened in a new tab lands there too. */
export function useItemHref() {
	const space = useSpaceId();
	return (id: string) => spaceHref(space, itemPath(id));
}

export function useMediaQuery(q: string) {
	const [matches, setMatches] = useState(() => matchMedia(q).matches);
	useEffect(() => {
		const mq = matchMedia(q);
		const on = () => setMatches(mq.matches);
		mq.addEventListener("change", on);
		return () => mq.removeEventListener("change", on);
	}, [q]);
	return matches;
}

/** The phone/desktop breakpoint where the sidebar shows (Tailwind `md`, the opposite of PHONE). */
export const useDesktop = () => useMediaQuery("(min-width: 768px)");
export const usePhone = () => useMediaQuery(PHONE);
/** Tailwind `lg`: room for two panes next to the sidebar. */
export const useRoomy = () => useMediaQuery("(min-width: 1024px)");
/** Below Tailwind `sm`: too narrow for side-by-side columns. */
export const useNarrow = () => useMediaQuery("(max-width: 640px)");

export function useDocumentTitle(title: string | undefined) {
	useEffect(() => {
		if (title) document.title = title;
	}, [title]);
}

/**
 * Runs `fn` after mounting and after each render in which `key` changed (to reset state when the
 * page changes, say). `fn` sees the latest render's values but does not re-run for them.
 */
export function useOnChange(key: unknown, fn: () => void) {
	const run = useEffectEvent(fn);
	// biome-ignore lint/correctness/useExhaustiveDependencies: `key` is the one value the caller reacts to
	useEffect(() => run(), [key]);
}

/** One listener for the component's lifetime; `on` still sees the latest render's state. */
export function useWindowKeys(on: (e: KeyboardEvent) => void) {
	const latest = useRef(on);
	latest.current = on;
	useEffect(() => {
		const f = (e: KeyboardEvent) => latest.current(e);
		addEventListener("keydown", f);
		return () => removeEventListener("keydown", f);
	}, []);
}

/** `fn` as one function for the component's lifetime that runs the latest render's: memoized rows can keep it. */
export function useStable<A extends unknown[], R>(fn: (...args: A) => R) {
	const latest = useRef(fn);
	latest.current = fn;
	return useCallback((...args: A) => latest.current(...args), []);
}

/** `value` as the same object while it says the same, for what compares by identity. */
export function useSame<T>(value: T): T {
	const kept = useRef(value);
	if (!sameValue(kept.current, value)) kept.current = value;
	return kept.current;
}

/** Single-key page shortcuts stay off while focus is here. */
export const isTypingTarget = (el: Element) =>
	!!el.closest(
		"input, textarea, select, [contenteditable=true], .cm-editor, [role=dialog], [role=menu]",
	);

/**
 * While focused, the field keeps its own draft so a sync doesn't overwrite what is typed.
 * Enter leaves the field, Escape reverts and leaves.
 */
export function useFocusDraft<V>(value: V) {
	const [draft, setDraft] = useState(value);
	const focused = useRef(false);
	useEffect(() => {
		if (!focused.current) setDraft(value);
	}, [value]);
	return {
		draft,
		setDraft,
		focused,
		onKeyDown: (e: ReactKeyboardEvent<HTMLElement>) => {
			const el = e.currentTarget;
			if (e.key === "Enter") {
				e.preventDefault();
				el.blur();
			}
			if (e.key === "Escape") {
				setDraft(value);
				setTimeout(() => el.blur());
			}
		},
	};
}

export function useLocalStorage<T>(key: string, init: T): [T, (v: T) => void] {
	const [value, setValue] = useState<T>(() => readJSON(key, init));
	const store = useCallback(
		(next: T) => {
			setValue(next);
			writeJSON(key, next);
		},
		[key],
	);
	return [value, store];
}

/** Something being written, kept on this device until it is `empty` again. */
export function useDraft<T extends { text: string }>(key: string, empty: T): [T, (v: T) => void] {
	const [value, setValue] = useState<T>(() => readJSON(key, empty));
	return [
		value,
		(next) => {
			setValue(next);
			if (sameValue(next, empty)) localStorage.removeItem(key);
			else writeJSON(key, next);
		},
	];
}

export function useStoredSet(
	key: string,
): [Set<string>, (id: string, on: boolean) => void, (ids: string[]) => void] {
	const [ids, setIds] = useLocalStorage<string[]>(key, []);
	const set = new Set(ids);
	return [set, (id, on) => setIds(on ? [...set.add(id)] : ids.filter((x) => x !== id)), setIds];
}
