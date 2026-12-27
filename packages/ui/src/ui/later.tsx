// Parts of the app whose code loads after the start: when one opens, or ahead of that while the app
// is idle. So the first page waits only for its own code, and later nothing waits.

import { type ComponentType, useEffect, useState } from "react";
import { tr } from "../i18n";
import { notify } from "./toasts";

interface Options {
	/** What shows while the code is on the way; nothing by default. */
	Waiting?: ComponentType;
	/** A page: when its code doesn't load, that shows in its place (PageBoundary), not as a notice. */
	page?: boolean;
	/** Not a page: closes it when its code didn't load, so opening it again tries once more. */
	failed?: () => void;
	/** Whether loadAhead brings it (default). */
	idle?: boolean;
}

/** A part and, once its code is here, its component. */
interface Part<P> extends Options {
	component?: ComponentType<P>;
	fetch(): Promise<void>;
}

const waitingForIdle: (() => Promise<void>)[] = [];

/** The component `load` brings; its `ahead()` fetches the code before it is needed. */
export function later<P extends object>(
	load: () => Promise<ComponentType<P>>,
	{ idle = true, ...options }: Options = {},
) {
	let loading: Promise<void> | undefined;
	const part: Part<P> = {
		...options,
		fetch() {
			loading ??= load().then(
				(component) => {
					part.component = component;
				},
				(e) => {
					loading = undefined;
					throw e;
				},
			);
			return loading;
		},
	};
	/** May fail quietly: showing the part tries again and reports it. */
	const ahead = () => part.fetch().catch(() => undefined);
	if (idle) waitingForIdle.push(ahead);
	return Object.assign((props: P) => <Show part={part} props={props} />, { ahead });
}

/** No Suspense: React would hold its placeholder for at least 300 ms. */
function Show<P extends object>({ part, props }: { part: Part<P>; props: P }) {
	const { component: Loaded, Waiting, page } = part;
	const [{ error }, setState] = useState<{ error?: unknown }>({});
	useEffect(() => {
		// what this render had: the code may have come since
		if (Loaded) return;
		let shown = true;
		part.fetch().then(
			() => setState({}),
			(error) => {
				console.warn("part of the app not loaded", error);
				if (!shown) return;
				setState({ error });
				if (part.page) return;
				// the server can't be reached, or has a newer version by now
				notify.action(tr("error.title"), tr("error.reload"), () => location.reload());
				part.failed?.();
			},
		);
		return () => {
			shown = false;
		};
	}, [part, Loaded]);
	if (Loaded) return <Loaded {...props} />;
	if (error && page) throw error;
	return Waiting && !error ? <Waiting /> : null;
}

/** Calls `run` when nothing else happens, after `timeout` ms at the latest. */
export function whenIdle(run: () => void, timeout: number) {
	const idle = window.requestIdleCallback ?? ((f: () => void) => setTimeout(f, 200)); // Safari
	idle(run, { timeout });
}

/** Loads the parts one after the other, each when the app is idle. */
export async function loadAhead() {
	while (waitingForIdle.length) {
		await new Promise<void>((run) => whenIdle(run, 5000));
		await waitingForIdle.shift()?.();
	}
}
