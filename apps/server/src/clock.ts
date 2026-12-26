// Devices with a wrong clock: times too far ahead are set back to now, so "updated", sorting and
// the activity don't jump. The fix syncs like any change.

import { metaMap, readClosed, readComments, readSaid, type UpdateEntry } from "@orbis/core/model";
import type { Store } from "./store";

const MAX_SKEW_MS = 10 * 60_000;

export function capFuture(store: Store, id: string) {
	const now = Date.now();
	const late = (time: unknown) => typeof time === "number" && time > now + MAX_SKEW_MS;
	const doc = store.getDoc(id);
	const meta = metaMap(doc);
	const entries = doc.getArray<UpdateEntry | undefined>("updates");
	const lateMeta = ["created", "updated", "done"].filter((k) => late(meta.get(k)));
	const lateEntries = entries
		.toArray()
		.flatMap((entry, i) => (entry && late(entry.at) ? [{ entry, i }] : []));
	const lateComments = Object.entries(readComments(doc)).filter(([, c]) => late(c.at));
	const lateClosed = Object.entries(readClosed(doc)).filter(([, at]) => late(at));
	const lateSaid = Object.entries(readSaid(doc)).filter(([, s]) => late(s.at));
	if (![lateMeta, lateEntries, lateComments, lateClosed, lateSaid].some((l) => l.length)) return;
	store.change(
		id,
		"system:clock",
		() => {
			for (const k of lateMeta) meta.set(k, now);
			for (const { entry, i } of lateEntries) {
				entries.delete(i, 1);
				entries.insert(i, [{ ...entry, at: now }]);
			}
			for (const [k, c] of lateComments) doc.getMap("comments").set(k, { ...c, at: now });
			for (const [k] of lateClosed) doc.getMap("closed").set(k, now);
			for (const [k, s] of lateSaid) doc.getMap("said").set(k, { ...s, at: now });
		},
		{ quiet: true },
	);
}
