// Who else is on a page, and telling them that this device shows it.

import { sameValue } from "@orbis/core/equal";
import type { Person } from "@orbis/core/origin";
import { useEffect, useRef, useSyncExternalStore } from "react";
import { useScopedRepo } from "./hooks";

/** Out of sight this long, a page counts as left: a look into another tab does not. */
const AWAY_MS = 30_000;

/** The others see this account at entry `id` while its page is in view. */
export function useShownToOthers(id: string) {
	const { peers } = useScopedRepo();
	useEffect(() => {
		let away: ReturnType<typeof setTimeout> | undefined;
		const look = () => {
			clearTimeout(away);
			if (document.visibilityState === "visible") peers.open(id);
			else away = setTimeout(() => peers.close(id), AWAY_MS);
		};
		look();
		document.addEventListener("visibilitychange", look);
		return () => {
			clearTimeout(away);
			document.removeEventListener("visibilitychange", look);
			peers.close(id);
		};
	}, [peers, id]);
}

/** The other members at entry `id`: re-renders when one comes or goes, not when one moves. */
export function usePeople(id: string): Person[] {
	const { peers } = useScopedRepo();
	const known = useRef<Person[]>([]);
	return useSyncExternalStore(peers.subscribe, () => {
		const people = peers.on(id).map((peer) => peer.who);
		if (!sameValue(known.current, people)) known.current = people;
		return known.current;
	});
}
